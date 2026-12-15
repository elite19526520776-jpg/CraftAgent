import { z } from 'zod';
import type { Vec3 } from 'vec3';
import type { GameActions } from './actions.js';
import { canEdit } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { countItem } from './observations.js';
import { groundIsSafe, hazards, threats } from './safety.js';
import { point, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';

const drops = { coal_ore: 'coal', iron_ore: 'raw_iron', deepslate_coal_ore: 'coal', deepslate_iron_ore: 'raw_iron', stone: 'cobblestone' };
export const cave = z.strictObject({
  block: z.enum(['coal_ore', 'iron_ore', 'deepslate_coal_ore', 'deepslate_iron_ore', 'stone']),
  radius: z.int().min(3).max(16).default(10)
});
type Scan = z.infer<typeof cave>;
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const rock = /^(?:stone|deepslate|andesite|diorite|granite|tuff|dripstone_block|calcite|dirt|[a-z_]+_ore)$/;

function safeAir(session: GameSession, p: Vec3) {
  const bot = session.current();
  if (!session.inRange(p) || !groundIsSafe(bot, p) || threats(bot, p).length) return false;
  return directions.every(([x, z]) => {
    const beside = bot.blockAt(p.offset(x, 0, z), false);
    return beside && !hazards.has(beside.name) && beside.name !== 'water';
  });
}

export function safeWall(session: GameSession, p: Vec3, block: Scan['block']) {
  const bot = session.current();
  if (!session.inRange(p) || !canEdit(session.config, worldDimension(bot), p) || bot.blockAt(p)?.name !== block) return false;
  const above = p.offset(0, 1, 0);
  if (Object.values(bot.entities).some(entity => entity.type === 'player' && entity.position.floored().equals(above))) return false;
  const floor = bot.blockAt(p.offset(0, -1, 0), false);
  if (floor?.boundingBox !== 'block' || hazards.has(floor.name)) return false;
  const neighbors = directions.map(([x, z]) => p.offset(x, 0, z));
  neighbors.push(above);
  return neighbors.every(q => {
    const b = bot.blockAt(q);
    return session.inRange(q) && b && !b.entity && !hazards.has(b.name) &&
      (rock.test(b.name) || b.name === 'air' || b.name === 'cave_air');
  });
}

function scan(session: GameSession, args: Scan, start: Vec3) {
  const bot = session.current();
  const origin = bot.entity.position.floored();
  const frontier = [origin];
  const visited = new Set([origin.toString()]);
  const targets = new Map<string, { standing: Vec3; ore: Vec3 }>();
  let covered = 0;
  let explored = 0;
  for (const p of frontier) {
    if (explored >= 256 || targets.size >= 12) break;
    if (!safeAir(session, p) || p.distanceTo(start) > args.radius) continue;
    explored++;
    const underground = [2, 3, 4, 5].some(y => {
      const roof = p.offset(0, y, 0);
      return session.inRange(roof) && rock.test(bot.blockAt(roof, false)?.name ?? '');
    });
    if (underground) covered++;
    for (const [dx, dz] of directions) {
      const adjacent = p.offset(dx, 0, dz);
      if (adjacent.distanceTo(start) > args.radius || !session.inRange(adjacent)) continue;
      if (underground && !targets.has(adjacent.toString()) && safeWall(session, adjacent, args.block)) {
        targets.set(adjacent.toString(), { standing: p, ore: adjacent });
      }
      for (const dy of [0, 1, -1]) {
        const q = adjacent.offset(0, dy, 0);
        if (Math.abs(q.y - start.y) > 4 || visited.has(q.toString())) continue;
        visited.add(q.toString());
        if (groundIsSafe(bot, q)) frontier.push(q);
      }
    }
  }
  return { explored, covered, targets: [...targets.values()].slice(0, 12) };
}

export function surveyCave(session: GameSession, args: Scan) {
  const result = scan(session, args, session.current().entity.position.floored());
  return { block: args.block, explored: result.explored, covered: result.covered,
    candidates: result.targets.map(t => point(t.ore)) };
}

export async function mineCave(session: GameSession, game: GameActions, args: Scan & { count: number }, context: ActionContext) {
  const bot = session.current();
  const start = bot.entity.position.floored();
  const item = drops[args.block];
  const type = bot.registry.itemsByName[item]!.id;
  const stock = () => countItem(bot, type);
  const before = stock();
  let mined = 0;
  let failures = 0;
  const attempted = new Set<string>();
  while (stock() - before < args.count && failures < 3 && mined < args.count) {
    checkAbort(context.signal);
    const target = scan(session, args, start).targets.find(t => !attempted.has(t.ore.toString()));
    if (!target) break;
    const { standing, ore } = target;
    attempted.add(ore.toString());
    context.update({ step: 'mine_cave', mined, collected: Math.max(0, stock() - before), position: point(ore) });
    try {
      await game.move(standing, 0, context);
      checkAbort(context.signal);
      const verify = () => {
        if (!safeAir(session, standing) || !bot.entity.position.floored().equals(standing) ||
          !safeWall(session, ore, args.block)) throw new Fault('SITE_BLOCKED', { position: point(ore) });
      };
      verify();
      const existing = new Set(Object.keys(bot.entities));
      const prior = stock();
      await game.dig(ore, context, args.block, true, verify);
      mined++;
      await game.collectWallDrop(type, ore, existing, prior, context);
      failures = stock() > prior ? 0 : failures + 1;
    } catch (error) {
      checkAbort(context.signal);
      if (!(error instanceof Fault) || error.code !== 'NO_PATH') throw error;
      failures++;
    }
  }
  const result = { item, mined, collected: stock() - before, requested: args.count, start: point(start) };
  if (result.collected < args.count) throw new Fault(failures >= 3 ? 'NO_PATH' : 'NOT_FOUND', result);
  return result;
}
