import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import AdmZip from 'adm-zip';

const base = resolve('.craftagent');
await mkdir(base, { recursive: true });
const fixture = await mkdtemp(join(base, 'codex-'));
const skills = join(fixture, '.agents', 'skills');
await mkdir(skills, { recursive: true });
new AdmZip(resolve('release/craftagent-skill-v0.6.0.zip')).extractAllTo(skills, false);
const envFile = join(fixture, 'craftagent.env');
await writeFile(envFile, 'CRAFTAGENT_ALLOW_CONNECT=0\n');
const quote = JSON.stringify;
const options = [
  'app-server', '--listen', 'stdio://',
  '-c', `mcp_servers={craftagent={command=${quote(process.execPath)},args=[${quote(resolve('dist/main.js'))}],cwd=${quote(fixture)},env={CRAFTAGENT_ENV_FILE=${quote(envFile)}}}}`,
  '-c', `projects.${quote(fixture)}.trust_level="trusted"`
];
const child = spawn(process.env.CRAFTAGENT_TEST_CODEX ?? 'codex', options, {
  cwd: fixture, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
});
const lines = createInterface({ input: child.stdout });
const pending = new Map();
let id = 0;
let spawnError;
const exited = new Promise(resolve => child.once('close', resolve));
child.once('error', error => {
  spawnError = error;
  for (const request of pending.values()) request.reject(error);
});
child.stdin.on('error', () => {});
child.stderr.resume();
lines.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  const request = pending.get(message.id);
  if (!request) return;
  if (message.error) request.reject(new Error(JSON.stringify(message.error)));
  else request.resolve(message.result);
});
function request(method, params) {
  if (spawnError) throw spawnError;
  const requestId = ++id;
  let timeout;
  return new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error(`Codex ${method} did not answer in 20s.`)), 20_000);
    pending.set(requestId, { resolve, reject });
    child.stdin.write(JSON.stringify({ id: requestId, method, params }) + '\n');
  }).finally(() => {
    clearTimeout(timeout);
    pending.delete(requestId);
  });
}
try {
  await request('initialize', { clientInfo: { name: 'craftagent_test', version: '0.6.0' } });
  child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
  const skillList = await request('skills/list', { cwds: [fixture], forceReload: true });
  const skill = skillList.data.flatMap(entry => entry.skills).find(entry => entry.name === 'craftagent');
  assert.ok(skill?.enabled, 'Codex recognizes the installed CraftAgent Skill ZIP.');
  const response = await request('mcpServerStatus/list', { serverName: 'craftagent', detail: 'toolsAndAuthOnly' });
  const server = response.data.find(entry => entry.name === 'craftagent');
  assert.ok(server, 'Codex recognizes the stdio server.');
  assert.equal(Object.keys(server.tools).length, 47);
  for (const name of ['get_status', 'start_task', 'emergency_stop', 'inspect_cabin', 'save_waypoint',
    'go_to_waypoint', 'list_waypoints', 'delete_waypoint', 'collect_food', 'seek_shelter',
    'equip_armor', 'cross_cabin', 'survey_cave', 'mine_cave', 'inspect_blueprint', 'build_blueprint',
    'set_supply_plan', 'get_supply_plan', 'run_supply_plan', 'sort_inventory', 'inspect_pen', 'breed_animals', 'inspect_farm', 'farm_plot']) assert.ok(server.tools[name]);
  console.log('PASS Codex app-server discovered the installed Skill and all 47 CraftAgent MCP tools.');
} finally {
  child.stdin.end();
  lines.close();
  const kill = setTimeout(() => child.kill(), 2000);
  await exited;
  clearTimeout(kill);
}
