import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { canEdit, canUseContainer, loadConfig } from '../../src/config.js';
import { Controller } from '../../src/controller.js';
import { errorResult } from '../../src/fault.js';
import { createMcp } from '../../src/mcp.js';

describe('operator setup and data boundaries', () => {
  it('rejects non-loopback offline mode, ungranted offline mode and missing authorized host', () => {
    expect(() => loadConfig({ CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_HOST: '192.0.2.1',
      CRAFTAGENT_LOCAL_TEST: '1' })).toThrow();
    expect(() => loadConfig({ CRAFTAGENT_AUTH: 'offline' })).toThrow();
    expect(() => loadConfig({ CRAFTAGENT_ALLOW_CONNECT: '1', CRAFTAGENT_USERNAME: 'local' })).toThrow();
    expect(loadConfig({}).allowed).toBe(false);
    expect(loadConfig({ CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_LOCAL_TEST: '1' }).auth).toBe('offline');
  });

  it('requires explicit bounded animal grants and a valid optional plot', () => {
    const origin = { x: 0, y: 64, z: 1 };
    const pen = { name: '牛棚', dimension: 'overworld', species: 'cow', radius: 4, center: origin };
    expect(loadConfig({}).pens).toEqual([]);
    expect(loadConfig({ CRAFTAGENT_PENS: JSON.stringify([pen]) }).pens[0]).toMatchObject({ auto: false, limit: 6 });
    expect(() => loadConfig({ CRAFTAGENT_PENS: JSON.stringify([pen, pen]) })).toThrow();
    expect(() => loadConfig({ CRAFTAGENT_AUTO_PLOT: JSON.stringify({ origin, crop: 'wheat', width: 6 }) })).toThrow();
  });

  it('matches exact container coordinates and confines edits to the given dimension and cuboid', () => {
    const pos = { x: 0, y: 64, z: 0 };
    const config = loadConfig({
      CRAFTAGENT_CONTAINERS: JSON.stringify([{ dimension: 'overworld', ...pos }]),
      CRAFTAGENT_EDIT_AREAS: JSON.stringify([{ dimension: 'overworld', min: pos, max: { ...pos, x: 3 } }])
    });
    expect(canUseContainer(config, 'overworld', pos)).toBe(true);
    expect(canUseContainer(config, 'overworld', { ...pos, x: 1 })).toBe(false);
    expect(canEdit(config, 'the_nether', pos)).toBe(false);
    expect(canEdit(config, 'overworld', { ...pos, x: 3 })).toBe(true);
    expect(canEdit(config, 'overworld', { ...pos, x: 4 })).toBe(false);
    expect(() => loadConfig({ CRAFTAGENT_PORT: 'account-secret-marker' })).toThrowError(
      expect.not.stringContaining('account-secret-marker')
    );
    expect(JSON.stringify(errorResult(new Error('account-secret-marker')))).not.toContain('account-secret-marker');
  });

  it('advertises 47 tools, rejects invalid actions, and returns structured disconnected and authorization errors', async () => {
    const config = loadConfig({
      CRAFTAGENT_USERNAME: 'secret-account-marker',
      CRAFTAGENT_DATA_DIR: mkdtempSync(join(tmpdir(), 'craftagent-mcp-'))
    });
    const controller = new Controller(config);
    const server = createMcp(controller);
    const client = new Client({ name: 'test', version: '0.5.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    try {
      expect((await client.listTools()).tools).toHaveLength(47);
      const origin = { x: 1, y: 65, z: 0 };
      const goal = { item: 'oak_log', count: 40 };
      for (const [name, args] of [
        ['set_supply_plan', { goals: [goal, goal] }],
        ['set_supply_plan', { goals: [goal, { item: 'sand', count: 64 }, { item: 'dirt', count: 64 }] }],
        ['set_supply_plan', { goals: [{ item: 'chest', count: 1 }] }],
        ['farm_plot', { origin, crop: 'wheat', reserve: -1 }],
        ['mine_cave', { block: 'coal_ore', count: 9 }],
        ['survey_cave', { block: 'diamond_block' }],
        ['sort_inventory', { routes: [{ category: 'all', position: origin }] }],
        ['inspect_blueprint', { center: origin, material: 'oak_planks', rows: ['22222'] }]
      ] as const) expect(await call(name, args)).toMatchObject({ isError: true });
      expect(await call('farm_plot', { origin, crop: 'wheat', width: 6 })).toMatchObject({ isError: true });
      expect(await call('breed_animals', { pen: 'dairy', radius: 20 })).toMatchObject({ isError: true });
      expect(await call('inspect_pen', { pen: 'dairy' })).toMatchObject({
        structuredContent: { error: { code: 'NOT_AUTHORIZED' } }
      });
      expect(await call('move_to', { position: { x: 1.2, y: 65, z: 0 } })).toMatchObject({ isError: true });
      expect(await call('collect_resource', { block: 'oak_log', count: 65 })).toMatchObject({ isError: true });
      expect(await call('start_task', { task: 'sequence', steps: [{ action: 'command', text: '/op' }] }))
        .toMatchObject({ isError: true });
      expect(await call('connect', { host: '192.0.2.1' })).toMatchObject({ isError: true });
      for (const name of ['../base', '/command', 'x'.repeat(33)]) {
        expect(await call('save_waypoint', { name })).toMatchObject({ isError: true });
      }
      expect(await call('start_task', { task: 'build_cabin', center: { x: 0, y: 64, z: 0 }, material: 'lava' }))
        .toMatchObject({ isError: true });
      expect(await call('save_waypoint', { name: '矿洞' })).toMatchObject({
        isError: true, structuredContent: { error: { code: 'NOT_CONNECTED' } }
      });
      expect(await call('connect')).toMatchObject({
        isError: true, structuredContent: { error: { code: 'NOT_AUTHORIZED' } }
      });
      expect(await call('get_inventory')).toMatchObject({
        isError: true, structuredContent: { error: { code: 'NOT_CONNECTED' } }
      });
      const status = await call('get_status');
      expect(status).toMatchObject({ structuredContent: { ok: true, data: { connection: 'disconnected' } } });
      expect(JSON.stringify(status)).not.toContain('secret-account-marker');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
