import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from 'mineflayer';
import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { harvestTool, type Block } from '../../src/actions.js';
import { buildCabin, cabinPlan, inspectCabin } from '../../src/cabin.js';
import { Fault } from '../../src/fault.js';
import { covered, night, ripe, seekShelter, upgrade } from '../../src/survival.js';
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
    patches.delete(origin.offset(0, 2, 0).toString());
    const cancel = new AbortController();
    const seeking = seekShelter(controller.session, controller.actions, 4, { ...ctx(), signal: cancel.signal });
    cancel.abort(new Fault('CANCELLED'));
    await expect(seeking).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fake.pathfinder.goto).not.toHaveBeenCalled();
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
