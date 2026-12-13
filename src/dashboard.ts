import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import type { Controller } from './controller.js';
import { gameTime, health, inventory, location } from './observations.js';
import { armor } from './survival.js';

export function snapshot(controller: Controller) {
  const { connection, halted, version, pending, danger, lastEnd } = controller.status();
  const bot = controller.session.connected ? controller.session.current() : null;
  const game = bot && {
    location: location(bot), health: health(bot), time: gameTime(bot), armor: armor(bot), items: inventory(bot)
  };
  return { connection, halted, version, pending, danger, lastEnd, game, tasks: controller.tasks.recent() };
}

export async function startDashboard(controller: Controller, port: number) {
  const assets = new Map<string, { mime: string; body: Buffer }>();
  for (const [file, mime] of [['index.html', 'text/html'], ['style.css', 'text/css'], ['app.js', 'text/javascript']] as const) {
    assets.set(file === 'index.html' ? '/' : '/' + file, {
      mime, body: readFileSync(new URL('../dashboard/' + file, import.meta.url))
    });
  }
  const server = createServer((req, res) => {
    const address = server.address();
    const host = address && typeof address !== 'string' ? '127.0.0.1:' + address.port : '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host) ||
      !['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    if (req.url === '/state') {
      try {
        const body = JSON.stringify(snapshot(controller));
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(body);
      } catch {
        res.writeHead(503).end();
      }
      return;
    }
    const asset = assets.get(req.url ?? '');
    if (!asset) res.writeHead(404).end();
    else res.writeHead(200, { 'Content-Type': asset.mime + '; charset=utf-8' }).end(asset.body);
  });
  server.maxConnections = 16;
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}
