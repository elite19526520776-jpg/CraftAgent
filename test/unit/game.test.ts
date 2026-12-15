import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig, plotSchema } from '../../src/config.js';
import { breed, inspectFarm, livestock, tendFarm } from '../../src/farm.js';
import { harvestTool, type Block } from '../../src/actions.js';
import { buildCabin, cabinPlan, inspectCabin } from '../../src/cabin.js';
import { blueprint, buildBlueprint, inspectBlueprint } from '../../src/blueprint.js';
import { mineCave, surveyCave } from '../../src/cave.js';
import { classify, restock, sortInventory, supplies } from '../../src/supplies.js';
import { Fault } from '../../src/fault.js';
import { covered, shelterQuality, night, ripe, seekShelter, upgrade } from '../../src/survival.js';
import { Controller } from '../../src/controller.js';
import { assessDanger, retreatTarget } from '../../src/safety.js';
import { health, inventory, location } from '../../src/observations.js';
import type { ActionContext } from '../../src/task-engine.js';

const ctx = (): ActionContext => ({
  signal: new AbortController().signal, update: vi.fn(), onStop: vi.fn()
});
const data = minecraftData('1.21.4');
const origin = new Vec3(0, 64, 0);
const oak = new Vec3(2, 64, 0);

function gameFixture() {
  const events = new EventEmitter();
  const stack = (name: string, count: number) => ({ name, count, type: data.itemsByName[name]!.id, slot: 36 });
  const items = [stack('bread', 2), stack('pufferfish', 1)];
  const patches = new Map<string, string>([[oak.toString(), 'oak_log']]);
  const entity = { position: origin.clone(), onGround: true, eyeHeight: 1.62 };
  const blockAt = (position: Vec3) => {
    const name = patches.get(position.toString()) ?? (position.y < 64 ? 'stone' : 'air');
    const type = data.blocksByName[name]!.id;
    return { name, type, stateId: type, position, boundingBox: name === 'air' ? 'empty' : 'block',
      shapes: name === 'air' ? [] : [[0, 0, 0, 1, 1, 1]],
      getProperties: () => ({ age: position.x === 0 ? 7 : 1 }),
      canHarvest: () => true, digTime: () => 1000, diggable: name !== 'air', entity: null };
  };
  const slots: Record<number, ReturnType<typeof stack>> = {};
  const fake = Object.assign(events, {
    entity, entities: {} as Record<string, { name: string; type?: string; position: Vec3 }>,
    game: { dimension: 'overworld' }, time: { timeOfDay: 1000 }, health: 20, food: 20, oxygenLevel: 20, foodSaturation: 5,
    registry: data, version: '1.21.4', usingHeldItem: false, inventory: {
      items: () => items, count: (id: number) => items.find(item => item.type === id)?.count ?? 0, slots
    },
    pathfinder: {
      goto: vi.fn(async (goal: { x: number; y: number; z: number }) => {
        if (Number.isFinite(goal.x)) entity.position = new Vec3(goal.x, goal.y, goal.z);
      }),
      setGoal: vi.fn(), setMovements: vi.fn()
    },
    world: { raycast: () => ({ position: oak, face: 4 }) }, canDigBlock: () => true,
    blockAt, findBlocks: () => patches.has(oak.toString()) ? [oak] : [],
    loadPlugin: vi.fn(), end: vi.fn(), clearControlStates: vi.fn(), stopDigging: vi.fn(),
    getEquipmentDestSlot: () => 36,
    equip: async (item: ReturnType<typeof stack>) => { slots[36] = item; },
    consume: async () => { fake.food += 5; },
    dig: vi.fn(async (block: { position: Vec3 }) => {
      patches.delete(block.position.toString());
      items.push(stack('oak_log', 1));
    }),
    recipesFor: vi.fn(() => [])
  });
  const bot = fake as unknown as Bot;
  const config = loadConfig({
    CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_HOST: '127.0.0.1', CRAFTAGENT_LOCAL_TEST: '1',
    CRAFTAGENT_ALLOW_CONNECT: '1', CRAFTAGENT_AUTO_EAT: '1',
    CRAFTAGENT_DATA_DIR: mkdtempSync(join(tmpdir(), 'craftagent-game-')),
    CRAFTAGENT_EDIT_AREAS: '[{"dimension":"overworld","min":{"x":-8,"y":63,"z":-8},"max":{"x":8,"y":75,"z":8}}]'
  });
  const controller = new Controller(config, () => {
    queueMicrotask(() => events.emit('spawn'));
    return bot;
  });
  return { bot, fake, controller, events, patches, stack, items };
}

