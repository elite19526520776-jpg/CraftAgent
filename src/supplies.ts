import { z } from 'zod';
import type { Controller } from './controller.js';
import { canUseContainer, positionSchema } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { reserveFor } from './farm.js';
import { countItem, inventory } from './observations.js';
import { worldDimension } from './session.js';
import type { ActionContext } from './task-engine.js';

const category = z.enum(['wood', 'stone', 'crops', 'minerals']);
export const sorting = z.strictObject({
  routes: z.array(z.strictObject({ category, position: positionSchema, keep: z.int().min(0).max(64).default(0) }))
    .min(1).max(4).refine(routes => new Set(routes.map(r => r.category)).size === routes.length)
});
const categories = {
  wood: /^(?:[a-z_]+_(?:log|planks)|stick)$/,
  stone: /^(?:stone|cobblestone|cobbled_deepslate|deepslate|andesite|diorite|granite)$/,
  crops: /^(?:wheat|carrot|potato|beetroot|wheat_seeds|beetroot_seeds)$/,
  minerals: /^(?:coal|charcoal|raw_iron|raw_gold|raw_copper|iron_ingot|gold_ingot|copper_ingot|diamond|emerald|redstone|lapis_lazuli)$/
};
export function classify(item: string) {
  return category.options.find(key => categories[key].test(item));
}

export const supplyPlan = z.array(z.strictObject({
  item: z.enum(['oak_log', 'birch_log', 'spruce_log', 'cobblestone', 'dirt', 'sand']),
  count: z.int().min(1).max(64)
})).max(6).refine(goals => new Set(goals.map(g => g.item)).size === goals.length &&
  goals.reduce((n, g) => n + g.count, 0) <= 128);
export type SupplyPlan = z.infer<typeof supplyPlan>;

export function supplies(controller: Controller) {
  const bot = controller.session.current();
  const goals = controller.memory.plan(worldDimension(bot)).map(goal => {
    const have = countItem(bot, bot.registry.itemsByName[goal.item]!.id);
    return { ...goal, have, missing: Math.max(0, goal.count - have) };
  });
  return { goals, satisfied: goals.length > 0 && goals.every(goal => !goal.missing) };
}

export async function restock(controller: Controller, radius: number, context: ActionContext) {
  const initial = supplies(controller);
  if (!initial.goals.length) throw new Fault('NOT_FOUND', { requirement: 'supply_plan' });
  let completed = 0;
  for (const goal of initial.goals) {
    checkAbort(context.signal);
    const { missing } = supplies(controller).goals[completed]!;
    if (missing) {
      context.update({ step: 'restock', completed, item: goal.item, missing });
      await controller.actions.collect(goal.item === 'cobblestone' ? 'stone' : goal.item, missing, radius,
        { ...context, update: data => context.update({ step: 'restock', completed, ...data }) });
    }
    completed++;
  }
  const final = supplies(controller);
  if (!final.satisfied) throw new Fault('ACTION_FAILED', final);
  return final;
}

export async function sortInventory(controller: Controller, args: z.infer<typeof sorting>, context: ActionContext) {
  const { session, actions } = controller;
  const bot = session.current();
  const dimension = worldDimension(bot);
  for (const { position } of args.routes) {
    session.guard(position);
    if (!canUseContainer(session.config, dimension, position)) throw new Fault('NOT_AUTHORIZED');
  }
  const goals = supplies(controller).goals;
  const moved = [];
  let remaining = 256;
  for (const route of args.routes) {
    for (const { item } of inventory(bot)) {
      checkAbort(context.signal);
      if (classify(item) !== route.category) continue;
      const keep = Math.max(route.keep, reserveFor(session, item), goals.find(g => g.item === item)?.count ?? 0);
      const id = bot.registry.itemsByName[item]!.id;
      const count = Math.min(64, remaining, countItem(bot, id) - keep);
      if (count <= 0) continue;
      context.update({ step: 'sort', item, completed: moved.length, transferred: 256 - remaining });
      const result = await actions.container(route.position, context, { item, count, direction: 'deposit' });
      if (!('moved' in result) || result.moved !== count) throw new Fault('ACTION_FAILED');
      moved.push({ item, count, position: route.position });
      remaining -= count;
      if (moved.length >= 12 || !remaining) return { moved, transferred: 256 - remaining, limitReached: true };
    }
  }
  return { moved, transferred: 256 - remaining, limitReached: false };
}
