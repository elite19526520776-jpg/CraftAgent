import type { Bot } from 'mineflayer';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Block, GameActions } from './actions.js';
import { canEdit, positionSchema, type Pen, type Plot, type Position } from './config.js';
import { checkAbort, Fault } from './fault.js';
import { countItem } from './observations.js';
import { point, vector, worldDimension, type GameSession } from './session.js';
import type { ActionContext } from './task-engine.js';

export const produce = {
  wheat: { item: 'wheat', seed: 'wheat_seeds', age: 7 },
  carrots: { item: 'carrot', seed: 'carrot', age: 7 },
  potatoes: { item: 'potato', seed: 'potato', age: 7 },
  beetroots: { item: 'beetroot', seed: 'beetroot_seeds', age: 3 }
} as const;

export function mature(block: Block, crop: Plot['crop']) {
  return block.name === crop && Number(block.getProperties().age) === produce[crop].age;
}

function inspectCell(session: GameSession, p: Position, plot: Plot) {
  const bot = session.current();
  const pos = vector(p);
  const below = pos.offset(0, -1, 0);
  for (const target of [pos, below]) {
    session.guard(target);
    if (!positionSchema.safeParse(target).success || !canEdit(session.config, worldDimension(bot), target)) {
      throw new Fault('NOT_AUTHORIZED', { position: point(target) });
    }
  }
  const soil = bot.blockAt(below);
  const plant = bot.blockAt(pos);
  if (!soil || !plant) throw new Fault('NOT_FOUND', { requirement: 'loaded_plot' });
  if (soil.name === 'farmland') {
    if (plant.name === plot.crop) return mature(plant, plot.crop) ? 'ripe' : 'growing';
    if (plant.name === 'air') return 'empty';
  } else if (plot.till && ['dirt', 'grass_block'].includes(soil.name) && plant.name === 'air') {
    return 'untilled';
  }
  throw new Fault('SITE_BLOCKED', { position: point(p), soil: soil.name, block: plant.name });
}

function cells(plot: Plot) {
  return Array.from({ length: plot.width * plot.length }, (_, index) => {
    const row = Math.floor(index / plot.width);
    const x = row % 2 ? plot.width - 1 - index % plot.width : index % plot.width;
    return vector(plot.origin).offset(x, 0, row);
  }).filter(p => !plot.water || !p.offset(0, -1, 0).equals(vector(plot.water)));
}

export function reserveFor(session: GameSession, item: string) {
  const plot = session.config.farm;
  return plot && worldDimension(session.current()) === plot.dimension && produce[plot.crop].seed === item ? plot.reserve : 0;
}

export function waterSite(session: GameSession, plot: Plot) {
  const bot = session.current();
  if (!plot.water) return;
  const p = vector(plot.water);
  const dimension = worldDimension(bot);
  session.guard(p);
  if (dimension !== 'overworld' || !canEdit(session.config, dimension, p)) throw new Fault('NOT_AUTHORIZED');
  const plants = cells(plot);
  if (!plants.length || p.y !== plot.origin.y - 1 || plants.some(q => {
    const distance = Math.max(Math.abs(q.x - p.x), Math.abs(q.z - p.z));
    return !distance || distance > 4;
  })) throw new Fault('INVALID_ARGUMENT', { requirement: 'water_within_four_of_crops' });
  const target = bot.blockAt(p);
  session.guard(p.offset(0, 1, 0));
  if (target?.name === 'water' && Number(target.getProperties().level) === 0) return 'source';
  if (target?.name !== 'air' || bot.blockAt(p.offset(0, 1, 0))?.name !== 'air') {
    throw new Fault('SITE_BLOCKED', { requirement: 'empty_water_cell' });
  }
  for (const edge of [p.offset(0, -1, 0), p.offset(1, 0, 0), p.offset(-1, 0, 0), p.offset(0, 0, 1), p.offset(0, 0, -1)]) {
    session.guard(edge);
    const b = bot.blockAt(edge);
    if (!b || !['dirt', 'stone', 'grass_block', 'cobblestone', 'bricks', 'stone_bricks'].includes(b.name) || b.entity) {
      throw new Fault('SITE_BLOCKED', { requirement: 'sealed_water_cell', position: point(edge) });
    }
  }
  return 'empty';
}

export function inspectFarm(session: GameSession, plot: Plot) {
  const report = { ripe: 0, growing: 0, empty: 0, untilled: 0 };
  const bot = session.current();
  let dry = 0;
  for (const p of cells(plot)) {
    report[inspectCell(session, p, plot)]++;
    const soil = bot.blockAt(p.offset(0, -1, 0));
    if (soil?.name === 'farmland' && Number(soil.getProperties().moisture) === 0) dry++;
  }
  const water = waterSite(session, plot);
  const needsBucket = water === 'empty' && !bot.inventory.items().some(i => i.name === 'water_bucket');
  const seed = produce[plot.crop].seed;
  const stock = countItem(bot, bot.registry.itemsByName[seed]!.id);
  const hoe = bot.inventory.items().find(item => item.name.endsWith('_hoe'))?.name;
  const reserve = Math.max(plot.reserve, reserveFor(session, seed));
  return { crop: plot.crop, ...report, dry, water: water ?? null, needsBucket, seed, reserve, stock, hoe: hoe ?? null,
    missing: Math.max(0, report.empty + report.untilled + reserve - stock) };
}

