import { setTimeout as sleep } from 'node:timers/promises';
import type { Bot } from 'mineflayer';
import { Vec3 } from 'vec3';
import minecraftData from 'minecraft-data';
import { canEdit, canUseContainer, type Plot, type Position } from './config.js';
import { mature, produce, reserveFor, waterSite } from './farm.js';
import { checkAbort, Fault } from './fault.js';
import { countItem, location } from './observations.js';
import { craftBatches, syncWindow } from './crafting.js';
import { pathGoals, point, vector, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';
import { groundIsSafe } from './safety.js';
import { armor, crops, ripe, slots, upgrade } from './survival.js';

const air = new Set(['air', 'cave_air', 'void_air']);
const natural = /^(?:[a-z_]+_(?:log|stem|ore|leaves|planks|wool)|stone|cobblestone|deepslate|cobbled_deepslate|dirt|grass_block|sand|red_sand|gravel|clay|granite|andesite|diorite|netherrack|crafting_table|glass|bricks|stone_bricks)$/;
const placement = /^(?:[a-z_]+_(?:planks|log|wool)|stone|cobblestone|dirt|glass|bricks|stone_bricks|crafting_table)$/;
const harmfulFood = new Set([
  'rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'suspicious_stew', 'chorus_fruit',
  'chicken', 'ominous_bottle'
]);
const faces = {
  top: new Vec3(0, 1, 0), bottom: new Vec3(0, -1, 0), east: new Vec3(1, 0, 0),
  west: new Vec3(-1, 0, 0), south: new Vec3(0, 0, 1), north: new Vec3(0, 0, -1)
};
const rayFaces = [faces.bottom, faces.top, faces.north, faces.south, faces.west, faces.east];
export type Face = keyof typeof faces;
export type Slot = 'hand' | 'off-hand' | 'head' | 'torso' | 'legs' | 'feet';
export type Block = NonNullable<ReturnType<Bot['blockAt']>>;

export function harvestTool(bot: Bot, block: Block, ordinaryDrops = false) {
  const held = bot.heldItem;
  const suitable = (item: Bot['heldItem']) => block.canHarvest(item?.type ?? null) &&
    !(ordinaryDrops && item && (!Array.isArray(item.enchants) ||
      item.enchants.some(e => !e.name || e.name.endsWith('silk_touch'))));
  const time = (item: Bot['heldItem']) => block.digTime(item?.type ?? null,
    bot.game.gameMode === 'creative', false, !bot.entity.onGround, item?.enchants, bot.entity.effects);
  const keep = suitable(held);
  let best = keep ? held : null;
  let fastest = keep ? time(held) : Infinity;
  for (const item of bot.inventory.items()) {
    if (!/_(pickaxe|axe|shovel|hoe)$|^shears$/.test(item.name) || !suitable(item)) continue;
    const duration = time(item);
    if (duration < fastest) {
      best = item;
      fastest = duration;
    }
  }
  if (!best && !keep) throw new Fault('NOT_FOUND', { requirement: 'harvest_tool', block: block.name });
  return best;
}

export function chooseFood(bot: Bot, item?: string, reserve?: (name: string) => number) {
  const data = minecraftData(bot.version);
  const missing = 20 - bot.food;
  return bot.inventory.items().filter(stack => !harmfulFood.has(stack.name) && !stack.name.endsWith('_bucket') &&
    (!item || item === stack.name) && data.foodsByName[stack.name] &&
    (!reserve || countItem(bot, stack.type) > reserve(stack.name)))
    .sort((a, b) => {
      const quality = (name: string) => {
        const food = data.foodsByName[name]!;
        return Math.min(missing, food.foodPoints) * 4 + food.saturation -
          Math.max(0, food.foodPoints - missing) * 2;
      };
      return quality(b.name) - quality(a.name);
    })[0];
}

export class GameActions {
  constructor(private readonly session: GameSession) {}
  private get bot() { return this.session.current(); }

  async move(target: Position, radius: number, context: ActionContext) {
    await this.goto(new pathGoals.GoalNear(target.x, target.y, target.z, radius), target, context);
    const actual = this.bot.entity.position.floored();
    if (actual.distanceTo(vector(target)) > radius) throw new Fault('NO_PATH');
    return { ...location(this.bot), reached: true };
  }

  async follow(player: string, distance: number, seconds: number, context: ActionContext) {
    const bot = this.bot;
    const findPlayer = () => {
      const entity = Object.values(bot.players).find(p => p.username.toLowerCase() === player.toLowerCase())?.entity;
      if (!entity || entity === bot.entity) throw new Fault('NOT_FOUND');
      this.session.guard(entity.position);
      return entity;
    };
    const target = findPlayer();
    const until = Date.now() + seconds * 1000;
    bot.pathfinder.setGoal(new pathGoals.GoalFollow(target, distance), true);
    try {
      while (Date.now() < until) {
        await sleep(200, undefined, { signal: context.signal });
        if (findPlayer() !== target) throw new Fault('NOT_FOUND');
      }
      const distanceToPlayer = bot.entity.position.distanceTo(target.position);
      if (distanceToPlayer > distance + 1) throw new Fault('NO_PATH', { distance: Math.round(distanceToPlayer) });
      return { player: target.username, seconds, distance: Math.round(distanceToPlayer * 10) / 10, ...location(bot) };
    } finally {
      if (this.session.connected) bot.pathfinder.setGoal(null);
    }
  }

  async look(target: Position, context: ActionContext) {
    this.session.guard(target);
    await this.atomic(context, () => this.bot.lookAt(vector(target).offset(0.5, 0.5, 0.5), true));
    return { yaw: this.bot.entity.yaw, pitch: this.bot.entity.pitch, target };
  }

  async dig(target: Position, context: ActionContext, expected?: string, ordinaryDrops = false, verify?: () => void) {
    let block = this.editableBlock(target, expected);
    await this.approach(block, context);
    block = this.editableBlock(target, block.name);
    const bot = this.bot;
    const tool = harvestTool(bot, block, ordinaryDrops);
    if (tool && tool !== bot.heldItem) {
      await this.atomic(context, () => bot.equip(tool, 'hand'));
      if (bot.heldItem?.type !== tool.type) throw new Fault('ACTION_FAILED');
    }
    checkAbort(context.signal);
    this.editableBlock(target, block.name);
    const face = this.visibleFace(block);
    if (!bot.canDigBlock(block) || !face) throw new Fault('NO_PATH', { phase: 'dig', position: target });
    verify?.();
    await bot.dig(block, true, face);
    checkAbort(context.signal);
    const updated = bot.blockAt(block.position);
    if (!updated || updated.type === block.type) throw new Fault('ACTION_FAILED');
    return { block: block.name, position: point(block.position), tool: tool?.name ?? null };
  }

  async place(item: string, reference: Position, face: Face, context: ActionContext, fixture = false) {
    const bot = this.bot;
    const side = faces[face];
    const target = vector(reference).plus(side);
    this.requireEdit(target);
    const door = /^(oak|birch|spruce|dark_oak)_door$/.test(item);
    if ((!placement.test(item) && !(fixture && face === 'top' && (door || item === 'torch'))) ||
      !bot.registry.blocksByName[item]) throw new Fault('NOT_AUTHORIZED');
    const upper = target.offset(0, 1, 0);
    const checkDoor = () => {
      if (!door) return;
      this.requireEdit(upper);
      if (!air.has(this.block(upper).name)) throw new Fault('SITE_BLOCKED');
    };
    checkDoor();
    const anchor = this.block(reference);
    if (anchor.boundingBox !== 'block' || anchor.entity || anchor.name === 'crafting_table' || !natural.test(anchor.name)) {
      throw new Fault('NOT_AUTHORIZED');
    }
    await this.approach(anchor, context);
    const sameAnchor = this.block(reference);
    if (anchor.stateId !== sameAnchor.stateId || !air.has(this.block(target).name) ||
      bot.entity.position.floored().equals(target) ||
      bot.entity.position.floored().offset(0, 1, 0).equals(target)) throw new Fault('ACTION_FAILED');
    if (Object.values(bot.entities).some(entity => entity !== bot.entity && entity.type !== 'object' && entity.name !== 'item' &&
      entity.position.floored().equals(target))) throw new Fault('ACTION_FAILED');
    await this.equip(item, 'hand', context);
    this.requireEdit(target);
    if (!air.has(this.block(target).name) || this.block(reference).stateId !== sameAnchor.stateId) {
      throw new Fault('ACTION_FAILED');
    }
    checkDoor();
    await this.atomic(context, () => bot.placeBlock(sameAnchor, side));
    if (door) await this.waitDoor(target, item, false, context);
    if (bot.blockAt(target)?.name !== item) throw new Fault('ACTION_FAILED');
    return { block: item, position: point(target) };
  }

  private async waitDoor(pos: Vec3, item: string, open: boolean, context: ActionContext) {
    for (let i = 0; i < 25; i++) {
      checkAbort(context.signal);
      const lower = this.block(pos);
      const upper = this.block(pos.offset(0, 1, 0));
      if (lower.name === item && upper.name === item && lower.getProperties().half === 'lower' &&
        upper.getProperties().half === 'upper' && [lower, upper].every(b => b.getProperties().open === open)) return;
      await sleep(60, undefined, { signal: context.signal });
    }
    throw new Fault('ACTION_FAILED', { requirement: 'door_state' });
  }

  async crossDoor(center: Position, enter: boolean, context: ActionContext) {
    const pos = vector(center).offset(0, 0, 2);
    const exit = vector(center).offset(0, 0, 3);
    const item = this.block(pos).name;
    if (!/^(oak|birch|spruce|dark_oak)_door$/.test(item)) throw new Fault('NOT_FOUND');
    const door = () => {
      this.requireEdit(pos);
      this.requireEdit(pos.offset(0, 1, 0));
      const block = this.block(pos);
      const upper = this.block(pos.offset(0, 1, 0));
      if (block.name !== item || upper.name !== item || block.getProperties().half !== 'lower' ||
        upper.getProperties().half !== 'upper' || block.getProperties().powered ||
        !['north', 'south'].includes(String(block.getProperties().facing))) throw new Fault('SITE_BLOCKED');
      return block;
    };
    const toggle = async (open: boolean) => {
      const block = door();
      if (block.getProperties().open === open) return;
      if (Object.values(this.bot.entities).some(e => e.type === 'player' && e.position.floored().equals(pos))) {
        throw new Fault('SITE_BLOCKED');
      }
      await this.atomic(context, () => this.bot.activateBlock(block));
      await this.waitDoor(pos, item, open, context);
    };
    door();
    await this.move(enter ? exit : center, 0, context);
    const bot = this.bot;
    const destination = (enter ? vector(center) : exit).offset(0.5, 0, 0.5);
    const start = enter ? exit : vector(center);
    const deadline = Date.now() + 6000;
    // Keep the crossing on the center line. Pathfinder treats open doors as solid blocks.
    const walk = async (target: Vec3, crossing: boolean) => {
      try {
        while (bot.entity.position.distanceTo(target) > 0.24) {
          checkAbort(context.signal);
          this.session.guard(target);
          const delta = target.minus(bot.entity.position);
          if (Date.now() >= deadline || Math.abs(delta.y) > 0.35 ||
            (crossing && !door().getProperties().open)) throw new Fault('NO_PATH');
          await bot.look(Math.atan2(-delta.x, -delta.z), 0, true);
          checkAbort(context.signal);
          bot.setControlState('forward', true);
          await sleep(40, undefined, { signal: context.signal });
        }
      } finally {
        bot.setControlState('forward', false);
      }
      await sleep(220, undefined, { signal: context.signal });
    };
    await walk(start.offset(0.5, 0, 0.5), false);
    for (let z = 0; z <= 3; z++) {
      const p = vector(center).offset(0, 0, z);
      if (!groundIsSafe(bot, p) && (z !== 2 || this.block(p.offset(0, -1, 0)).boundingBox !== 'block')) {
        throw new Fault('SITE_BLOCKED');
      }
    }
    await toggle(true);
    await walk(destination, true);
    if (!bot.entity.position.floored().equals(destination.floored())) throw new Fault('NO_PATH');
    await toggle(false);
    return { ...location(bot), reached: true, doorClosed: true };
  }

  async equipArmor(context: ActionContext) {
    const bot = this.bot;
    const changed = [];
    for (const [index, slot] of slots.entries()) {
      checkAbort(context.signal);
      const piece = upgrade(bot, index);
      if (!piece) continue;
      await this.atomic(context, async () => {
        await bot.equip(piece, slot);
        checkAbort(context.signal);
        await syncWindow(bot, bot.inventory);
      });
      if (bot.inventory.slots[bot.getEquipmentDestSlot(slot)]?.type !== piece.type) throw new Fault('ACTION_FAILED');
      changed.push(slot);
      context.update({ step: 'armor', changed: changed.length });
    }
    return { changed, equipped: armor(bot) };
  }

  async equip(item: string, slot: Slot, context: ActionContext) {
    const bot = this.bot;
    const stack = bot.inventory.items().find(candidate => candidate.name === item);
    if (!stack) throw new Fault('NOT_FOUND');
    await this.atomic(context, () => bot.equip(stack, slot));
    if (bot.inventory.slots[bot.getEquipmentDestSlot(slot)]?.type !== stack.type) throw new Fault('ACTION_FAILED');
    return { item, slot };
  }

  async craft(item: string, count: number, table: Position | undefined, context: ActionContext) {
    const bot = this.bot;
    const entry = bot.registry.itemsByName[item];
    if (!entry) throw new Fault('NOT_FOUND');
    let station: Block | undefined;
    if (table) {
      this.requireEdit(table);
      station = this.block(table);
      if (station.name !== 'crafting_table') throw new Fault('NO_RECIPE');
      await this.approach(station, context);
      if (this.block(table).name !== 'crafting_table') throw new Fault('NO_RECIPE');
    }
    const recipe = bot.recipesFor(entry.id, null, count, station ?? null)[0];
    if (!recipe) throw new Fault('NO_RECIPE');
    const before = countItem(bot, entry.id);
    const batches = Math.ceil(count / recipe.result.count);
    const tableBlock = recipe.requiresTable ? station : undefined;
    await this.atomic(context, () => craftBatches(bot, recipe, batches, tableBlock, context.signal));
    const crafted = countItem(bot, entry.id) - before;
    if (crafted < count) throw new Fault('ACTION_FAILED', { crafted });
    return { item, crafted, inventoryCount: countItem(bot, entry.id), batches };
  }

  async feed(animal: Bot['entity'], feed: string, context: ActionContext) {
    const bot = this.bot;
    const id = bot.registry.itemsByName[feed]!.id;
    const before = countItem(bot, id);
    const eye = bot.entity.position.offset(0, 1.62, 0);
    const ray = animal.position.offset(0, animal.height / 2, 0).minus(eye);
    const distance = ray.norm();
    this.session.guard(animal.position);
    if (!animal.isValid || bot.heldItem?.type !== id || !distance || distance > 3 ||
      bot.world.raycast(eye, ray.scaled(1 / distance), distance - 0.1)) throw new Fault('NO_PATH');
    await this.atomic(context, () => bot.activateEntity(animal));
    for (let i = 0; i < 25; i++) {
      await sleep(60, undefined, { signal: context.signal });
      if (countItem(bot, id) === before - 1) return;
    }
    throw new Fault('ACTION_FAILED', { requirement: 'feed_consumption' });
  }

  private async prepareSoil(p: Vec3, item: string, valid: string[], context: ActionContext) {
    const below = p.offset(0, -1, 0);
    const verify = () => {
      this.requireEdit(p);
      this.requireEdit(below);
      const soil = this.block(below);
      if (this.block(p).name !== 'air' || !valid.includes(soil.name)) throw new Fault('SITE_BLOCKED');
      return soil;
    };
    await this.approach(verify(), context);
    await this.equip(item, 'hand', context);
    const soil = verify();
    if (!this.visibleFace(soil)) throw new Fault('NO_PATH');
    return soil;
  }

  async till(p: Vec3, hoe: string, context: ActionContext) {
    const soil = await this.prepareSoil(p, hoe, ['grass_block', 'dirt'], context);
    await this.atomic(context, () => this.bot.activateBlock(soil, faces.top));
    for (let i = 0; i < 25; i++) {
      await sleep(60, undefined, { signal: context.signal });
      if (this.block(soil.position).name === 'farmland') return;
    }
    throw new Fault('ACTION_FAILED', { requirement: 'farmland' });
  }

  async irrigate(plot: Plot, context: ActionContext) {
    if (!plot.water || waterSite(this.session, plot) !== 'empty') throw new Fault('SITE_BLOCKED');
    const bot = this.bot;
    const p = vector(plot.water);
    const floor = p.offset(0, -1, 0);
    const sides = [p.offset(1, 1, 0), p.offset(-1, 1, 0), p.offset(0, 1, 1), p.offset(0, 1, -1)];
    const standing = sides.filter(q => this.session.inRange(q) && groundIsSafe(bot, q))
      .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))[0];
    if (!standing) throw new Fault('NO_PATH', { requirement: 'water_edge' });
    await this.move(standing, 0, context);
    await this.equip('water_bucket', 'hand', context);
    await this.atomic(context, () => bot.lookAt(floor.offset(0.5, 1, 0.5), true));
    await sleep(150, undefined, { signal: context.signal });
    const hit = bot.blockAtCursor(4) as (Block & { face: number }) | null;
    if (!hit?.position.equals(floor) || hit.face !== 1 || waterSite(this.session, plot) !== 'empty' ||
      bot.heldItem?.name !== 'water_bucket' || !bot.entity.onGround ||
      Object.values(bot.entities).some(e => e.position.floored().equals(p))) {
      throw new Fault('SITE_BLOCKED', { requirement: 'visible_water_floor' });
    }
    checkAbort(context.signal);
    bot.activateItem();
    try {
      for (let i = 0; i < 30; i++) {
        await sleep(60, undefined, { signal: context.signal });
        if (this.block(p).name === 'water' && waterSite(this.session, plot) === 'source') return;
      }
      throw new Fault('ACTION_FAILED', { requirement: 'water_source' });
    } finally {
      if (this.session.connected) bot.deactivateItem();
    }
  }

  async plant(p: Vec3, crop: keyof typeof produce, context: ActionContext, reserve = 0) {
    const bot = this.bot;
    const soil = await this.prepareSoil(p, produce[crop].seed, ['farmland'], context);
    const seed = produce[crop].seed;
    if (countItem(bot, bot.registry.itemsByName[seed]!.id) <= Math.max(reserve, reserveFor(this.session, seed))) {
      throw new Fault('NOT_FOUND', { requirement: 'seed_reserve', seed });
    }
    await this.atomic(context, () => bot.placeBlock(soil, faces.top));
    await this.atomic(context, () => syncWindow(bot, bot.inventory));
    if (this.block(p).name !== crop) throw new Fault('ACTION_FAILED', { requirement: 'plant', position: point(p) });
  }

  async harvest(p: Vec3, name: keyof typeof produce, context: ActionContext) {
    const bot = this.bot;
    this.requireEdit(p);
    const soil = this.block(p.offset(0, -1, 0));
    if (soil.name !== 'farmland') throw new Fault('NO_PATH');
    await this.approach(soil, context);
    checkAbort(context.signal);
    this.requireEdit(p);
    const crop = this.block(p);
    if (!mature(crop, name) || !bot.canDigBlock(crop) || !this.visibleFace(soil) ||
      this.block(soil.position).name !== 'farmland') throw new Fault('NO_PATH');
    const existing = new Set(Object.keys(bot.entities));
    const id = bot.registry.itemsByName[produce[name].item]!.id;
    const before = countItem(bot, id);
    await bot.dig(crop, true, faces.top);
    checkAbort(context.signal);
    if (this.block(p).name !== 'air') throw new Fault('ACTION_FAILED');
    await this.pickUp(id, p, existing, () => countItem(bot, id) > before, context);
    const seed = bot.registry.itemsByName[produce[name].seed]!.id;
    if (seed !== id && !countItem(bot, seed)) {
      await this.pickUp(seed, p, existing, () => countItem(bot, seed) > 0, context);
    }
    await this.atomic(context, () => syncWindow(bot, bot.inventory));
  }

  async collectFood(count: number, radius: number, context: ActionContext, replant = true) {
    const bot = this.bot;
    const data = minecraftData(bot.version);
    const origin = bot.entity.position.clone();
    const ids = crops.map(name => data.blocksByName[name]!.id);
    const food = ['carrot', 'potato', 'beetroot'].map(name => data.itemsByName[name]!.id);
    const before = food.map(id => countItem(bot, id));
    const delta = () => food.map((id, i) => Math.max(0, countItem(bot, id) - before[i]!));
    const total = () => delta().reduce((sum, n) => sum + n, 0);
    const tried = new Set<string>();
    let harvested = 0;
    let replanted = 0;
    let failures = 0;
    while (total() < count && failures < 3 && tried.size < 32) {
      checkAbort(context.signal);
      const [p] = bot.findBlocks({ point: origin, maxDistance: radius, count: 1, matching: ids,
        useExtraInfo: b => ripe(b) && this.session.inRange(b.position) && !tried.has(b.position.toString()) &&
          canEdit(this.session.config, worldDimension(bot), b.position) });
      if (!p) break;
      tried.add(p.toString());
      const previous = total();
      this.requireEdit(p);
      const crop = crops.find(name => name === this.block(p).name);
      if (!crop) throw new Fault('SITE_BLOCKED');
      try {
        await this.harvest(p, crop, context);
        harvested++;
      } catch (error) {
        checkAbort(context.signal);
        if (!(error instanceof Fault) || !['NO_PATH', 'NOT_FOUND'].includes(error.code)) throw error;
        failures++;
        continue;
      }
      if (replant) {
        context.update({ step: 'replant', harvested, replanted, position: point(p) });
        await this.plant(p, crop, context);
        replanted++;
      }
      failures = total() > previous ? 0 : failures + 1;
      context.update({ step: 'food', harvested, collected: total(), requested: count });
    }
    const items = delta().flatMap((n, i) => n ? [{ item: data.items[food[i]!]!.name, count: n }] : []);
    const result = { harvested, replanted, collected: total(), requested: count, items };
    if (total() < count) throw new Fault(failures >= 3 ? 'NO_PATH' : 'NOT_FOUND', result);
    return result;
  }

  async collect(name: string, count: number, radius: number, context: ActionContext) {
    const bot = this.bot;
    const data = minecraftData(bot.version);
    const source = data.blocksByName[name];
    const dropId = source?.drops[0];
    const drop = typeof dropId === 'number' ? data.items[dropId] : undefined;
    if (!source || !drop || source.drops.length !== 1 || !natural.test(name)) throw new Fault('INVALID_ARGUMENT');
    const origin = bot.entity.position.clone();
    const before = countItem(bot, drop.id);
    const delta = () => Math.max(0, countItem(bot, drop.id) - before);
    const tried = new Set<string>();
    let mined = 0;
    let failures = 0;
    let lastFailure: Fault | undefined;
    while (delta() < count && failures < 3 && tried.size < count * 3 + 3) {
      checkAbort(context.signal);
      this.session.guard();
      const [target] = bot.findBlocks({
        point: origin, maxDistance: radius, count: 1, matching: source.id,
        useExtraInfo: block => this.session.inRange(block.position) &&
          canEdit(this.session.config, worldDimension(bot), block.position) && !tried.has(block.position.toString())
      });
      if (!target) break;
      tried.add(target.toString());
      const previous = delta();
      const existing = new Set(Object.keys(bot.entities));
      try {
        await this.dig(target, context, name, drop.name !== name);
        mined += 1;
        await this.pickUp(drop.id, target, existing, () => delta() > previous, context);
      } catch (error) {
        checkAbort(context.signal);
        if (!this.session.connected) throw error;
        lastFailure = error instanceof Fault ? error : new Fault('ACTION_FAILED');
        if (lastFailure.code === 'NOT_FOUND') break;
      }
      // Recent Java versions can deliver the pickup event before Mineflayer updates a merged stack.
      if (delta() <= previous) await this.atomic(context, () => syncWindow(bot, bot.inventory));
      failures = delta() > previous ? 0 : failures + 1;
      context.update({ block: name, item: drop.name, collected: delta(), requested: count, mined });
    }
    const result = { block: name, item: drop.name, collected: delta(), requested: count, mined };
    if (result.collected < count) throw new Fault(lastFailure?.code ?? 'NOT_FOUND', { ...result, lastFailure: lastFailure?.details });
    return result;
  }

  async eat(item: string | undefined, context: ActionContext) {
    const bot = this.bot;
    const before = bot.food;
    if (before >= 20) return { ate: false, food: before };
    const food = chooseFood(bot, item, name => reserveFor(this.session, name));
    if (!food) throw new Fault('NOT_FOUND');
    await this.equip(food.name, 'hand', context);
    // Consumption can be stopped with deactivateItem, so a safety retreat may reuse the session.
    await bot.consume();
    // The held slot update can precede the health packet.
    for (let i = 0; i < 12 && bot.food <= before; i++) await sleep(50, undefined, { signal: context.signal });
    checkAbort(context.signal);
    if (bot.food <= before) throw new Fault('ACTION_FAILED');
    return { ate: true, item: food.name, food: bot.food, previousFood: before };
  }

  async container(target: Position, context: ActionContext, transfer?: {
    direction: 'deposit' | 'withdraw'; item: string; count: number
  }) {
    const bot = this.bot;
    const permitted = () => {
      this.session.guard(target);
      if (!canUseContainer(this.session.config, worldDimension(bot), target)) throw new Fault('NOT_AUTHORIZED');
      const block = this.block(target);
      if (block.name !== 'barrel' && (block.name !== 'chest' || block.getProperties().type !== 'single')) {
        throw new Fault('NOT_AUTHORIZED');
      }
      return block;
    };
    await this.approach(permitted(), context);
    const chest = await this.atomic(context, () => bot.openContainer(permitted()));
    try {
      if (!transfer) {
        const totals = new Map<string, number>();
        for (const stack of chest.containerItems()) totals.set(stack.name, (totals.get(stack.name) ?? 0) + stack.count);
        return { position: target, items: [...totals].map(([item, count]) => ({ item, count })) };
      }
      const { direction, item, count } = transfer;
      const entry = bot.registry.itemsByName[item];
      if (!entry) throw new Fault('NOT_FOUND');
      const source = direction === 'deposit' ? chest.items() : chest.containerItems();
      if (source.filter(stack => stack.type === entry.id).reduce((sum, stack) => sum + stack.count, 0) < count) {
        throw new Fault('NOT_FOUND');
      }
      const before = chest.count(entry.id, null);
      await this.atomic(context, async () => {
        permitted();
        await chest[direction](entry.id, null, count);
        await syncWindow(bot, chest);
      });
      const difference = chest.count(entry.id, null) - before;
      const moved = direction === 'deposit' ? -difference : difference;
      if (moved !== count) throw new Fault('ACTION_FAILED', { moved });
      return { direction, item, moved, position: target };
    } finally {
      if (this.session.connected) chest.close();
    }
  }

  async starter(count: number, radius: number, context: ActionContext) {
    const bot = this.bot;
    const have = (item: string) => countItem(bot, bot.registry.itemsByName[item]!.id);
    const step = async <T>(name: string, act: (context: ActionContext) => Promise<T>) => {
      checkAbort(context.signal);
      context.update({ step: name });
      return act({ ...context, update: progress => context.update({ step: name, ...progress }) });
    };
    const wood = await step('oak_logs', ctx => this.collect('oak_log', count, radius, ctx));
    const planks = await step('oak_planks', ctx => this.craft('oak_planks', count * 4, undefined, ctx));
    await step('sticks', ctx => this.craft('stick', 4, undefined, ctx));
    await step('crafting_table', ctx => this.craft('crafting_table', 1, undefined, ctx));
    const table = await step('place_table', ctx => this.placeCraftingTable(ctx));
    await step('wooden_pickaxe', ctx => this.craft('wooden_pickaxe', 1, table, ctx));
    await step('equip_wooden_pickaxe', ctx => this.equip('wooden_pickaxe', 'hand', ctx));
    const stone = await step('cobblestone', ctx => this.collect('stone', 3, radius, ctx));
    checkAbort(context.signal);
    if (have('stick') < 2) throw new Fault('NOT_FOUND', { requirement: 'stick' });
    const pickaxe = await step('stone_pickaxe', ctx => this.craft('stone_pickaxe', 1, table, ctx));
    return { oakLogsCollected: wood.collected, oakPlanksCrafted: planks.crafted,
      craftingTable: table, cobblestoneCollected: stone.collected, stonePickaxesCrafted: pickaxe.crafted };
  }

  private async placeCraftingTable(context: ActionContext) {
    const bot = this.bot;
    const current = bot.entity.position.floored();
    const candidates = [
      current.offset(2, -1, 0), current.offset(-2, -1, 0), current.offset(0, -1, 2), current.offset(0, -1, -2),
      current.offset(1, -1, 0), current.offset(-1, -1, 0), current.offset(0, -1, 1), current.offset(0, -1, -1)
    ];
    for (const candidate of candidates) {
      const floor = bot.blockAt(candidate);
      const target = candidate.offset(0, 1, 0);
      const feet = bot.entity.position;
      // The hitbox can extend into a neighboring cell even with the bot's feet outside it.
      const overlaps = Math.abs(feet.x - target.x - 0.5) < 0.82 && Math.abs(feet.z - target.z - 0.5) < 0.82;
      if (!floor || floor.boundingBox !== 'block' || floor.entity || !natural.test(floor.name) || overlaps ||
        !air.has(bot.blockAt(target)?.name ?? '') || !this.session.inRange(target) ||
        !canEdit(this.session.config, worldDimension(bot), target) || !this.visibleFace(floor)) continue;
      if (Object.values(bot.entities).some(entity => entity.position.floored().equals(target))) continue;
      return (await this.place('crafting_table', candidate, 'top', context)).position;
    }
    throw new Fault('NOT_FOUND', { requirement: 'authorized_table_site' });
  }

  async collectWallDrop(type: number, source: Vec3, existing: Set<string>, before: number, context: ActionContext) {
    const bot = this.bot;
    const collected = () => countItem(bot, type) > before;
    const approachLip = async (cell: Vec3) => {
      const ceiling = this.block(cell.offset(0, 1, 0));
      if (ceiling.boundingBox !== 'block') return;
      const standing = bot.entity.position.floored();
      const center = cell.offset(0.5, 0, 0.5);
      try {
        for (let i = 0; i < 12 && !collected(); i++) {
          checkAbort(context.signal);
          const delta = center.minus(bot.entity.position);
          if (delta.norm() <= 0.81 || delta.norm() > 1.85 || !bot.entity.position.floored().equals(standing) ||
            !groundIsSafe(bot, standing) || !air.has(this.block(cell).name) ||
            this.block(ceiling.position).stateId !== ceiling.stateId) break;
          await bot.look(Math.atan2(-delta.x, -delta.z), 0, true);
          checkAbort(context.signal);
          bot.setControlState('forward', true);
          await sleep(50, undefined, { signal: context.signal });
        }
      } finally {
        bot.setControlState('forward', false);
      }
    };
    // Do not ask the pathfinder to stand inside a one-block recess.
    await approachLip(source);
    await this.pickUp(type, source, existing, collected, context, true);
    if (collected()) return;
    await this.atomic(context, () => syncWindow(bot, bot.inventory));
    if (collected()) return;
    // A drop can slide sideways into an adjacent mined cell. Follow only this new matching drop.
    const drop = Object.values(bot.entities).find(e => !existing.has(String(e.id)) && e.name === 'item' &&
      e.position.distanceTo(source.offset(0.5, 0.5, 0.5)) < 2.5 && this.session.inRange(e.position) &&
      e.getDroppedItem()?.type === type);
    if (!drop) return;
    const cell = drop.position.floored();
    if (cell.y !== source.y || !air.has(this.block(cell).name)) return;
    const edges = [faces.east, faces.west, faces.north, faces.south].map(side => cell.plus(side))
      .filter(p => this.session.inRange(p) && groundIsSafe(bot, p) && p.distanceTo(bot.entity.position) <= 4)
      .sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position));
    const edge = edges[0];
    if (!edge) return;
    await this.move(edge, 0, context);
    await approachLip(cell);
    await sleep(500, undefined, { signal: context.signal });
    if (!collected()) await this.atomic(context, () => syncWindow(bot, bot.inventory));
  }

  private async pickUp(type: number, source: Vec3, existing: Set<string>, collected: () => boolean,
    context: ActionContext, wall = false) {
    const bot = this.bot;
    const deadline = Date.now() + 2200;
    while (Date.now() < deadline && !collected()) {
      checkAbort(context.signal);
      const drop = Object.values(bot.entities).find(entity => !existing.has(String(entity.id)) &&
        entity.name === 'item' && entity.position.distanceTo(source.offset(0.5, 0.5, 0.5)) <= 4 &&
        this.session.inRange(entity.position) && entity.getDroppedItem()?.type === type);
      if (drop && bot.entity.position.distanceTo(drop.position) >= 1.35 &&
        (!wall || bot.blockAt(drop.position.floored().offset(0, 1, 0), false)?.boundingBox !== 'block') &&
        bot.blockAt(drop.position.floored().offset(0, -1, 0), false)?.boundingBox === 'block') {
        const target = drop.position.floored();
        const moveDeadline = new AbortController();
        const cancel = setTimeout(() => moveDeadline.abort(), 3500);
        try {
          await this.goto(new pathGoals.GoalNear(target.x, target.y, target.z, 0), target, context, moveDeadline.signal);
        } catch (error) {
          checkAbort(context.signal);
          if (!(error instanceof Fault) || error.code !== 'NO_PATH') throw error;
          break;
        } finally {
          clearTimeout(cancel);
        }
      }
      await sleep(100, undefined, { signal: context.signal });
    }
  }

  private block(position: Position): Block {
    this.session.guard(position);
    const block = this.bot.blockAt(vector(position));
    if (!block) throw new Fault('NOT_FOUND');
    return block;
  }

  private requireEdit(position: Position): void {
    this.session.guard(position);
    if (!canEdit(this.session.config, worldDimension(this.bot), position)) throw new Fault('NOT_AUTHORIZED');
  }

  private editableBlock(position: Position, expected?: string) {
    this.requireEdit(position);
    const block = this.block(position);
    if (!block.diggable || (expected && block.name !== expected)) throw new Fault('NOT_FOUND');
    if (!natural.test(block.name) || block.entity) throw new Fault('NOT_AUTHORIZED');
    return block;
  }

  private async approach(block: Block, context: ActionContext) {
    if (this.visibleFace(block)) return;
    const bot = this.bot;
    const goal = new pathGoals.GoalLookAtBlock(block.position, bot.world, { reach: 4.25 });
    try {
      await this.goto(goal, block.position, context);
    } catch (error) {
      // A partial route can end within actual reach even if the goal's grid estimate failed.
      if (!(error instanceof Fault) || error.code !== 'NO_PATH' || !this.visibleFace(block)) throw error;
    }
    if (!this.visibleFace(block)) throw new Fault('NO_PATH', { phase: 'approach', position: point(block.position) });
  }

  private visibleFace(block: Block): Vec3 | undefined {
    const bot = this.bot;
    const player = bot.entity as Bot['entity'] & { eyeHeight: number };
    const eye = player.position.offset(0, Number.isFinite(player.eyeHeight) ? player.eyeHeight : 1.62, 0);
    const center = block.position.offset(0.5, 0.5, 0.5);
    for (const side of rayFaces) {
      const ray = center.plus(side.scaled(0.49)).minus(eye);
      const reach = ray.norm();
      if (reach === 0 || reach > 4.4) continue;
      // The synchronous world returns a block with a face, despite the older iterator declaration.
      const hit = bot.world.raycast(eye, ray.scaled(1 / reach), reach + 0.02) as
        { position: Vec3; face: number } | null;
      if (hit?.position.equals(block.position) && hit.face >= 0) return rayFaces[hit.face];
    }
    return undefined;
  }

  private async goto(goal: InstanceType<typeof pathGoals.Goal>, target: Position, context: ActionContext, limit?: AbortSignal) {
    checkAbort(context.signal);
    this.session.guard(target);
    const bot = this.bot;
    const stop = () => bot.pathfinder.setGoal(null);
    limit?.addEventListener('abort', stop, { once: true });
    try {
      await bot.pathfinder.goto(goal);
      checkAbort(context.signal);
      this.session.guard(target);
    } catch {
      checkAbort(context.signal);
      if (!this.session.connected) throw new Fault('DISCONNECTED');
      throw new Fault('NO_PATH', { phase: 'pathfinder', target, from: point(bot.entity.position) });
    } finally {
      limit?.removeEventListener('abort', stop);
      if (this.session.connected) stop();
    }
  }

  private async atomic<T>(context: ActionContext, run: () => Promise<T>): Promise<T> {
    checkAbort(context.signal);
    this.session.guard();
    const abort = () => this.session.end('interrupted_transaction');
    context.signal.addEventListener('abort', abort, { once: true });
    try {
      const pending = run();
      // Some Mineflayer window promises remain pending after the socket is closed.
      return await new Promise<T>((resolve, reject) => {
        const terminate = () => reject(context.signal.reason);
        context.signal.addEventListener('abort', terminate, { once: true });
        void pending.then(resolve, reject).finally(() => context.signal.removeEventListener('abort', terminate));
        if (context.signal.aborted) terminate();
      });
    } finally {
      context.signal.removeEventListener('abort', abort);
    }
  }
}
