import type { Bot } from 'mineflayer';
import { describe, expect, it, vi } from 'vitest';
import { craftBatches } from '../../src/crafting.js';

describe('player crafting window', () => {
  it('executes each recipe batch with real slot operations and checks synchronized output', async () => {
    const log = { id: 1, metadata: null, count: 1 };
    const result = { id: 2, metadata: null, count: 4 };
    const recipe = { ingredients: [log], result } as ReturnType<Bot['recipesFor']>[number];
    type Stack = { type: number; count: number; slot: number; nbt: null; metadata: null };
    const stack = (type: number, count: number, slot: number): Stack =>
      ({ type, count, slot, metadata: null, nbt: null });
    const slots: Array<Stack | null> = Array.from({ length: 46 }, () => null);
    slots[9] = stack(log.id, 2, 9);
    const window = {
      slots, type: 'minecraft:inventory', inventoryStart: 9, inventoryEnd: 45,
      selectedItem: null as Stack | null,
      count: () => slots[10]?.count ?? 0,
      findInventoryItem: () => slots[9],
      findItemRange: () => slots[10],
      firstEmptySlotRange: () => 10
    };
    const sync = vi.fn(async () => {});
    const click = vi.fn(async (slot: number, button: number, mode: number) => {
      if (slot === 9) {
        [window.selectedItem, slots[9]] = [slots[9] ?? null, window.selectedItem];
      } else if (slot === 1 && button === 1 && window.selectedItem) {
        slots[1] = stack(log.id, 1, 1);
        slots[0] = stack(result.id, result.count, 0);
        window.selectedItem.count -= 1;
        if (!window.selectedItem.count) window.selectedItem = null;
      } else if (slot === 0 && mode === 1 && slots[0]) {
        slots[10] = stack(result.id, window.count() + slots[0].count, 10);
        slots[0] = slots[1] = null;
      }
    });
    const bot = { inventory: window, clickWindow: click, _syncWindow: sync } as unknown as Bot;
    await craftBatches(bot, recipe, 2, undefined, new AbortController().signal);
    expect(window.count()).toBe(8);
    expect(slots[9]).toBeNull();
    expect(click.mock.calls.filter(([slot]) => slot === 0)).toEqual([[0, 0, 1], [0, 0, 1]]);
    expect(sync).toHaveBeenCalledTimes(click.mock.calls.length);
  });

  it('refuses an output-byproduct recipe without opening a window', async () => {
    const item = { id: 1, metadata: null, count: 1 };
    const recipe = { ingredients: [item], result: item, outShape: [[item]] } as ReturnType<Bot['recipesFor']>[number];
    await expect(craftBatches({} as Bot, recipe, 1, undefined, new AbortController().signal))
      .rejects.toMatchObject({ code: 'NO_RECIPE' });
  });
});