export async function tendFarm(session: GameSession, game: GameActions, plot: Plot, context: ActionContext) {
  checkAbort(context.signal);
  const plan = inspectFarm(session, plot);
  if (plan.untilled && !plan.hoe) throw new Fault('NOT_FOUND', { requirement: 'hoe' });
  if (plan.missing) throw new Fault('NOT_FOUND', { requirement: plan.seed, missing: plan.missing });
  if (plan.needsBucket) throw new Fault('NOT_FOUND', { requirement: 'water_bucket' });
  if (plan.water === 'empty') await game.irrigate(plot, context);
  const stats = { irrigated: plan.water === 'empty', tilled: 0, planted: 0, harvested: 0, replanted: 0, skipped: 0 };
  const bot = session.current();
  const item = produce[plot.crop].item;
  const count = () => countItem(bot, bot.registry.itemsByName[item]!.id);
  const before = count();
  for (const p of cells(plot)) {
    checkAbort(context.signal);
    const state = inspectCell(session, p, plot);
    const progress = () => context.update({ step: 'farm', ...stats, position: point(p) });
    progress();
    if (state === 'growing') { stats.skipped++; continue; }
    if (state === 'ripe') {
      await game.harvest(p, plot.crop, context);
      stats.harvested++;
      progress();
    } else if (state === 'untilled') {
      if (!plan.hoe) throw new Fault('NOT_FOUND', { requirement: 'hoe' });
      await game.till(p, plan.hoe, context);
      stats.tilled++;
      progress();
    }
    await game.plant(p, plot.crop, context, plan.reserve);
    if (state === 'ripe') stats.replanted++;
    else stats.planted++;
    progress();
  }
  const final = inspectFarm(session, plot);
  if (final.empty || final.untilled || final.stock < plan.reserve || (plot.water && final.water !== 'source')) {
    throw new Fault('ACTION_FAILED', { ...stats, requirement: 'planted_plot' });
  }
  return { ...stats, crop: plot.crop, item, inventoryChange: count() - before, seedsRemaining: final.stock };
}

const feeds = { cow: 'wheat', sheep: 'wheat', pig: 'carrot', chicken: 'wheat_seeds' } as const;
type Animal = Bot['entity'];

export function livestock(session: GameSession, pen: Pen) {
  const bot = session.current();
  if (pen.dimension !== worldDimension(bot)) throw new Fault('NOT_AUTHORIZED');
  session.guard(pen.center);
  const center = vector(pen.center);
  for (const dx of [-pen.radius, pen.radius]) for (const dz of [-pen.radius, pen.radius]) {
    const corner = center.offset(dx, 0, dz);
    session.guard(corner);
    if (!bot.blockAt(corner, false)) throw new Fault('NOT_FOUND', { requirement: 'loaded_pen' });
  }
  const key = bot.registry.entitiesByName[pen.species]?.metadataKeys?.indexOf('baby');
  if (key === undefined || key < 0) throw new Fault('ACTION_FAILED', { requirement: 'animal_age' });
  const animals = Object.values(bot.entities).filter(e => e.isValid && e.name === pen.species &&
    session.inRange(e.position) && center.distanceTo(e.position) <= pen.radius);
  const baby = (e: Animal) => Boolean(e.metadata[key]);
  const adults = animals.filter(e => !baby(e));
  const young = animals.filter(baby);
  const feed = feeds[pen.species];
  const stock = countItem(bot, bot.registry.itemsByName[feed]!.id);
  return { adults, young, summary: { name: pen.name, species: pen.species, adults: adults.length,
    young: young.length, limit: pen.limit, feed, stock, available: Math.max(0, stock - reserveFor(session, feed)), auto: pen.auto } };
}

export async function breed(session: GameSession, game: GameActions, pen: Pen, context: ActionContext,
  onFeeding?: () => void) {
  checkAbort(context.signal);
  const bot = session.current();
  const { adults, summary } = livestock(session, pen);
  const { feed, available: stock, limit } = summary;
  if (summary.adults + summary.young >= limit) throw new Fault('PEN_FULL', { limit });
  if (stock < 2 || adults.length < 2) throw new Fault('NOT_FOUND', { ...summary, requirement: stock < 2 ? feed : 'adult_pair' });
  const dist = (e: Animal) => bot.entity.position.distanceTo(e.position);
  const pair = adults.sort((a, b) => dist(a) - dist(b)).slice(0, 2);
  const prior = new Set(Object.keys(bot.entities));
  let fed = 0;
  for (const animal of pair) {
    checkAbort(context.signal);
    context.update({ step: 'feed', fed, species: pen.species });
    if (dist(animal) > 2.8) await game.move(animal.position.floored(), 2, context);
    await game.equip(feed, 'hand', context);
    const now = livestock(session, pen);
    if (!now.adults.includes(animal) || now.summary.available < 2 - fed || now.adults.length + now.young.length >= limit) {
      throw new Fault('ACTION_FAILED', { requirement: 'eligible_pair', fed });
    }
    onFeeding?.();
    await game.feed(animal, feed, context);
    fed++;
  }
  context.update({ step: 'confirm_birth', fed, species: pen.species });
  for (let i = 0; i < 60; i++) {
    await sleep(200, undefined, { signal: context.signal });
    const after = livestock(session, pen);
    const newborn = after.young.find(e => !prior.has(String(e.id)) &&
      pair.every(parent => parent.isValid && parent.position.distanceTo(e.position) <= 4));
    if (newborn) return { ...after.summary, fed, newbornObserved: true, position: point(newborn.position) };
  }
  throw new Fault('ACTION_FAILED', { requirement: 'newborn_not_observed', fed });
}
