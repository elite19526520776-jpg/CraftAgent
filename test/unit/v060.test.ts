import { describe, expect, it } from 'vitest';
import { blueprint } from '../../src/blueprint.js';
import { cave } from '../../src/cave.js';

describe('v0.6 bounded planning inputs', () => {
  it('accepts common ore targets and defaults the optional cave return flag', () => {
    const parsed = cave.parse({ block: 'deepslate_copper_ore' });
    expect(parsed).toMatchObject({ block: 'deepslate_copper_ore', radius: 10, returnToStart: false });
    expect(cave.parse({ block: 'diamond_ore', radius: 6, returnToStart: true }).returnToStart).toBe(true);
  });

  it('reports an explicit blueprint exit requirement in the normalized layout', () => {
    const parsed = blueprint.parse({
      center: { x: 0, y: 64, z: 0 }, material: 'oak_planks',
      rows: ['22022', '20002', '20002', '20002', '22222'],
      joinNorth: true, exit: 'north', requireExit: true
    });
    expect(parsed).toMatchObject({ exit: 'north', requireExit: true, joinNorth: true });
  });
});
