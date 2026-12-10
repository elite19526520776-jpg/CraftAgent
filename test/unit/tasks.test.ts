import { describe, expect, it, vi } from 'vitest';
import { TaskEngine } from '../../src/task-engine.js';
import { Fault } from '../../src/fault.js';

const pause = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

describe('serialized game actions', () => {
  it('runs one action at a time and removes a cancelled queued job', async () => {
    const tasks = new TaskEngine(2);
    let finish!: () => void;
    const one = tasks.start('one', 5000, () => new Promise<void>(resolve => { finish = resolve; }));
    const never = vi.fn();
    const two = tasks.start('two', 5000, never);
    expect(tasks.get(one.id).state).toBe('running');
    expect(two.state).toBe('queued');
    tasks.cancel(two.id);
    finish();
    await pause();
    expect(tasks.get(one.id).state).toBe('succeeded');
    expect(tasks.get(two.id).state).toBe('cancelled');
    expect(never).not.toHaveBeenCalled();
  });

  it('times out, stops the active operation and holds the slot until it settles', async () => {
    const tasks = new TaskEngine(2);
    let finish!: () => void;
    const stop = vi.fn();
    const one = tasks.start('one', 15, ({ onStop }) => {
      onStop(stop);
      return new Promise<void>(resolve => { finish = resolve; });
    });
    const two = tasks.start('two', 5000, async () => 'done');
    await pause(40);
    expect(tasks.get(one.id)).toMatchObject({ state: 'timed_out', error: { code: 'TIMEOUT' } });
    expect(stop).toHaveBeenCalledOnce();
    expect(tasks.get(two.id).state).toBe('queued');
    finish();
    await pause();
    expect(tasks.get(two.id)).toMatchObject({ state: 'succeeded', result: 'done' });
  });

  it('stops running and pending work immediately and blocks new jobs until reset', async () => {
    const tasks = new TaskEngine(2);
    const stop = vi.fn();
    const one = tasks.start('one', 5000, ({ signal, onStop }) => {
      onStop(stop);
      return new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    });
    const two = tasks.start('two', 5000, async () => true);
    tasks.halt();
    expect(stop).toHaveBeenCalledOnce();
    expect(tasks.get(one.id).state).toBe('cancelled');
    expect(tasks.get(two.id).state).toBe('cancelled');
    expect(() => tasks.start('three', 5000, async () => true)).toThrow(Fault);
    await pause();
    tasks.reset();
    const after = tasks.start('after', 5000, async () => 42);
    await pause();
    expect(tasks.get(after.id).result).toBe(42);
  });
});
