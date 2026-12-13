import minecraftData from 'minecraft-data';
import type { Bot } from 'mineflayer';
import type { Position } from './config.js';
import { point, vector } from './session.js';

export const hazards = new Set(['lava', 'fire', 'soul_fire', 'magma_block', 'cactus', 'sweet_berry_bush',
  'powder_snow', 'campfire', 'soul_campfire']);
const alwaysHostile = new Set(['creeper', 'zombie', 'skeleton', 'husk', 'stray', 'witch', 'phantom',
  'pillager', 'vindicator', 'bogged', 'breeze', 'warden', 'drowned', 'parched', 'slime', 'magma_cube']);

export function threats(bot: Bot, center = bot.entity.position) {
  const data = minecraftData(bot.version);
  return Object.values(bot.entities).filter(entity => {
    const name = entity.name;
    return entity !== bot.entity && name && (alwaysHostile.has(name) ||
      data.entitiesByName[name]?.type === 'hostile') &&
      center.distanceTo(entity.position) <= (name === 'creeper' ? 9 : 7);
  });
}

export function assessDanger(bot: Bot) {
  const feet = bot.entity.position.floored();
  const hazardsNearby = [feet, feet.offset(0, 1, 0), feet.offset(0, -1, 0)]
    .some(pos => hazards.has(bot.blockAt(pos, false)?.name ?? ''));
  const nearby = threats(bot);
  const reasons = [
    ...(bot.health > 0 && bot.health <= 7 ? ['low_health'] : []),
    ...(bot.oxygenLevel < 8 ? ['low_oxygen'] : []),
    ...(hazardsNearby ? ['hazard_block'] : []),
    ...(nearby.length ? ['hostile_nearby'] : [])
  ];
  return { reasons, hostileCount: nearby.length };
}

export function groundIsSafe(bot: Bot, at: Position) {
  const pos = vector(at).floored();
  const floor = bot.blockAt(pos.offset(0, -1, 0), false);
  const feet = bot.blockAt(pos, false);
  const head = bot.blockAt(pos.offset(0, 1, 0), false);
  return Boolean(floor?.boundingBox === 'block' && !hazards.has(floor.name) &&
    feet?.name.endsWith('air') && head?.name.endsWith('air'));
}

export function retreatTarget(bot: Bot, remembered: Position[]) {
  const here = bot.entity.position.floored();
  const nearby = threats(bot);
  return remembered.map(vector).filter(candidate =>
    candidate.distanceTo(here) >= 3 && groundIsSafe(bot, candidate) &&
    nearby.every(entity => candidate.distanceTo(entity.position) > here.distanceTo(entity.position) + 3))
    .sort((a, b) => here.distanceTo(a) - here.distanceTo(b)).map(point)[0];
}
