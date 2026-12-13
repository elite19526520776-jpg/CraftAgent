import { randomUUID } from 'node:crypto';
import { checkAbort, errorResult, Fault, type ErrorCode } from './fault.js';

export type TaskState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';
export interface Task {
  id: string;
  action: string;
  state: TaskState;
  updatedAt: string;
  timeoutMs: number;
  progress?: Record<string, unknown>;
  result?: unknown;
  error?: ReturnType<typeof errorResult>;
}

export interface ActionContext {
  signal: AbortSignal;
  update(progress: Record<string, unknown>): void;
  onStop(stop: () => void): void;
}
export type Runner = (context: ActionContext) => Promise<unknown>;

interface Job {
  task: Task;
  run: Runner;
  controller: AbortController;
  timer: NodeJS.Timeout;
}

export class TaskEngine {
  private readonly history = new Map<string, Task>();
  private readonly queue: Job[] = [];
  private active?: Job;
  halted = false;
  revision = 0;

  constructor(private readonly maxPending = 3, private readonly changed?: (task: Task) => void) {}

  get busy() { return Boolean(this.active || this.queue.length); }
  get pending() { return this.queue.length; }
  get activeId() { return this.active?.task.id; }

  start(action: string, timeoutMs: number, run: Runner): Task {
    if (this.halted) throw new Fault('HALTED');
    if (this.active && this.queue.length >= this.maxPending) throw new Fault('BUSY');
    const task: Task = { id: randomUUID(), action, state: 'queued', timeoutMs, updatedAt: new Date().toISOString() };
    const job: Job = {
      task, run, controller: new AbortController(),
      timer: setTimeout(() => this.stop(task.id, 'TIMEOUT'), timeoutMs)
    };
    this.history.set(task.id, task);
    if (this.history.size > 128) {
      const oldest = [...this.history.values()].find(t => t.state !== 'running' && t.state !== 'queued');
      if (oldest) this.history.delete(oldest.id);
    }
    this.queue.push(job);
    this.touch(task);
    this.drain();
    return this.get(task.id);
  }

  recent() {
    return [...this.history.values()].slice(-8).reverse().map(({ action, state, updatedAt, progress, error }) => ({
      action, state, updatedAt, error: error?.code,
      step: progress?.step, placed: progress?.placed, collected: progress?.collected,
      requested: progress?.requested, needed: progress?.needed
    }));
  }

  get(id: string): Task {
    const task = this.history.get(id);
    if (!task) throw new Fault('NOT_FOUND');
    return structuredClone(task);
  }

  cancel(id: string): Task {
    this.get(id);
    this.stop(id, 'CANCELLED');
    return this.get(id);
  }

  abortAll(code: ErrorCode): void {
    for (const job of [...this.queue]) this.stop(job.task.id, code);
    if (this.active) this.stop(this.active.task.id, code);
  }

  halt(): void {
    this.halted = true;
    this.abortAll('CANCELLED');
  }

  reset(): void {
    if (this.busy) throw new Fault('BUSY');
    this.halted = false;
  }

  private touch(task: Task): void {
    task.updatedAt = new Date().toISOString();
    this.revision += 1;
    this.changed?.(task);
  }

  private stop(id: string, code: ErrorCode): void {
    const index = this.queue.findIndex(job => job.task.id === id);
    const job = index >= 0 ? this.queue.splice(index, 1)[0] : this.active;
    if (!job || job.task.id !== id || job.controller.signal.aborted) return;
    if (job.task.state !== 'running' && job.task.state !== 'queued') return;
    clearTimeout(job.timer);
    const reason = new Fault(code);
    job.task.state = code === 'TIMEOUT' ? 'timed_out' : code === 'CANCELLED' ? 'cancelled' : 'failed';
    job.task.error = errorResult(reason);
    job.controller.abort(reason);
    this.touch(job.task);
  }

  private drain(): void {
    if (this.active || this.halted) return;
    const job = this.queue.shift();
    if (!job) return;
    this.active = job;
    job.task.state = 'running';
    this.touch(job.task);
    void this.execute(job);
  }

  private async execute(job: Job): Promise<void> {
    const { task, controller: { signal } } = job;
    try {
      task.result = await job.run({
        signal,
        update: progress => {
          checkAbort(signal);
          task.progress = progress;
          this.touch(task);
        },
        onStop: stop => {
          checkAbort(signal);
          signal.addEventListener('abort', () => {
            try { stop(); } catch { /* A closing connection may already have released its controls. */ }
          }, { once: true });
        }
      });
      checkAbort(signal);
      task.state = 'succeeded';
    } catch (error) {
      if (!signal.aborted) {
        task.error = errorResult(error, 'ACTION_FAILED');
        task.state = 'failed';
      }
      delete task.result;
    } finally {
      clearTimeout(job.timer);
      this.active = undefined;
      this.touch(task);
      this.drain();
    }
  }
}
