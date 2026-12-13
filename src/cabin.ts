import { z } from 'zod';
import type { Face, GameActions } from './actions.js';
import { canEdit, type Position } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { countItem } from './observations.js';
import { point, vector, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';

export const cabinMaterial = z.enum(['oak_planks', 'spruce_planks', 'birch_planks', 'dark_oak_planks']);
type Material = z.infer<typeof cabinMaterial>;
type Placement = { position: Position; reference: Position; face: Face };
const floors = new Set(['grass_block', 'dirt', 'stone', 'cobblestone', 'stone_bricks', 'bricks']);
const empty = new Set(['air', 'cave_air']);

export function cabinPlan(center: Position) {
  const at = (x: number, y: number, z: number) => point(vector(center).offset(x, y, z));
  const plan: Placement[] = [];
  const cells: Position[] = [];
  const ground: Position[] = [];
  // Raise far columns first so nearer columns don't block the line of sight to their anchors.
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      ground.push(at(x, -1, z));
      for (let y = 0; y <= 2; y++) cells.push(at(x, y, z));
      if (Math.max(Math.abs(x), Math.abs(z)) !== 2 || (x === 0 && z === 2)) continue;
      for (let y = 0; y <= 2; y++) {
        plan.push({ position: at(x, y, z), reference: at(x, y - 1, z), face: 'top' });
      }
    }
  }
  const distance = ({ position: p }: Placement) => (p.x - center.x) ** 2 + (p.z - center.z) ** 2;
  plan.sort((a, b) => distance(b) - distance(a));
  plan.push({ position: at(0, 2, 2), reference: at(-1, 2, 2), face: 'east' });
  // Extend the roof inward from both walls, leaving the center until last.
  for (const x of [-1, 1, 0]) {
    for (const z of [-1, 1, 0]) {
      const east = x <= 0;
      plan.push({ position: at(x, 2, z), reference: at(x + (east ? -1 : 1), 2, z), face: east ? 'east' : 'west' });
    }
  }
  return { plan, cells, ground, entrance: at(0, 0, 2), exit: at(0, 0, 3) };
}

function checkOccupancy(session: GameSession, center: Position) {
  const bot = session.current();
  for (const entity of Object.values(bot.entities)) {
    if (entity === bot.entity || entity.type !== 'player') continue;
    const offset = entity.position.floored().minus(vector(center));
    if (Math.abs(offset.x) <= 2 && Math.abs(offset.z) <= 2 && offset.y >= -1 && offset.y <= 2) {
      throw new Fault('SITE_BLOCKED', { requirement: 'unoccupied_site' });
    }
  }
}

export interface CabinOptions { furnish?: boolean; fillGaps?: boolean }

