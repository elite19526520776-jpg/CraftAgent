import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { positionSchema, type Config, type Position } from './config.js';
import type { Task } from './task-engine.js';
import { Fault } from './fault.js';
import { supplyPlan, type SupplyPlan } from './supplies.js';

export const waypointName = z.string().regex(/^[\p{L}\p{N}_-]{1,32}$/u);
export const waypointKind = z.enum(['base', 'mine', 'resource', 'other']);
const waypoint = z.strictObject({
  name: waypointName, kind: waypointKind, dimension: z.string().min(1).max(32), position: positionSchema
});
export type Waypoint = z.infer<typeof waypoint>;
const limit = 32;

const saved = z.strictObject({
  version: z.literal(1),
  plans: z.partialRecord(z.enum(['overworld', 'the_nether', 'the_end']), supplyPlan).optional(),
  waypoints: z.array(waypoint).max(limit).optional(),
  safe: positionSchema.extend({ dimension: z.string().max(32) }).optional(),
  lastTask: z.strictObject({
    id: z.string().uuid(), action: z.string().max(40), state: z.string().max(20),
    updatedAt: z.string().max(40), step: z.string().max(40).optional(),
    collected: z.number().int().min(0).max(1024).optional(),
    placed: z.number().int().min(0).max(55).optional()
  }).optional()
});

export class WorldMemory {
  private readonly directory: string;
  private readonly file: string;
  private data: z.infer<typeof saved> = { version: 1 };
  private readFailed = false;
  available = true;

  constructor(config: Config) {
    this.directory = join(config.dataDir, 'worlds');
    this.file = join(this.directory, config.worldKey + '.json');
    try {
      this.data = saved.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.readFailed = true;
        this.available = false;
      }
    }
  }

  get safe() { return this.data.safe; }
  get lastTask() { return this.data.lastTask; }

  plan(dimension: string): SupplyPlan {
    if (this.readFailed) throw new Fault('MEMORY_UNAVAILABLE');
    const key = z.enum(['overworld', 'the_nether', 'the_end']).parse(dimension);
    return this.data.plans?.[key] ?? [];
  }

  setPlan(dimension: string, goals: SupplyPlan) {
    this.plan(dimension);
    const prior = this.data.plans;
    this.data.plans = { ...prior, [dimension]: supplyPlan.parse(goals) };
    this.persist();
    if (!this.available) {
      this.data.plans = prior;
      throw new Fault('MEMORY_UNAVAILABLE');
    }
  }

  list(dimension: string) {
    if (this.readFailed) throw new Fault('MEMORY_UNAVAILABLE');
    return (this.data.waypoints ?? []).filter(p => p.dimension === dimension);
  }

  find(dimension: string, name: string) {
    const entry = this.list(dimension).find(p => p.name === name);
    if (!entry) throw new Fault('NOT_FOUND');
    return entry;
  }

  save(entry: Waypoint, replace: boolean) {
    const valid = waypoint.parse(entry);
    const prior = this.list(valid.dimension).find(p => p.name === valid.name);
    if (prior && !replace) throw new Fault('WAYPOINT_EXISTS');
    const next = (this.data.waypoints ?? []).filter(p => p !== prior);
    if (next.length >= limit) throw new Fault('BUSY', { limit, requirement: 'waypoint_capacity' });
    this.storeWaypoints([...next, valid]);
    return valid;
  }

  forget(dimension: string, name: string) {
    const entry = this.find(dimension, name);
    this.storeWaypoints(this.data.waypoints!.filter(p => p !== entry));
    return entry;
  }

  private storeWaypoints(entries: Waypoint[]) {
    const before = this.data.waypoints;
    this.data.waypoints = entries;
    this.persist();
    if (!this.available) {
      this.data.waypoints = before;
      throw new Fault('MEMORY_UNAVAILABLE');
    }
  }

  rememberSafe(position: Position, dimension: string): void {
    this.data.safe = { ...position, dimension };
    this.persist();
  }

  rememberTask(task: Task): void {
    if (task.action.startsWith('auto_') || task.state === 'queued') return;
    const { id, action, state, updatedAt, progress } = task;
    const step = typeof progress?.step === 'string' ? progress.step : undefined;
    const collected = typeof progress?.collected === 'number' ? progress.collected : undefined;
    const placed = typeof progress?.placed === 'number' ? progress.placed : undefined;
    this.data.lastTask = { id, action, state, updatedAt, step, collected, placed };
    this.persist();
  }

  private persist(): void {
    if (this.readFailed) return;
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      const temporary = join(this.directory, randomUUID() + '.tmp');
      writeFileSync(temporary, JSON.stringify(this.data) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.file);
      this.available = true;
    } catch {
      this.available = false;
    }
  }
}
