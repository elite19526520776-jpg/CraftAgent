import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { WorldMemory } from '../../src/memory.js';

function fixture() {
  const dataDir = mkdtempSync(join(tmpdir(), 'craftagent-memory-'));
  const config = loadConfig({ CRAFTAGENT_DATA_DIR: dataDir });
  const file = join(dataDir, 'worlds', config.worldKey + '.json');
  return { config, file, dataDir };
}
const base = { name: '基地', kind: 'base' as const, dimension: 'overworld', position: { x: 1, y: 64, z: -1 } };

describe('saved material goals', () => {
  it('reloads plans by dimension, replaces targets and supports clearing', () => {
    const { config } = fixture();
    const memory = new WorldMemory(config);
    memory.setPlan('overworld', [{ item: 'oak_log', count: 5 }]);
    memory.setPlan('the_nether', [{ item: 'cobblestone', count: 10 }]);
    memory.setPlan('overworld', [{ item: 'oak_log', count: 7 }]);
    const reopened = new WorldMemory(config);
    expect(reopened.plan('overworld')).toEqual([{ item: 'oak_log', count: 7 }]);
    reopened.setPlan('overworld', []);
    expect(new WorldMemory(config).plan('overworld')).toEqual([]);
    expect(reopened.plan('the_nether')).toEqual([{ item: 'cobblestone', count: 10 }]);
  });
});

describe('named locations', () => {
  it('loads legacy files, persists labels and isolates worlds and dimensions', () => {
    const { config, file, dataDir } = fixture();
    mkdirSync(join(dataDir, 'worlds'));
    const safe = { ...base.position, dimension: base.dimension };
    writeFileSync(file, JSON.stringify({ version: 1, safe }));
    const memory = new WorldMemory(config);
    memory.save(base, false);
    memory.save({ ...base, dimension: 'the_nether' }, false);
    const reopened = new WorldMemory(config);
    expect(reopened.safe).toEqual(safe);
    expect(reopened.list('overworld')).toEqual([base]);
    expect(new WorldMemory(loadConfig({ CRAFTAGENT_DATA_DIR: dataDir, CRAFTAGENT_WORLD: 'different' }))
      .list('overworld')).toEqual([]);
    expect(() => reopened.save(base, false)).toThrowError(expect.objectContaining({ code: 'WAYPOINT_EXISTS' }));
    reopened.save({ ...base, kind: 'mine' }, true);
    expect(reopened.forget('overworld', base.name).kind).toBe('mine');
    expect(new WorldMemory(config).list('overworld')).toEqual([]);
    expect(new WorldMemory(config).list('the_nether')).toHaveLength(1);
  });

  it('enforces capacity without blocking replacements', () => {
    const memory = new WorldMemory(fixture().config);
    for (let i = 0; i < 32; i++) memory.save({ ...base, name: 'site_' + i }, false);
    expect(() => memory.save(base, false)).toThrowError(expect.objectContaining({ code: 'BUSY' }));
    memory.save({ ...base, name: 'site_0' }, true);
    expect(memory.list('overworld')).toHaveLength(32);
  });

  it('preserves unreadable data even during background writes', () => {
    const { config, file, dataDir } = fixture();
    mkdirSync(join(dataDir, 'worlds'));
    writeFileSync(file, '{invalid');
    const memory = new WorldMemory(config);
    memory.rememberSafe(base.position, 'overworld');
    expect(() => memory.save(base, false)).toThrowError(expect.objectContaining({ code: 'MEMORY_UNAVAILABLE' }));
    expect(readFileSync(file, 'utf8')).toBe('{invalid');
  });

  it('rolls back a failed waypoint write', () => {
    const { config, dataDir } = fixture();
    const memory = new WorldMemory(config);
    writeFileSync(join(dataDir, 'worlds'), 'occupied');
    expect(() => memory.save(base, false)).toThrowError(expect.objectContaining({ code: 'MEMORY_UNAVAILABLE' }));
    expect(memory.list('overworld')).toEqual([]);
  });
});
