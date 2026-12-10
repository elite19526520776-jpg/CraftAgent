import type { Bot } from 'mineflayer';
import type { Block } from './actions.js';
import { checkAbort, Fault } from './fault.js';

type Recipe = ReturnType<Bot['recipesFor']>[number];
type Window = Bot['inventory'];

export function syncWindow(bot: Bot, window: Window): Promise<void> {
  // Mineflayer 4.39 exposes the same resync used to close its crafting-table windows.
  const inventoryBot = bot as Bot & { _syncWindow(window: Window): Promise<void> };
  return inventoryBot._syncWindow(window);
}

export async function craftBatches(
  bot: Bot, recipe: Recipe, batches: number, table: Block | undefined, signal: AbortSignal
) {
  const width = table ? 3 : 2;
  if (recipe.outShape?.some(row => row.some(item => item.id >= 0))) throw new Fault('NO_RECIPE');
  const shape = recipe.inShape ?? (recipe.ingredients ?? []).map((_, index, all) =>
    index % width === 0 ? all.slice(index, index + width) : []
  ).filter(row => row.length);
  if (!shape.length || shape.length > width || shape.some(row => row.length > width)) throw new Fault('NO_RECIPE');
  const slots = shape.flatMap((row, y) => row
    .flatMap((item, x) => item.id < 0 ? [] : [{ item, slot: 1 + y * width + x }]));
  if (!slots.length) throw new Fault('NO_RECIPE');

  const window = table ? await bot.openBlock(table) : bot.inventory;
  try {
    if (table && window.type !== 'minecraft:crafting') throw new Fault('NO_RECIPE');
    const click = async (slot: number, button = 0, mode = 0) => {
      checkAbort(signal);
      await bot.clickWindow(slot, button, mode);
      checkAbort(signal);
      await syncWindow(bot, window);
    };
    if (window.selectedItem || window.slots.slice(1, width * width + 1).some(Boolean)) {
      throw new Fault('ACTION_FAILED', { requirement: 'empty_crafting_grid' });
    }
    for (let i = 0; i < batches; i += 1) {
      const before = window.count(recipe.result.id, null);
      for (const { item, slot } of slots) {
        const source = window.findInventoryItem(item.id, item.metadata, false);
        if (!source) throw new Fault('NO_RECIPE', { crafted: i * recipe.result.count });
        await click(source.slot);
        await click(slot, 1);
        if (window.selectedItem) await click(source.slot);
        if (window.slots[slot]?.type !== item.id || window.selectedItem) throw new Fault('ACTION_FAILED');
      }
      const result = window.slots[0];
      if (result?.type !== recipe.result.id || result.count !== recipe.result.count) throw new Fault('NO_RECIPE');
      if (!window.findItemRange(window.inventoryStart, window.inventoryEnd, result.type, result.metadata, true, result.nbt) &&
        window.firstEmptySlotRange(window.inventoryStart, window.inventoryEnd) === null) {
        throw new Fault('ACTION_FAILED', { requirement: 'inventory_space' });
      }
      await click(0, 0, 1);
      if (window.count(recipe.result.id, null) - before !== recipe.result.count || window.selectedItem) {
        throw new Fault('ACTION_FAILED', { crafted: i * recipe.result.count });
      }
    }
  } finally {
    if (table && !signal.aborted && bot.currentWindow === window) await bot.closeWindow(window);
  }
}
