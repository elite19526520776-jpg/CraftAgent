#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { loadConfig } from './config.js';
import { errorResult, Fault } from './fault.js';

// Only the MCP transport can write protocol messages. Third-party diagnostic output can contain game or account data.
console.log = console.info = console.warn = console.error = console.debug = () => {};

async function main(): Promise<void> {
  const envFile = process.env.CRAFTAGENT_ENV_FILE ?? '.env';
  if (process.env.CRAFTAGENT_ENV_FILE || existsSync(envFile)) process.loadEnvFile(envFile);
  delete process.env.DEBUG;
  delete process.env.NODE_DEBUG;
  const { Controller } = await import('./controller.js');
  const config = loadConfig();
  const controller = new Controller(config);
  if (process.argv[2] === 'auth') {
    if (!process.stderr.isTTY || config.auth !== 'microsoft') throw new Fault('INVALID_ARGUMENT');
    try {
      const result = await controller.session.start(AbortSignal.timeout(300_000), response => {
        const uri = new URL(response.verification_uri);
        if (uri.protocol !== 'https:' || !/^(?:www\.)?microsoft\.com$/.test(uri.hostname) ||
          !/^[A-Z0-9-]{4,16}$/i.test(response.user_code)) throw new Fault('AUTH_REQUIRED');
        process.stderr.write(`Open ${uri.origin}${uri.pathname} and enter ${response.user_code}.\n`);
      });
      process.stderr.write(`Microsoft login verified by Minecraft ${result.version}.\n`);
    } finally {
      controller.disconnect();
    }
    return;
  }

  const { startDashboard } = await import('./dashboard.js');
  const dashboard = config.dashboardPort ? await startDashboard(controller, config.dashboardPort) : undefined;
  const { StdioServerTransport, serveStdio } = await import('@modelcontextprotocol/server/stdio');
  const { createMcp } = await import('./mcp.js');
  const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 64 * 1024 });
  const handle = serveStdio(() => createMcp(controller), { transport });
  const close = () => {
    controller.emergencyStop();
    dashboard?.close();
    dashboard?.closeAllConnections();
    void handle.close();
  };
  process.stdin.once('end', close);
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

main().catch(error => {
  const result = errorResult(error);
  process.stderr.write(`CraftAgent ${result.code}: ${result.message}\n`);
  process.exitCode = 1;
});
