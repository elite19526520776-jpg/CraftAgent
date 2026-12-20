import { z } from 'zod';
import type { GameActions } from './actions.js';
import { canEdit, positionSchema } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { countItem } from './observations.js';
import { point, vector, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';

export const blueprint = z.strictObject({
  center: positionSchema,
  material: z.enum(['oak_planks', 'birch_planks', 'spruce_planks', 'dark_oak_planks', 'bricks', 'cobblestone']),
  rows: z.array(z.string().regex(/^[0-3]{5}$/)).length(5),
  joinNorth: z.boolean().default(false),
  exit: z.enum(['north', 'south', 'east', 'west']).default('south'),
  requireExit: z.boolean().default(false)
});
type Layout = z.infer<typeof blueprint>;
const directions = ['north', 'south', 'east', 'west'] as const;
const support = /^(?:stone|grass_block|dirt|bricks|cobblestone|stone_bricks|[a-z_]+_planks)$/;

function plan(session: GameSession, layout: Layout) {
  const bot = session.current();
  const center = vector(layout.center);
  const { rows, material, joinNorth } = layout;
  if (rows[2]![2] !== '0' || (joinNorth && (!material.endsWith('_planks') ||
    rows.join('/') !== '22022/20002/20002/20002/22222'))) throw new Fault('INVALID_ARGUMENT');
  const steps = [];
  const cuts = [];
  let existing = 0;
  const read = (p: typeof center, edit = true) => {
    session.guard(p);
    if (edit && !canEdit(session.config, worldDimension(bot), p)) throw new Fault('NOT_AUTHORIZED', { position: point(p) });
    const block = bot.blockAt(p);
    if (!block) throw new Fault('NOT_FOUND', { requirement: 'loaded_site' });
    return block;
  };
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
    const base = center.offset(x, 0, z);
    const height = Number(rows[z + 2]![x + 2]);
    const opening = joinNorth && z === -2 && x === 0;
    if (!height && !joinNorth && (x || z)) continue;
    if (!support.test(read(base.offset(0, -1, 0), false).name)) {
      throw new Fault('SITE_BLOCKED', { requirement: 'supported_floor', position: point(base) });
    }
    for (let y = 0; y < (height || 2); y++) {
      const p = base.offset(0, y, 0);
      const block = read(p);
      if (opening && block.name === material) cuts.unshift(p);
      else if (height && block.name === material) existing++;
      else if (block.name !== 'air' || (height && joinNorth && z === -2)) {
        throw new Fault('SITE_BLOCKED', { position: point(p), block: block.name });
      } else if (height) steps.push(p);
    }
  }
  const total = existing + steps.length;
  if (!total || total > 48 || (joinNorth && steps.length && cuts.length !== 2)) {
    throw new Fault('SITE_BLOCKED', { requirement: 'valid_size_and_closed_divider' });
  }
  const occupied = Object.values(bot.entities).some(entity => {
    const v = entity.position.floored().minus(center);
    return entity !== bot.entity && entity.type === 'player' && Math.abs(v.x) <= 2 && Math.abs(v.z) <= 2 &&
      v.y >= 0 && v.y < 3;
  });
  if (occupied) throw new Fault('SITE_BLOCKED', { requirement: 'unoccupied_site' });
  const distance = (p: typeof center) => (p.x - center.x) ** 2 + (p.z - center.z) ** 2;
  steps.sort((a, b) => distance(b) - distance(a) || a.y - b.y);
  const available = countItem(bot, bot.registry.itemsByName[material]!.id);
  const edge = {
    north: rows[0]!.split('').map((height, x) => ({ x: x - 2, z: -2, open: height === '0' })),
    south: rows[4]!.split('').map((height, x) => ({ x: x - 2, z: 2, open: height === '0' })),
    west: rows.map((row, z) => ({ x: -2, z: z - 2, open: row[0] === '0' })),
    east: rows.map((row, z) => ({ x: 2, z: z - 2, open: row[4] === '0' }))
  };
  const exits: Record<typeof directions[number], { x: number; y: number; z: number }[]> = {
    north: edge.north.filter(cell => cell.open).map(cell => ({ x: center.x + cell.x, y: center.y, z: center.z + cell.z })),
    south: edge.south.filter(cell => cell.open).map(cell => ({ x: center.x + cell.x, y: center.y, z: center.z + cell.z })),
    west: edge.west.filter(cell => cell.open).map(cell => ({ x: center.x + cell.x, y: center.y, z: center.z + cell.z })),
    east: edge.east.filter(cell => cell.open).map(cell => ({ x: center.x + cell.x, y: center.y, z: center.z + cell.z }))
  };
  const dividerExit = joinNorth && exits.north.length === 0 ? [{ x: center.x, y: center.y, z: center.z - 2 }] : [];
  const selected = exits[layout.exit].length > 0 || (layout.exit === 'north' && dividerExit.length > 0);
  if (layout.requireExit && !selected) throw new Fault('SITE_BLOCKED', { requirement: 'exit_opening', exit: layout.exit });
  const report = { total, existing, needed: steps.length, available, missing: Math.max(0, steps.length - available),
    cuts: cuts.map(point), material, center: layout.center, exit: layout.exit,
    exitAvailable: selected, exitCandidates: exits[layout.exit].length ? exits[layout.exit] : dividerExit,
    enclosed: directions.every(direction => exits[direction].length === 0) && dividerExit.length === 0 };
  return { steps, cuts, report };
}

export function inspectBlueprint(session: GameSession, layout: Layout) {
  return plan(session, layout).report;
}

export async function buildBlueprint(session: GameSession, game: GameActions, layout: Layout, context: ActionContext) {
  checkAbort(context.signal);
  const initial = plan(session, layout);
  const { report } = initial;
  if (report.missing) throw new Fault('NOT_FOUND', { requirement: 'materials', ...report });
  let placed = 0;
  let removed = 0;
  if (initial.steps.length || initial.cuts.length) await game.move(layout.center, 0, context);
  for (const p of initial.steps) {
    checkAbort(context.signal);
    const current = plan(session, layout);
    if (!current.steps.some(step => step.equals(p))) continue;
    context.update({ step: 'blueprint', placed, position: point(p) });
    await game.place(layout.material, p.offset(0, -1, 0), 'top', context);
    placed++;
  }
  for (const p of initial.cuts) {
    checkAbort(context.signal);
    const current = plan(session, layout);
    if (current.steps.length || !current.cuts.some(cut => cut.equals(p))) throw new Fault('SITE_BLOCKED');
    context.update({ step: 'open_divider', placed, removed, position: point(p) });
    await game.dig(p, context, layout.material, false, () => {
      const checked = plan(session, layout);
      if (checked.steps.length || !checked.cuts.some(cut => cut.equals(p))) throw new Fault('SITE_BLOCKED');
    });
    removed++;
  }
  const verified = plan(session, layout).report;
  if (verified.needed || verified.cuts.length) throw new Fault('ACTION_FAILED', { placed, removed });
  return { placed, removed, verified: verified.existing, center: layout.center };
}
