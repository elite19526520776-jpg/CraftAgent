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

export function inspectCabin(session: GameSession, center: Position, material: Material) {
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
  for (const p of [...ground, vector(exit).offset(0, -1, 0)]) {
    const block = read(p);
    if (!floors.has(block.name) && !cabinMaterial.safeParse(block.name).success) {
      throw new Fault('SITE_BLOCKED', { requirement: 'flat_floor', position: point(p), block: block.name });
    }
  }
  const shell = new Set(plan.map(step => vector(step.position).toString()));
  let existing = 0;
  for (const p of [...cells, exit, vector(exit).offset(0, 1, 0)]) {
    const block = read(p);
    if (empty.has(block.name)) continue;
    if (block.name === material && shell.has(vector(p).toString())) existing++;
    else throw new Fault('SITE_BLOCKED', { requirement: 'clear_space', position: point(p), block: block.name });
  }
  const available = countItem(bot, bot.registry.itemsByName[material]!.id);
  const needed = plan.length - existing;
  return { center, entrance, material, total: plan.length, existing, needed, available, missing: Math.max(0, needed - available) };
}

export async function buildCabin(session: GameSession, game: GameActions, center: Position,
  material: Material, context: ActionContext) {
  const check = () => {
    checkAbort(context.signal);
    const report = inspectCabin(session, center, material);
    if (report.missing) throw new Fault('NOT_FOUND', { requirement: 'materials', ...report });
    return report;
  };
  const initial = check();
  // Inventory updates may arrive after the block confirmation. Report verified geometry only.
  const result = (placed: number) => ({ center, entrance: initial.entrance, material, total: initial.total, placed });
  if (!initial.needed) return result(0);
  context.update({ step: 'approach', needed: initial.needed });
  await game.move(center, 0, context);
  const { needed } = check();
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
  const final = inspectCabin(session, center, material);
  if (final.needed) throw new Fault('ACTION_FAILED', { placed, remaining: final.needed });
  context.update({ step: 'verified', placed, total: final.total });
  return result(placed);
}
