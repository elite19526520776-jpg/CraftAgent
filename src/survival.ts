import type { Bot } from 'mineflayer';
import type { Block, GameActions } from './actions.js';
import { canEdit, type Position } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { groundIsSafe } from './safety.js';
import { point, vector, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';

export const crops = ['carrots', 'potatoes', 'beetroots'] as const;
export function ripe(block: Block) {
  return crops.some(name => name === block.name) &&
    Number(block.getProperties().age) === (block.name === 'beetroots' ? 3 : 7);
}

export const slots = ['head', 'torso', 'legs', 'feet'] as const;
const pieces = ['helmet', 'chestplate', 'leggings', 'boots'];
const tier = ['leather', 'golden', 'chainmail', 'copper', 'iron', 'diamond', 'netherite'];
export function armor(bot: Bot) {
  return Object.fromEntries(slots.map(slot => [slot, bot.inventory.slots[bot.getEquipmentDestSlot(slot)]?.name ?? null]));
}

export function upgrade(bot: Bot, index: number) {
  type Stack = NonNullable<Bot['heldItem']>;
  const rank = (item: Stack) => tier.findIndex(t => item.name === t + '_' + pieces[index]);
  const current = bot.inventory.slots[bot.getEquipmentDestSlot(slots[index]!)];
  // Component encodings differ by protocol. Leave unknown enchantments and curses alone.
  const plain = (item: Stack) => Array.isArray(item.enchants) && item.enchants.length === 0;
  if (current && (rank(current) < 0 || !plain(current))) return;
  const eligible = bot.inventory.items().filter(item =>
    rank(item) > (current ? rank(current) : -1) && plain(item));
  return eligible.sort((a, b) => rank(b) - rank(a) || a.durabilityUsed - b.durabilityUsed)[0];
}

export function night(bot: Bot) {
  return worldDimension(bot) === 'overworld' && bot.time.timeOfDay >= 12500 && bot.time.timeOfDay < 23500;
}

// A roof with three walls is useful cover, not a guarantee against hostiles.
export function covered(session: GameSession, at: Position) {
  const bot = session.current();
  const pos = vector(at);
  const solid = (x: number, y: number, z: number) => {
    const p = pos.offset(x, y, z);
    if (!session.inRange(p)) return false;
    const block = bot.blockAt(p, false);
    return block?.boundingBox === 'block' && block.shapes.some(s =>
      s[0] === 0 && s[1] === 0 && s[2] === 0 && s[3] === 1 && s[4] === 1 && s[5] === 1);
  };
  if (!session.inRange(at) || !groundIsSafe(bot, at)) return false;
  const roof = [2, 3, 4].some(y => {
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (!solid(x, y, z)) return false;
    return true;
  });
  if (!roof) return false;
  const axes = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  return axes.filter(([x, z]) => [1, 2].some(d => solid(x * d, 0, z * d) && solid(x * d, 1, z * d))).length >= 3;
}

export async function seekShelter(session: GameSession, game: GameActions, radius: number, context: ActionContext) {
  const bot = session.current();
  const origin = bot.entity.position.floored();
  if (covered(session, origin)) return { position: point(origin), covered: true, moved: false };
  const candidates = [];
  // Restrict the vertical slice and yield between rows to keep stop requests responsive.
  for (let x = -radius; x <= radius; x++) {
    checkAbort(context.signal);
    await new Promise<void>(resolve => setImmediate(resolve));
    checkAbort(context.signal);
    for (let z = -radius; z <= radius; z++) {
      for (let y = -3; y <= 3; y++) {
        const p = origin.offset(x, y, z);
        if (origin.distanceTo(p) <= radius && covered(session, p)) candidates.push(p);
      }
    }
  }
  candidates.sort((a, b) => origin.distanceTo(a) - origin.distanceTo(b));
  let attempts = 0;
  for (const target of candidates.slice(0, 3)) {
    checkAbort(context.signal);
    context.update({ step: 'shelter', attempt: ++attempts, position: point(target) });
    try {
      const door = target.offset(0, 0, 2);
      const block = bot.blockAt(door);
      if (block && /^(oak|dark_oak|birch|spruce)_door$/.test(block.name) &&
        canEdit(session.config, worldDimension(bot), door)) {
        await game.crossDoor(target, true, context);
      } else {
        await game.move(target, 0, context);
      }
      if (covered(session, target) && bot.entity.position.floored().equals(target)) {
        return { position: point(target), covered: true, moved: true };
      }
    } catch (error) {
      checkAbort(context.signal);
      if (!(error instanceof Fault) || error.code !== 'NO_PATH') throw error;
    }
  }
  throw new Fault(attempts ? 'NO_PATH' : 'NOT_FOUND', { requirement: 'reachable_cover', attempts });
}
