import type { Bot } from 'mineflayer';
import type { Position } from './config.js';
import { itemName, playerName } from './config.js';
import { Fault } from './fault.js';
import { point, vector, worldDimension, type GameSession } from './session.js';

export interface Scan {
  radius: number;
  limit: number;
  name?: string;
  center?: Position;
}

export function inventory(bot: Bot) {
  const totals = new Map<string, number>();
  for (const stack of bot.inventory.items()) totals.set(stack.name, (totals.get(stack.name) ?? 0) + stack.count);
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([item, count]) => ({ item, count }));
}

export function countItem(bot: Bot, type: number) {
  return bot.inventory.count(type, null);
}

export function health(bot: Bot) {
  return { health: bot.health, food: bot.food, saturation: bot.foodSaturation, oxygen: bot.oxygenLevel };
}

export function location(bot: Bot) {
  return { ...point(bot.entity.position), dimension: worldDimension(bot) };
}

export function gameTime(bot: Bot) {
  return { day: bot.time.day, timeOfDay: bot.time.timeOfDay, isDay: bot.time.isDay };
}

export function blocks(session: GameSession, scan: Scan) {
  const bot = session.current();
  const center = scan.center ? vector(scan.center) : bot.entity.position;
  session.guard(center);
  const block = scan.name ? bot.registry.blocksByName[scan.name] : undefined;
  if (scan.name && !block) throw new Fault('NOT_FOUND');
  return bot.findBlocks({
    point: center, maxDistance: scan.radius, count: scan.limit,
    matching: candidate => candidate.name !== 'air' && candidate.name !== 'cave_air' &&
      candidate.name !== 'void_air' && (!block || candidate.type === block.id),
    useExtraInfo: candidate => session.inRange(candidate.position)
  }).flatMap(pos => {
    const found = bot.blockAt(pos, false);
    return found ? [{ block: found.name, position: point(pos) }] : [];
  });
}

export function entities(session: GameSession, scan: Scan) {
  const bot = session.current();
  const center = scan.center ? vector(scan.center) : bot.entity.position;
  session.guard(center);
  return Object.values(bot.entities)
    .filter(entity => entity !== bot.entity && session.inRange(entity.position) &&
      entity.position.distanceTo(center) <= scan.radius &&
      (!scan.name || entity.name === scan.name))
    .sort((a, b) => a.position.distanceTo(center) - b.position.distanceTo(center))
    .slice(0, scan.limit).map(entity => ({
      entity: itemName.safeParse(entity.name).success ? entity.name : 'unknown',
      ...(entity.type === 'player' && playerName.safeParse(entity.username).success && { player: entity.username }),
      position: point(entity.position), distance: Math.round(entity.position.distanceTo(center) * 10) / 10
    }));
}
