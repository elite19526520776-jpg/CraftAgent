import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { positionSchema, type Config, type Position } from './config.js';
import type { Task } from './task-engine.js';

const saved = z.strictObject({
  version: z.literal(1),
  safe: positionSchema.extend({ dimension: z.string().max(32) }).optional(),
  lastTask: z.strictObject({
    id: z.string().uuid(), action: z.string().max(40), state: z.string().max(20),
    updatedAt: z.string().max(40), step: z.string().max(40).optional(),
    collected: z.number().int().min(0).max(1024).optional()
  }).optional()
});

export class WorldMemory {
  private readonly directory: string;
  private readonly file: string;
  private data: z.infer<typeof saved> = { version: 1 };
  available = true;

  constructor(config: Config) {
    this.directory = join(config.dataDir, 'worlds');
    this.file = join(this.directory, config.worldKey + '.json');
    try {
      this.data = saved.parse(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.available = false;
    }
  }

  get safe() { return this.data.safe; }
  get lastTask() { return this.data.lastTask; }

  rememberSafe(position: Position, dimension: string): void {
    this.data.safe = { ...position, dimension };
    this.persist();
  }

  rememberTask(task: Task): void {
    if (task.action.startsWith('auto_') || task.state === 'queued') return;
    const { id, action, state, updatedAt, progress } = task;
    const step = typeof progress?.step === 'string' ? progress.step : undefined;
    const collected = typeof progress?.collected === 'number' ? progress.collected : undefined;
    this.data.lastTask = { id, action, state, updatedAt, step, collected };
    this.persist();
  }

  private persist(): void {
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