export function inspectCabin(session: GameSession, center: Position, material: Material, options: CabinOptions = {}) {
  const bot = session.current();
  const { plan, cells, ground, entrance, exit } = cabinPlan(center);
  for (const p of cells) {
    session.guard(p);
    if (!canEdit(session.config, worldDimension(bot), p)) throw new Fault('NOT_AUTHORIZED', { position: p });
  }
  checkOccupancy(session, center);
  const read = (p: Position) => {
    session.guard(p);
    const block = bot.blockAt(vector(p));
    if (!block) throw new Fault('NOT_FOUND', { requirement: 'loaded_site', position: p });
    return block;
  };
  const gaps: Position[] = [];
  const support = (block: ReturnType<typeof read>) => floors.has(block.name) || cabinMaterial.safeParse(block.name).success;
  for (const p of [...ground, vector(exit).offset(0, -1, 0)]) {
    const block = read(p);
    if (!support(block)) {
      if (options.fillGaps && p.z !== exit.z && empty.has(block.name) && support(read(vector(p).offset(0, -1, 0)))) {
        if (!canEdit(session.config, worldDimension(bot), p)) throw new Fault('NOT_AUTHORIZED', { position: p });
        gaps.push(point(p));
        continue;
      }
      throw new Fault('SITE_BLOCKED', { requirement: 'flat_floor', position: point(p), block: block.name });
    }
  }
  const shell = new Set(plan.map(step => vector(step.position).toString()));
  const doorItem = material.replace('_planks', '_door');
  const light = point(vector(center).offset(-1, 0, -1));
  const halves = [read(entrance), read(vector(entrance).offset(0, 1, 0))];
  const door = halves.every((b, i) => b.name === doorItem && b.getProperties().half === (i ? 'upper' : 'lower') &&
    ['north', 'south'].includes(String(b.getProperties().facing)));
  const torch = read(light).name === 'torch';
  let existing = 0;
  for (const p of [...cells, exit, vector(exit).offset(0, 1, 0)]) {
    const block = read(p);
    if (empty.has(block.name)) continue;
    if (door && p.x === entrance.x && p.z === entrance.z && p.y <= entrance.y + 1) continue;
    if (torch && vector(light).equals(vector(p))) continue;
    if (block.name === material && shell.has(vector(p).toString())) existing++;
    else throw new Fault('SITE_BLOCKED', { requirement: 'clear_space', position: point(p), block: block.name });
  }
  const available = countItem(bot, bot.registry.itemsByName[material]!.id);
  const needed = plan.length - existing + gaps.length;
  const fixtures = options.furnish ? [...(door ? [] : [doorItem]), ...(torch ? [] : ['torch'])] : [];
  const missingFixtures = fixtures.filter(name => countItem(bot, bot.registry.itemsByName[name]!.id) < 1);
  return { center, entrance, material, total: plan.length, existing, needed, available, missing: Math.max(0, needed - available),
    gaps, door, doorItem, torch, light, missingFixtures };
}

export async function buildCabin(session: GameSession, game: GameActions, center: Position,
  material: Material, context: ActionContext, options: CabinOptions = {}) {
  const check = () => {
    checkAbort(context.signal);
    const report = inspectCabin(session, center, material, options);
    if (report.missing || report.missingFixtures.length) throw new Fault('NOT_FOUND', { requirement: 'materials', ...report });
    return report;
  };
  const initial = check();
  // Inventory updates may arrive after the block confirmation. Report verified geometry only.
  const result = (placed: number, report: typeof initial) => ({
    center, entrance: initial.entrance, material, total: initial.total, placed, filled: initial.gaps.length,
    door: report.door, torch: report.torch
  });
  if (!initial.needed && (!options.furnish || (initial.door && initial.torch))) return result(0, initial);
  for (const gap of initial.gaps) {
    checkAbort(context.signal);
    checkOccupancy(session, center);
    context.update({ step: 'foundation', position: gap });
    await game.place(material, vector(gap).offset(0, -1, 0), 'top', context);
  }
  context.update({ step: 'approach', needed: initial.needed });
  if (initial.door && !session.current().entity.position.floored().equals(vector(center))) {
    await game.crossDoor(center, true, context);
  } else await game.move(center, 0, context);
  const site = check();
  const { needed } = site;
  if (site.gaps.length) throw new Fault('SITE_BLOCKED');
  let placed = 0;
  for (const step of cabinPlan(center).plan) {
    checkAbort(context.signal);
    if (session.current().blockAt(vector(step.position))?.name === material) continue;
    checkOccupancy(session, center);
    context.update({ step: 'build', placed, needed, next: step.position });
    await game.place(material, step.reference, step.face, context);
    placed++;
  }
  checkAbort(context.signal);
  if (options.furnish) {
    for (const [item, position, installed] of [
      ['torch', site.light, site.torch], [site.doorItem, site.entrance, site.door]
    ] as const) {
      if (installed) continue;
      checkAbort(context.signal);
      checkOccupancy(session, center);
      context.update({ step: 'furnish', item, placed });
      await game.place(item, vector(position).offset(0, -1, 0), 'top', context, true);
    }
  }
  const final = inspectCabin(session, center, material, options);
  if (final.needed || (options.furnish && (!final.torch || !final.door))) {
    throw new Fault('ACTION_FAILED', { placed, remaining: final.needed });
  }
  context.update({ step: 'verified', placed, total: final.total });
  return result(placed, final);
}