describe('farm utilities and plans', () => {
  it('checks dry soil, reserved stock, water cell coverage, containment and edit grants', async () => {
    const { controller, items, stack, patches } = gameFixture();
    const { session } = controller;
    await session.start(ctx().signal);
    const water = origin.offset(0, -1, -2);
    const plot = plotSchema.parse({ origin, water, crop: 'wheat', reserve: 2 });
    patches.set(water.toString(), 'air');
    patches.set(origin.offset(0, -1, 0).toString(), 'farmland');
    items.push(stack('wheat_seeds', 2));
    expect(inspectFarm(session, plot)).toMatchObject({ water: 'empty', needsBucket: true, missing: 1, reserve: 2 });
    await expect(tendFarm(session, controller.actions, plot, ctx())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    patches.set(water.offset(1, 0, 0).toString(), 'air');
    expect(() => inspectFarm(session, plot)).toThrowError(expect.objectContaining({ code: 'SITE_BLOCKED' }));
    expect(() => inspectFarm(session, { ...plot, water: origin.offset(0, -1, -5) })).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }));
    controller.config.areas[0]!.min.z = -1;
    expect(() => inspectFarm(session, plot)).toThrowError(expect.objectContaining({ code: 'NOT_AUTHORIZED' }));
  });

  it('reserves the middle water pit in a 5×5 extension and refuses an all-water plot', async () => {
    const { controller, patches } = gameFixture();
    await controller.session.start(ctx().signal);
    const water = origin.offset(0, -1, 0);
    patches.clear();
    patches.set(water.toString(), 'air');
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) {
      if (x || z) patches.set(origin.offset(x, -1, z).toString(), 'dirt');
    }
    const plot = plotSchema.parse({ origin: origin.offset(-2, 0, -2), width: 5, length: 5, crop: 'wheat', water, till: true });
    expect(inspectFarm(controller.session, plot)).toMatchObject({ water: 'empty', untilled: 24, missing: 24 });
    expect(() => inspectFarm(controller.session, { ...plot, origin, width: 1, length: 1 })).toThrowError(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }));
  });

  it('checks every inventory route before moving items and keeps seed and stock reserves', async () => {
    const { controller, items, stack } = gameFixture();
    await controller.session.start(ctx().signal);
    controller.config.containers.push({ ...origin, dimension: 'overworld' });
    controller.config.farm = { dimension: 'overworld', ...plotSchema.parse({ origin, crop: 'wheat', reserve: 3 }) };
    controller.memory.setPlan('overworld', [{ item: 'oak_log', count: 4 }]);
    items.push(stack('wheat_seeds', 8), stack('oak_log', 7), stack('iron_pickaxe', 1));
    const transfer = vi.spyOn(controller.actions, 'container').mockImplementation(async (p, _ctx, action) => ({
      position: p, direction: 'deposit', item: action!.item, moved: action!.count
    }));
    const crops = { category: 'crops', position: origin, keep: 1 } as const;
    const wood = { category: 'wood', position: origin, keep: 0 } as const;
    await expect(sortInventory(controller, { routes: [crops, { ...wood, position: oak }] }, ctx()))
      .rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
    expect(transfer).not.toHaveBeenCalled();
    const result = await sortInventory(controller, { routes: [crops, wood] }, ctx());
    expect(result.moved.map(m => m.count)).toEqual([5, 3]);
    expect(classify('iron_pickaxe')).toBeUndefined();
    expect(classify('coal')).toBe('minerals');
    expect(classify('granite')).toBe('stone');
  });

  it('collects the current shortage once, skips a satisfied plan and honors cancellation', async () => {
    const { controller, items, stack } = gameFixture();
    await controller.session.start(ctx().signal);
    controller.memory.setPlan('overworld', [{ item: 'cobblestone', count: 5 }]);
    const stones = stack('cobblestone', 3);
    items.push(stones);
    expect(supplies(controller).goals[0]!.missing).toBe(2);
    const collect = vi.spyOn(controller.actions, 'collect').mockImplementation(async (block, count) => {
      stones.count += count;
      return { item: 'cobblestone', block, mined: count, collected: count, requested: count };
    });
    await restock(controller, 5, ctx());
    expect((await restock(controller, 5, ctx())).satisfied).toBe(true);
    expect(collect).toHaveBeenCalledExactlyOnceWith('stone', 2, 5, expect.anything());
    const signal = AbortSignal.abort(new Fault('CANCELLED'));
    await expect(restock(controller, 5, { ...ctx(), signal })).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('construction and cave boundaries', () => {
  const layout = blueprint.parse({ center: origin, material: 'oak_planks', rows: ['20000', '00000', '00000', '00000', '00000'] });
  it('refuses a blocked or undersupplied design and checks permission before placing', async () => {
    const { controller, fake, patches } = gameFixture();
    const { session, actions } = controller;
    await session.start(ctx().signal);
    expect(inspectBlueprint(session, layout)).toMatchObject({ needed: 2, missing: 2 });
    await expect(buildBlueprint(session, actions, layout, ctx())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    patches.set(origin.offset(-2, 0, -2).toString(), 'chest');
    expect(() => inspectBlueprint(session, layout)).toThrowError(expect.objectContaining({ code: 'SITE_BLOCKED' }));
    controller.config.areas.length = 0;
    expect(() => inspectBlueprint(session, layout)).toThrowError(expect.objectContaining({ code: 'NOT_AUTHORIZED' }));
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('only allows the pen opening on a complete shared divider and stops before edits on cancellation', async () => {
    const { controller, patches, fake } = gameFixture();
    const { session, actions } = controller;
    await session.start(ctx().signal);
    patches.clear();
    expect(() => inspectBlueprint(session, { ...layout, joinNorth: true })).toThrow();
    const pen = { ...layout, rows: ['22022','20002','20002','20002','22222'], joinNorth: true };
    expect(() => inspectBlueprint(session, pen)).toThrow();
    for (let x = -2; x <= 2; x++) for (const y of [0, 1]) patches.set(origin.offset(x, y, -2).toString(), 'oak_planks');
    expect(inspectBlueprint(session, pen)).toMatchObject({ existing: 8, needed: 22, cuts: [{ y: 65 }, { y: 64 }] });
    const signal = AbortSignal.abort(new Fault('CANCELLED'));
    await expect(buildBlueprint(session, actions, pen, { ...ctx(), signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fake.dig).not.toHaveBeenCalled();
  });

  it('releases forward motion when a wall pickup is interrupted', async () => {
    const { controller, fake, patches } = gameFixture();
    await controller.session.start(ctx().signal);
    const source = origin.offset(1, 0, 0);
    patches.set(source.offset(0, 1, 0).toString(), 'stone');
    fake.entity.position = origin.offset(0.5, 0, 0.5);
    const cancel = new AbortController();
    const setControlState = vi.fn((_name: string, active: boolean) => {
      if (active) cancel.abort(new Fault('CANCELLED'));
    });
    Object.assign(fake, { look: async () => {}, setControlState });
    const context = { ...ctx(), signal: cancel.signal };
    await expect(controller.actions.collectWallDrop(data.itemsByName.coal!.id, source, new Set(), 0, context))
      .rejects.toThrow();
    expect(setControlState.mock.calls).toEqual([['forward', true], ['forward', false]]);
  });

  it('requires rock cover, a safe exposed wall and a grant, and rejects a changed site on arrival', async () => {
    const { controller, fake, patches } = gameFixture();
    const { session, actions } = controller;
    await session.start(ctx().signal);
    const args = { block: 'coal_ore', radius: 4, count: 1 } as const;
    patches.set(oak.toString(), 'coal_ore');
    expect(surveyCave(session, args).candidates).toEqual([]);
    patches.set(origin.offset(1, 2, 0).toString(), 'stone');
    expect(surveyCave(session, args).candidates).toHaveLength(1);
    const hazard = oak.offset(1, 0, 0).toString();
    patches.set(hazard, 'lava');
    expect(surveyCave(session, args).candidates).toEqual([]);
    patches.delete(hazard);
    vi.spyOn(actions, 'move').mockImplementation(async () => {
      patches.set(hazard, 'water');
      fake.entity.position = origin.offset(1, 0, 0);
      return { x: 1, y: 64, z: 0, dimension: 'overworld', reached: true };
    });
    await expect(mineCave(session, actions, args, ctx())).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    expect(fake.dig).not.toHaveBeenCalled();
    patches.delete(hazard);
    controller.config.areas.length = 0;
    expect(surveyCave(session, args).candidates).toEqual([]);
  });
});

describe('bounded farming and husbandry', () => {
  const plot = plotSchema.parse({ origin, crop: 'wheat', width: 2 });
  const pen = { name: 'dairy', species: 'cow', dimension: 'overworld', center: origin,
    radius: 4, limit: 3, auto: true } as const;

  it('preflights the entire plot, replants only mature crops and leaves the next seedling', async () => {
    const { controller, patches, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    for (const x of [0, 1]) {
      patches.set(origin.offset(x, 0, 0).toString(), 'wheat');
      patches.set(origin.offset(x, -1, 0).toString(), 'farmland');
    }
    const { session, actions } = controller;
    await expect(tendFarm(session, actions, { ...plot, width: 3 }, ctx())).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    expect(fake.dig).not.toHaveBeenCalled();
    expect(inspectFarm(session, plot)).toMatchObject({ ripe: 1, growing: 1 });
    const harvest = vi.spyOn(actions, 'harvest').mockResolvedValue();
    const plant = vi.spyOn(actions, 'plant').mockResolvedValue();
    await expect(tendFarm(session, actions, plot, ctx())).resolves.toMatchObject({ harvested: 1, replanted: 1, skipped: 1 });
    expect(harvest).toHaveBeenCalledOnce();
    expect(plant).toHaveBeenCalledOnce();
    expect(plant.mock.calls[0]![0]).toEqual(origin);
  });

  it('stops without hoe, seed or soil grant and honors cancellation', async () => {
    const { controller, patches, stack, items } = gameFixture();
    const { session, actions } = controller;
    await session.start(ctx().signal);
    const single = { ...plot, width: 1, till: true };
    patches.set(origin.offset(0, -1, 0).toString(), 'dirt');
    await expect(tendFarm(session, actions, single, ctx())).rejects.toMatchObject({ details: { requirement: 'hoe' } });
    items.push(stack('iron_hoe', 1));
    await expect(tendFarm(session, actions, single, ctx())).rejects.toMatchObject({ details: { requirement: 'wheat_seeds' } });
    controller.config.areas[0]!.min.y = 64;
    expect(() => inspectFarm(session, single)).toThrowError(expect.objectContaining({ code: 'NOT_AUTHORIZED' }));
    const signal = AbortSignal.abort(new Fault('CANCELLED'));
    await expect(tendFarm(session, actions, single, { ...ctx(), signal })).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('counts only visible in-pen animals and refuses unlisted, full, or understocked pens', async () => {
    const { controller, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    const key = data.entitiesByName.cow!.metadataKeys!.indexOf('baby');
    const cow = (id: number, x: number, baby = false) => ({
      id, name: 'cow', isValid: true, position: origin.offset(x, 0, 0), metadata: { [key]: baby }
    });
    Object.assign(fake.entities, { 1: cow(1, 1), 2: cow(2, 2), 3: cow(3, 3, true), 4: cow(4, 5) });
    expect(() => controller.pen('dairy')).toThrowError(expect.objectContaining({ code: 'NOT_AUTHORIZED' }));
    expect(livestock(controller.session, pen).summary).toMatchObject({ adults: 2, young: 1, feed: 'wheat' });
    await expect(breed(controller.session, controller.actions, pen, ctx())).rejects.toMatchObject({ code: 'PEN_FULL' });
    delete fake.entities[3];
    await expect(breed(controller.session, controller.actions, pen, ctx())).rejects.toMatchObject({
      code: 'NOT_FOUND', details: { requirement: 'wheat' }
    });
  });

  it('keeps the cooldown after cancellation and only counts a new baby inside the pen', async () => {
    const { controller, fake, stack, items } = gameFixture();
    controller.config.pens.push({ ...pen, auto: false });
    await controller.session.start(ctx().signal);
    items.push(stack('wheat', 2));
    const adult = (id: number) => ({ id, name: 'cow', isValid: true, position: origin.offset(id, 0, 0), metadata: [] });
    Object.assign(fake.entities, { 1: adult(1), 2: adult(2) });
    const feed = vi.spyOn(controller.actions, 'feed').mockResolvedValue();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const clock = Date.now();
      const cancel = new AbortController();
      const action = ctx();
      action.update = progress => {
        if (progress.step === 'confirm_birth') cancel.abort(new Fault('CANCELLED'));
      };
      await expect(controller.breedPen('dairy', { ...action, signal: cancel.signal })).rejects.toThrow();
      expect(feed).toHaveBeenCalledTimes(2);
      await expect(controller.breedPen('dairy', ctx())).rejects.toMatchObject({ code: 'COOLDOWN' });
      vi.setSystemTime(clock + 316_000);
      const outside = { ...adult(3), position: origin.offset(6, 0, 0) };
      const key = data.entitiesByName.cow!.metadataKeys!.indexOf('baby');
      const verify = ctx();
      verify.update = progress => {
        if (progress.step === 'confirm_birth') Object.assign(fake.entities, {
          3: { ...outside, metadata: { [key]: true } },
          4: { ...adult(4), position: origin, metadata: { [key]: true } }
        });
      };
      await expect(controller.breedPen('dairy', verify)).resolves.toMatchObject({
        fed: 2, newbornObserved: true, young: 1, position: { x: 0, y: 64, z: 0 }
      });
    } finally { vi.useRealTimers(); }
  });

  it('does not report breeding when food was used but no young animal appeared', async () => {
    const { controller, fake, items, stack } = gameFixture();
    await controller.session.start(ctx().signal);
    items.push(stack('wheat', 2));
    const adult = (id: number) => ({ id, name: 'cow', isValid: true, position: origin.offset(id, 0, 0), metadata: [] });
    Object.assign(fake.entities, { 1: adult(1), 2: adult(2) });
    vi.spyOn(controller.actions, 'feed').mockResolvedValue();
    await expect(breed(controller.session, controller.actions, pen, ctx())).rejects.toMatchObject({
      code: 'ACTION_FAILED', details: { requirement: 'newborn_not_observed', fed: 2 }
    });
  }, 25_000);

  it('runs only opted-in daytime work, gives it a task ID and respects the scan interval', async () => {
    const { controller, patches, items, stack, events, fake } = gameFixture();
    controller.config.farm = { ...plot, dimension: 'overworld', width: 1 };
    controller.config.pens.push(pen);
    patches.set(origin.offset(0, -1, 0).toString(), 'farmland');
    items.push(stack('wheat_seeds', 1));
    const plant = vi.spyOn(controller.actions, 'plant').mockImplementation(async p => {
      patches.set(p.toString(), 'wheat');
    });
    await controller.session.start(ctx().signal);
    const now = vi.spyOn(Date, 'now');
    try {
      const start = Date.now();
      fake.time.timeOfDay = 14000;
      now.mockReturnValue(start + 500);
      events.emit('physicsTick');
      expect(controller.status().automatic.farm).toBeUndefined();
      fake.time.timeOfDay = 500;
      now.mockReturnValue(start + 1000);
      events.emit('physicsTick');
      await vi.waitFor(() => expect(controller.tasks.busy).toBe(false));
      expect(controller.tasks.get(controller.status().automatic.farm!).state).toBe('succeeded');
      patches.delete(origin.toString());
      now.mockReturnValue(start + 50_000);
      events.emit('physicsTick');
      expect(plant).toHaveBeenCalledOnce();
    } finally { now.mockRestore(); }
  });
});

describe('survival routines', () => {
  it('filters immature crops and non-food blocks', () => {
    const crop = (name: string, age: number) => ({ name, getProperties: () => ({ age }) } as unknown as Block);
    expect(ripe(crop('carrots', 6))).toBe(false);
    expect(ripe(crop('potatoes', 7))).toBe(true);
    expect(ripe(crop('beetroots', 3))).toBe(true);
    expect(ripe(crop('wheat', 7))).toBe(false);
  });

  it('leaves protected armor and unknown enchantment encodings untouched', () => {
    const { bot, fake, stack, items } = gameFixture();
    const iron = { ...stack('iron_helmet', 1), enchants: [] };
    const curse = { ...stack('diamond_helmet', 1), enchants: [{ name: 'binding_curse' }] };
    const custom = { ...stack('netherite_helmet', 1), enchants: { levels: [] } };
    items.push(iron, curse, custom);
    expect(upgrade(bot, 0)).toBe(iron);
    fake.inventory.slots[36] = curse;
    expect(upgrade(bot, 0)).toBeUndefined();
    fake.inventory.slots[36] = stack('elytra', 1);
    expect(upgrade(bot, 1)).toBeUndefined();
  });

  it('recognizes slimes even if the registry classifies them as generic mobs', () => {
    const { fake, bot } = gameFixture();
    fake.entities.slime = { name: 'slime', position: origin.offset(3, 0, 0) };
    expect(assessDanger(bot).reasons).toContain('hostile_nearby');
  });

  it('requires cover and stops shelter scanning when cancelled', async () => {
    const { controller, patches, fake, bot } = gameFixture();
    await controller.session.start(ctx().signal);
    fake.time.timeOfDay = 18000;
    expect(night(bot)).toBe(true);
    expect(covered(controller.session, origin)).toBe(false);
    for (const { position } of cabinPlan(origin).plan) {
      patches.set(new Vec3(position.x, position.y, position.z).toString(), 'oak_planks');
    }
    expect(covered(controller.session, origin)).toBe(true);
    await expect(seekShelter(controller.session, controller.actions, 4, ctx())).resolves.toMatchObject({ moved: false });
    patches.set(origin.offset(1, 0, 1).toString(), 'lava');
    expect(shelterQuality(controller.session, origin)).toBeUndefined();
    patches.delete(origin.offset(1, 0, 1).toString());
    fake.entities.creeper = { name: 'creeper', position: origin.offset(4, 0, 0) };
    expect(shelterQuality(controller.session, origin)).toBeUndefined();
    delete fake.entities.creeper;
    patches.delete(origin.offset(0, 2, 0).toString());
    const cancel = new AbortController();
    const seeking = seekShelter(controller.session, controller.actions, 4, { ...ctx(), signal: cancel.signal });
    cancel.abort(new Fault('CANCELLED'));
    await expect(seeking).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('tries a second shelter if the preferred lit site is unreachable', async () => {
    const { controller, patches, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    patches.clear();
    for (const x of [-4, 6]) {
      for (const { position } of cabinPlan(origin.offset(x, 0, 0)).plan) {
        patches.set(new Vec3(position.x, position.y, position.z).toString(), 'oak_planks');
      }
    }
    patches.set(origin.offset(5, 0, -1).toString(), 'torch');
    const move = vi.spyOn(controller.actions, 'move').mockRejectedValueOnce(new Fault('NO_PATH'));
    await expect(seekShelter(controller.session, controller.actions, 8, ctx())).resolves.toMatchObject({
      covered: true, moved: true, lit: false, position: { x: -3 }
    });
    expect(move.mock.calls[0]![0].x).toBeGreaterThanOrEqual(5);
    expect(fake.entity.position.x).toBe(-3);
    expect(move).toHaveBeenCalledTimes(2);
  });

  it('orders deep supports bottom-up and trims only supported bare soil from the top', async () => {
    const { controller, patches } = gameFixture();
    await controller.session.start(ctx().signal);
    controller.config.areas[0]!.min.y = 60;
    patches.clear();
    for (const y of [63, 62, 61]) patches.set(new Vec3(1, y, 1).toString(), 'air');
    patches.set(origin.toString(), 'dirt');
    patches.set(origin.offset(0, 1, 0).toString(), 'grass_block');
    const check = () => inspectCabin(controller.session, origin, 'oak_planks', { levelTerrain: true });
    expect(() => inspectCabin(controller.session, origin, 'oak_planks', { fillGaps: true })).toThrow();
    expect(check().gaps.map(p => p.y)).toEqual([61, 62, 63]);
    expect(check().cuts.map(c => c.position.y)).toEqual([65, 64]);
    patches.set(origin.offset(0, 1, 0).toString(), 'chest');
    expect(check).toThrow();
    patches.set(new Vec3(1, 60, 1).toString(), 'air');
    expect(check).toThrow();
  });

  it('requires separate ground permission and all accessories before beginning work', async () => {
    const { controller, patches, fake, items, stack } = gameFixture();
    await controller.session.start(ctx().signal);
    patches.clear();
    patches.set(origin.offset(-2, -1, 0).toString(), 'air');
    const options = { fillGaps: true, furnish: true };
    items.push(stack('oak_planks', 56));
    const build = () => buildCabin(controller.session, controller.actions, origin, 'oak_planks', ctx(), options);
    await expect(build()).rejects.toMatchObject({ code: 'NOT_FOUND', details: {
      missingFixtures: ['oak_door', 'torch'], needed: 56, missing: 0
    } });
    controller.config.areas[0]!.min.y = 64;
    await expect(build()).rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('checks crop permissions again even if the scan reports a forbidden position', async () => {
    const { controller, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    controller.config.areas = [];
    await expect(controller.actions.collectFood(1, 4, ctx())).rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
    expect(fake.dig).not.toHaveBeenCalled();
  });
});

describe('cabin and navigation simulation', () => {
  it('orders 55 unique placements on supported faces and leaves a two-block entrance', () => {
    const { plan, entrance, ground } = cabinPlan(origin);
    const key = (p: { x: number; y: number; z: number }) => new Vec3(p.x, p.y, p.z).toString();
    const supported = new Set(ground.map(key));
    expect(plan).toHaveLength(55);
    for (const { reference, position } of plan) {
      expect(supported.has(key(reference))).toBe(true);
      expect(supported.has(key(position))).toBe(false);
      supported.add(key(position));
    }
    expect(supported.has(key(entrance))).toBe(false);
    expect(supported.has(key({ ...entrance, y: entrance.y + 1 }))).toBe(false);
    expect(plan.filter(p => p.position.y === 66)).toHaveLength(25);
  });

  it('prevents partial builds on a bad site, missing supplies, or incomplete grant', async () => {
    const { controller, fake, patches } = gameFixture();
    await controller.session.start(ctx().signal);
    const build = (center = origin) => buildCabin(controller.session, controller.actions, center, 'oak_planks', ctx());
    await expect(build()).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    patches.clear();
    await expect(build(new Vec3(7, 64, 0))).rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
    await expect(build()).rejects.toMatchObject({ code: 'NOT_FOUND', details: { missing: 55 } });
    patches.set(origin.offset(0, -1, 0).toString(), 'water');
    await expect(build()).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    patches.clear();
    patches.set(origin.offset(0, 0, 3).toString(), 'stone');
    await expect(build()).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    patches.clear();
    fake.entities.visitor = { name: 'player', type: 'player', position: origin.clone() };
    await expect(build()).rejects.toMatchObject({ code: 'SITE_BLOCKED' });
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('aborts between placements and counts only matching shell blocks for a retry', async () => {
    const { controller, patches, stack, items } = gameFixture();
    await controller.session.start(ctx().signal);
    patches.clear();
    items.push(stack('oak_planks', 55));
    const cancel = new AbortController();
    const place = vi.spyOn(controller.actions, 'place').mockImplementation(async (block, reference) => {
      const position = new Vec3(reference.x, reference.y + 1, reference.z);
      patches.set(position.toString(), block);
      cancel.abort(new Fault('CANCELLED'));
      return { block, position };
    });
    await expect(buildCabin(controller.session, controller.actions, origin, 'oak_planks',
      { ...ctx(), signal: cancel.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(place).toHaveBeenCalledOnce();
    expect(inspectCabin(controller.session, origin, 'oak_planks')).toMatchObject({ existing: 1, needed: 54 });
    expect(() => inspectCabin(controller.session, origin, 'spruce_planks')).toThrow(Fault);
  });

  it('refuses blocked or distant waypoint destinations before starting a path', async () => {
    const { controller, patches, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    const base = controller.saveWaypoint('home', 'base', false);
    patches.set(origin.toString(), 'lava');
    await expect(controller.goToWaypoint('home', ctx())).rejects.toMatchObject({ code: 'NO_PATH' });
    controller.memory.save({ ...base, position: { x: 200, y: 64, z: 0 } }, true);
    await expect(controller.goToWaypoint('home', ctx())).rejects.toMatchObject({ code: 'OUT_OF_RANGE' });
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
  });

  it('chooses the fastest eligible pick and filters Silk Touch for ordinary stone drops', () => {
    const wood = { type: 1, name: 'wooden_pickaxe', enchants: [] };
    const stone = { type: 2, name: 'stone_pickaxe', enchants: [] };
    const silk = { type: 3, name: 'diamond_pickaxe', enchants: [{ name: 'silk_touch' }] };
    const bot = { heldItem: wood, inventory: { items: () => [wood, stone, silk] },
      entity: { onGround: true }, game: {} } as unknown as Bot;
    const block = { canHarvest: (id: number) => id > 0, digTime: (id: number) => 1000 / id } as unknown as Block;
    expect(harvestTool(bot, block)).toBe(silk);
    expect(harvestTool(bot, block, true)).toBe(stone);
    expect(() => harvestTool(bot, { canHarvest: () => false } as unknown as Block)).toThrow(Fault);
  });
});

describe('game adapter simulation', () => {
  it('reads game state, moves to a path goal and refuses out-of-bounds movement', async () => {
    const { bot, controller, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    expect(location(bot)).toEqual({ x: 0, y: 64, z: 0, dimension: 'overworld' });
    expect(health(bot)).toMatchObject({ health: 20, food: 20 });
    expect(inventory(bot)).toContainEqual({ item: 'bread', count: 2 });
    await expect(controller.actions.move({ x: 6, y: 64, z: 0 }, 0, ctx())).resolves.toMatchObject({ x: 6, reached: true });
    expect(fake.pathfinder.goto).toHaveBeenCalledOnce();
    await expect(controller.actions.move({ x: 200, y: 64, z: 0 }, 1, ctx())).rejects.toMatchObject({ code: 'OUT_OF_RANGE' });
  });

  it('confirms collection via inventory change and rejects unavailable recipes', async () => {
    const { controller, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    await expect(controller.actions.collect('oak_log', 1, 24, ctx())).resolves.toMatchObject({ collected: 1, mined: 1 });
    expect(fake.dig).toHaveBeenCalledOnce();
    await expect(controller.actions.craft('stone_pickaxe', 1, undefined, ctx())).rejects.toMatchObject({ code: 'NO_RECIPE' });
    expect(fake.recipesFor).toHaveBeenCalledWith(data.itemsByName.stone_pickaxe!.id, null, 1, null);
  });

  it('dispatches auto-eating on idle, choosing safe food and updating the actual hunger', async () => {
    const { controller, fake, events } = gameFixture();
    await controller.session.start(ctx().signal);
    fake.food = 12;
    events.emit('health');
    const id = controller.tasks.activeId;
    expect(id).toBeTruthy();
    await vi.waitFor(() => expect(controller.tasks.get(id!)).toMatchObject({
      action: 'auto_eat', state: 'succeeded', result: { ate: true, item: 'bread', food: 17 }
    }));
    await expect(controller.actions.eat('pufferfish', ctx())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('detects an approaching creeper and chooses a further loaded safe point', async () => {
    const { bot, controller, fake, events } = gameFixture();
    await controller.session.start(ctx().signal);
    fake.entities.creeper = { name: 'creeper', position: new Vec3(4, 64, 0) };
    expect(assessDanger(bot)).toEqual({ reasons: ['hostile_nearby'], hostileCount: 1 });
    expect(retreatTarget(bot, [{ x: -5, y: 64, z: 0 }])).toEqual({ x: -5, y: 64, z: 0 });
    events.emit('physicsTick');
    expect(() => controller.action('move', 1000, async () => true)).toThrowError(
      expect.objectContaining({ code: 'DANGER' })
    );
  });

  it('interrupts ordinary work and retreats to a recorded safe point', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { bot, controller, fake, events } = gameFixture();
    try {
      await controller.session.start(ctx().signal);
      events.emit('physicsTick');
      expect(controller.status().lastSafePosition).toEqual({ ...origin, dimension: 'overworld' });
      const active = controller.action('follow_player', 5000, async ({ signal }) =>
        new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })));
      bot.entity.position = new Vec3(6, 64, 0);
      fake.entities.creeper = { name: 'creeper', position: new Vec3(9, 64, 0) };
      now += 2000;
      events.emit('physicsTick');
      expect(controller.tasks.get(active.id)).toMatchObject({ state: 'failed', error: { code: 'DANGER' } });
      await vi.waitFor(() => expect(controller.tasks.busy).toBe(false));
      now += 300;
      events.emit('physicsTick');
      const retreat = controller.status().retreatTaskId;
      expect(retreat).toBeTruthy();
      await vi.waitFor(() => expect(controller.tasks.get(retreat!)).toMatchObject({
        action: 'auto_retreat', state: 'succeeded', result: { x: 0, y: 64, z: 0, reached: true }
      }));
    } finally {
      clock.mockRestore();
    }
  });

  it('clears controls and reports disconnect without exposing the raw reason', async () => {
    const { controller, fake, events } = gameFixture();
    await controller.session.start(ctx().signal);
    const work = controller.action('move_to', 5000, async ({ signal }) =>
      new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })));
    events.emit('end', 'untrusted kick with sensitive details');
    expect(controller.tasks.get(work.id)).toMatchObject({ state: 'failed', error: { code: 'DISCONNECTED' } });
    expect(controller.status()).toMatchObject({ connection: 'disconnected', lastEnd: 'connection_ended' });
    expect(JSON.stringify(controller.status())).not.toContain('sensitive');
    expect(fake.pathfinder.setGoal).toHaveBeenCalledWith(null);
    expect(fake.clearControlStates).toHaveBeenCalled();
    expect(fake.stopDigging).toHaveBeenCalled();
  });

  it('latches emergency stop and discards both the running action and queue', async () => {
    const { controller, fake } = gameFixture();
    await controller.session.start(ctx().signal);
    const active = controller.action('move_to', 5000, async ({ signal }) =>
      new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })));
    const runner = vi.fn();
    const queued = controller.action('dig_block', 5000, runner);
    expect(controller.emergencyStop()).toMatchObject({ halted: true, connection: 'disconnected', pending: 0 });
    expect(controller.tasks.get(active.id).state).toBe('cancelled');
    expect(controller.tasks.get(queued.id).state).toBe('cancelled');
    expect(runner).not.toHaveBeenCalled();
    expect(fake.end).toHaveBeenCalledOnce();
  });
});
