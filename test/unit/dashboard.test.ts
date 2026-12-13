import { request } from 'node:http';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { Controller } from '../../src/controller.js';
import { startDashboard } from '../../src/dashboard.js';

describe('loopback dashboard', () => {
  it('defaults off with all new automation disabled and validates port limits', () => {
    expect(loadConfig({})).toMatchObject({ dashboardPort: 0, autoFood: false, autoShelter: false, autoArmor: false });
    expect(() => loadConfig({ CRAFTAGENT_DASHBOARD_PORT: '65536' })).toThrow();
  });

  it('serves a read-only view without credentials, raw task results or cross-origin requests', async () => {
    const controller = new Controller(loadConfig({ CRAFTAGENT_USERNAME: 'private-account' }));
    controller.tasks.start('auto_test', 1000, async () => ({ token: 'private-result' }));
    const server = await startDashboard(controller, 0);
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No port');
      expect(address.address).toBe('127.0.0.1');
      const url = 'http://127.0.0.1:' + address.port;
      const root = await fetch(url);
      expect(root.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(await root.text()).toContain('CraftAgent');
      const state = await (await fetch(url + '/state')).text();
      expect(state).not.toContain('private-');
      expect(JSON.parse(state)).toMatchObject({ game: null, connection: 'disconnected',
        tasks: [{ action: 'auto_test', state: 'succeeded' }] });
      expect((await fetch(url + '/state', { method: 'POST' })).status).toBe(405);
      expect((await fetch(url + '/.env')).status).toBe(404);
      expect((await fetch(url + '/state', { headers: { Origin: 'https://example.org' } })).status).toBe(403);
      const status = await new Promise(resolve => {
        request(url + '/state', { headers: { Host: 'example.org' } }, response => {
          response.resume();
          resolve(response.statusCode);
        }).end();
      });
      expect(status).toBe(403);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
