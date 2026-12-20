import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import mineflayer from 'mineflayer';

const releases = {
  '1.21.4': '4707d00eb834b446575d89a61a11b5d548d8c001',
  '1.21.11': '64bb6d763bed0a9f1d632ec347938594144943ed'
};
const version = process.env.CRAFTAGENT_TEST_VERSION ?? '1.21.4';
const checksum = releases[version];
if (!checksum) throw new Error('Set CRAFTAGENT_TEST_VERSION to 1.21.4 or 1.21.11.');
const eulaFile = process.env.CRAFTAGENT_TEST_EULA_FILE;
const accepted = process.env.CRAFTAGENT_TEST_ACCEPT_EULA === '1' ||
  (eulaFile && /^eula=true\s*$/m.test(await readFile(eulaFile, 'utf8')));
if (!accepted) throw new Error('Read https://aka.ms/MinecraftEULA and set CRAFTAGENT_TEST_ACCEPT_EULA=1 if you accept it.');
const base = resolve('.craftagent');
const cache = join(base, 'server-jars');
await mkdir(cache, { recursive: true });
const externalJar = process.env.CRAFTAGENT_TEST_JAR;
const jar = externalJar ? resolve(externalJar) : join(cache, version + '.jar');
let bytes;
try {
  bytes = await readFile(jar);
} catch (error) {
  if (externalJar || error.code !== 'ENOENT') throw error;
  const response = await fetch(`https://piston-data.mojang.com/v1/objects/${checksum}/server.jar`, {
    signal: AbortSignal.timeout(180_000)
  });
  if (!response.ok) throw new Error(`Mojang server download returned ${response.status}`);
  bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(createHash('sha1').update(bytes).digest('hex'), checksum);
  await writeFile(jar, bytes);
}
assert.equal(createHash('sha1').update(bytes).digest('hex'), checksum, 'Official server JAR checksum');
const work = await mkdtemp(join(base, 'integration-'));
await writeFile(join(work, 'eula.txt'), 'eula=true\n');
await copyFile(jar, join(work, 'server.jar'));

async function allocatePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((done, fail) => listener.close(error => error ? fail(error) : done()));
  return port;
}
const port = await allocatePort();
await writeFile(join(work, 'server.properties'), [
  'server-ip=127.0.0.1', 'server-port=' + port, 'online-mode=false', 'enforce-secure-profile=false',
  'enable-rcon=false', 'enable-query=false', 'gamemode=survival', 'difficulty=peaceful',
  'level-type=minecraft\\:flat', 'level-seed=1729', 'generate-structures=false', 'spawn-protection=0',
  'generator-settings={"layers":[{"block":"minecraft:bedrock","height":1},{"block":"minecraft:dirt","height":2},{"block":"minecraft:grass_block","height":1}],"biome":"minecraft:plains","structure_overrides":[]}',
  'view-distance=5', 'simulation-distance=5', 'max-players=3', 'enable-status=true',
  ''
].join('\n'));

const java = spawn(process.env.CRAFTAGENT_TEST_JAVA || 'java', ['-Xms256M', '-Xmx1024M', '-jar', 'server.jar', 'nogui'], {
  cwd: work, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
});
let log = '';
let spawnError;
java.on('error', error => { spawnError = error; });
java.stdin.on('error', () => {});
for (const stream of [java.stdout, java.stderr]) stream.on('data', chunk => { log += chunk.toString(); });
const closed = new Promise(resolve => java.once('close', resolve));
let client;
let guide;
async function serverLog(pattern, from = 0, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    const match = log.slice(from).match(pattern);
    if (match) return match[0];
    if (java.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(`Server log did not match ${pattern}\n${log.slice(-6000)}`);
}

function command(text, pattern, timeout) {
  const start = log.length;
  java.stdin.write(text + '\n');
  return serverLog(pattern, start, timeout);
}
const xyz = (x, y, z) => ({ x, y, z });
const botName = 'CraftAgentTest';
const valid = /^(?:succeeded|failed|cancelled|timed_out)$/;
async function call(name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  const body = response.structuredContent ?? JSON.parse(response.content[0].text);
  assert.ok(!response.isError && body.ok, `${name} ${JSON.stringify(response)}`);
  return body.data;
}
async function waitAutomatic(kind) {
  const deadline = Date.now() + 65_000;
  while (Date.now() < deadline) {
    const taskId = (await call('get_status')).automatic[kind];
    if (taskId) {
      const { task } = await call('get_task_status', { taskId });
      if (valid.test(task.state)) {
        assert.equal(task.state, 'succeeded', JSON.stringify(task));
        console.log(kind, task.result);
        return task.result;
      }
    }
    await sleep(350);
  }
  throw new Error('No automatic ' + kind + ' result. ' + JSON.stringify(await call('get_health')));
}
async function complete(name, args) {
  const { task: submitted } = await call(name, args);
  const deadline = Date.now() + submitted.timeoutMs + 5000;
  let task = submitted;
  let lastStep;
  while (!valid.test(task.state) && Date.now() < deadline) {
    await sleep(350);
    ({ task } = await call('get_task_status', { taskId: task.id }));
    if (task.progress?.step && task.progress.step !== lastStep) {
      lastStep = task.progress.step;
      console.log(`  ${lastStep}`);
    }
  }
  assert.equal(task.state, 'succeeded', JSON.stringify(task));
  console.log(`${name} ${JSON.stringify(task.result)}`);
  return task.result;
}

try {
  await serverLog(/Done \([^)]+\)!/, 0, 240_000);
  await command('setworldspawn 0 -60 0', /Set the (?:world )?spawn point/i);
  const respawnRadius = version === '1.21.4' ? 'spawnRadius' : 'minecraft:respawn_radius';
  const growth = version === '1.21.4' ? 'randomTickSpeed' : 'minecraft:random_tick_speed';
  await command('gamerule ' + growth + ' 0', /game\s*rule.*(?:now set|updated)/i);
  await command('gamerule ' + respawnRadius + ' 0', /game\s*rule.*(?:now set|updated)/i);
  const spawning = version === '1.21.4' ? 'doMobSpawning' : 'minecraft:spawn_mobs';
  await command('gamerule ' + spawning + ' false', /game\s*rule.*(?:now set|updated)/i);
  await command('forceload add -16 -16 31 15', /force loading|force loaded|marked.*chunks/i);
  await sleep(1200);
  await command('fill -6 -61 -6 25 -61 7 minecraft:grass_block', /(?:Successfully filled|No blocks were filled)/);
  await command('place feature minecraft:oak 9 -60 0', /Placed .*minecraft:oak/);
  await command('place feature minecraft:oak 6 -60 8', /Placed .*minecraft:oak/);
  await command('place feature minecraft:oak 11 -60 9', /Placed .*minecraft:oak/);
  // Vanilla features can generate an opaque skirt around all three lower logs.
  await command('fill 3 -60 -3 14 -58 12 minecraft:air replace minecraft:oak_leaves', /Successfully filled|No blocks were filled/);
  await command('fill 17 -60 -2 17 -58 2 minecraft:stone', /Successfully filled/);
  await command('setblock 0 -60 4 minecraft:barrel', /Changed the block/);
  const dashboardPort = await allocatePort();
  const state = async () => (await fetch('http://127.0.0.1:' + dashboardPort + '/state')).json();
  client = new Client({ name: 'craftagent-game-test', version: '0.6.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('dist/main.js')], cwd: work,
    env: {
      CRAFTAGENT_ALLOW_CONNECT: '1', CRAFTAGENT_HOST: '127.0.0.1', CRAFTAGENT_PORT: String(port),
      CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_LOCAL_TEST: '1', CRAFTAGENT_USERNAME: botName,
      CRAFTAGENT_VERSION: version, CRAFTAGENT_DATA_DIR: join(work, 'app-data'),
      CRAFTAGENT_RADIUS: '64', CRAFTAGENT_AUTO_SHELTER: '1', CRAFTAGENT_AUTO_ARMOR: '1',
      CRAFTAGENT_DASHBOARD_PORT: String(dashboardPort), CRAFTAGENT_AUTO_FOOD: '1', CRAFTAGENT_AUTO_EAT: '1',
      CRAFTAGENT_EDIT_AREAS: JSON.stringify([{ dimension: 'overworld', min: xyz(-25, -64, -24), max: xyz(28, -45, 24) }]),
      CRAFTAGENT_PENS: JSON.stringify([{ dimension: 'overworld', name: 'dairy', center: xyz(0, -60, -8),
        species: 'cow', radius: 4, limit: 3 }]),
      CRAFTAGENT_CONTAINERS: JSON.stringify([xyz(0, -60, 4), xyz(-2, -60, 4)].map(p => ({ dimension: 'overworld', ...p })))
    }
  }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 47);
  await complete('connect');
  assert.deepEqual((await call('get_inventory')).items, []);
  const snapshot = await call('get_surroundings');
  assert.equal(snapshot.position.dimension, 'overworld');
  assert.equal(snapshot.vitals.health, 20);
  await sleep(500);
  const home = await call('save_waypoint', { name: '基地', kind: 'base' });
  assert.deepEqual(home.waypoint.position, xyz(0, -60, 0));
  const plot = { origin: xyz(1, -60, -2), width: 3, length: 1, crop: 'wheat', till: true,
    water: xyz(2, -61, -4), reserve: 2 };
  await command('setblock 2 -61 -4 minecraft:air', /Changed the block/);
  await command(`give ${botName} minecraft:water_bucket`, /Gave/);
  await command('fill 1 -61 -2 2 -61 -2 minecraft:farmland[moisture=7]', /Successfully filled/);
  await command('setblock 1 -60 -2 minecraft:wheat[age=7]', /Changed the block/);
  await command('setblock 2 -60 -2 minecraft:wheat[age=1]', /Changed the block/);
  await command(`give ${botName} minecraft:wooden_hoe`, /Gave/);
  await command(`give ${botName} minecraft:wheat_seeds 5`, /Gave/);
  await sleep(350);
  const field = await call('inspect_farm', plot);
  assert.deepEqual([field.ripe, field.growing, field.untilled], [1, 1, 1]);
  assert.equal(field.water, 'empty');
  const farm = await complete('farm_plot', plot);
  assert.ok(farm.irrigated && farm.seedsRemaining >= 2);
  await command('execute if block 2 -61 -4 minecraft:water[level=0]', /Test passed/);
  assert.deepEqual([farm.harvested, farm.replanted, farm.tilled, farm.planted, farm.skipped], [1, 1, 1, 1, 1]);
  await command('execute if block 1 -60 -2 minecraft:wheat[age=0]', /Test passed/);
  await command('execute if block 2 -60 -2 minecraft:wheat[age=1]', /Test passed/);
  await command('execute if block 3 -60 -2 minecraft:wheat[age=0]', /Test passed/);
  assert.equal((await complete('farm_plot', plot)).skipped, 3);

  // Extend a single beetroot cell across the central water pit. No crop goes into the water.
  await command('setblock -3 -61 -2 minecraft:air', /Changed the block/);
  await command('setblock -5 -61 -2 minecraft:farmland[moisture=7]', /Changed the block/);
  await command('setblock -5 -60 -2 minecraft:beetroots[age=3]', /Changed the block/);
  await command(`give ${botName} minecraft:water_bucket`, /Gave/);
  await command(`give ${botName} minecraft:beetroot_seeds 9`, /Gave/);
  await sleep(350);
  const beet = await complete('farm_plot', { origin: xyz(-5, -60, -2), width: 5, crop: 'beetroots',
    water: xyz(-3, -61, -2), reserve: 3, till: true });
  assert.ok(beet.irrigated && beet.tilled === 3 && beet.replanted === 1 && beet.planted === 3 && beet.seedsRemaining >= 3);
  await command('execute if block -3 -61 -2 minecraft:water[level=0]', /Test passed/);
  for (const x of [-5, -4, -2, -1]) await command(`execute if block ${x} -60 -2 minecraft:beetroots[age=0]`, /Test passed/);
  await command('fill -2 -60 -10 2 -59 -6 minecraft:stone_bricks', /Successfully filled/);
  await command('fill -1 -60 -9 1 -59 -7 minecraft:air', /Successfully filled/);
  await command('fill 0 -60 -6 0 -59 -6 minecraft:air', /Successfully filled/);
  await sleep(300);
  await complete('move_to', { position: xyz(0, -60, -7), radius: 0 });
  await command('fill 0 -60 -6 0 -59 -6 minecraft:stone_bricks', /Successfully filled/);
  await command('summon minecraft:cow -0.5 -60 -8.5 {PersistenceRequired:1b}', /Summoned/);
  await command('summon minecraft:cow 1.5 -60 -8.5 {PersistenceRequired:1b}', /Summoned/);
  await command(`give ${botName} minecraft:wheat 2`, /Gave/);
  await sleep(400);
  const pen = { pen: 'dairy' };
  assert.equal((await call('inspect_pen', pen)).adults, 2);
  const calf = await complete('breed_animals', pen);
  assert.ok(calf.newbornObserved && calf.fed === 2 && calf.young === 1);
  await command('execute if entity @e[type=minecraft:cow]', /Test passed[,.] count: 3/i);
  await command('fill 0 -60 -6 0 -59 -6 minecraft:air', /Successfully filled/);
  await command(`clear ${botName}`, /Removed/);
  await sleep(400);
  await complete('go_to_waypoint', { name: '基地' });
  await command('fill 0 -60 -6 0 -59 -6 minecraft:stone_bricks', /Successfully filled/);
  assert.deepEqual((await call('get_inventory')).items, []);
  await command('fill -5 -61 2 -3 -61 2 minecraft:farmland[moisture=7]', /Successfully filled/);
  await command('setblock -3 -60 2 minecraft:carrots[age=0]', /Changed the block/);
  await command('setblock -5 -60 2 minecraft:carrots[age=7]', /Changed the block/);
  await sleep(400);
  const food = await complete('collect_food', { count: 1 });
  assert.ok(food.items.some(item => item.item === 'carrot' && item.count > 0));
  await command('execute if block -3 -60 2 minecraft:carrots', /Test passed/);
  assert.equal(food.replanted, 1);
  await command('execute if block -5 -60 2 minecraft:carrots[age=0]', /Test passed/);
  await command(`clear ${botName} minecraft:carrot`, /Removed/);
  // A single plant can leave no edible surplus after the seed potato is put back.
  await command('fill -4 -61 2 -4 -61 4 minecraft:farmland[moisture=7]', /Successfully filled/);
  await command('fill -4 -60 2 -4 -60 4 minecraft:potatoes[age=7]', /Successfully filled/);
  await command('difficulty normal', /difficulty/i);
  await command(`effect give ${botName} minecraft:hunger 45 99 true`, /Applied effect/);
  const hungerDeadline = Date.now() + 40_000;
  while ((await call('get_health')).food > 15) {
    assert.ok(Date.now() < hungerDeadline, 'Server did not apply hunger.');
    await sleep(80);
  }
  await command(`effect clear ${botName} minecraft:hunger`, /Removed effect/);
  const gathered = await waitAutomatic('food');
  assert.ok(gathered.items.some(item => item.item === 'potato'));
  assert.ok(gathered.replanted > 0 && gathered.replanted === gathered.harvested);
  const ate = await waitAutomatic('eat');
  assert.ok(ate.ate && ate.item === 'potato' && ate.food > ate.previousFood);
  await command('difficulty peaceful', /difficulty/i);
  await command(`clear ${botName}`, /Removed|No items were found/);
  await sleep(400);
  assert.deepEqual((await call('get_inventory')).items, []);
  await complete('go_to_waypoint', { name: '基地' });
  const logs = await call('get_nearby_blocks', { name: 'oak_log', radius: 24 });
  assert.ok(logs.blocks.length >= 3, JSON.stringify(logs));
  const result = await complete('start_task', { task: 'starter_tools', radius: 32 });
  assert.ok(result.oakLogsCollected >= 3);
  assert.equal(result.oakPlanksCrafted, 12);
  assert.ok(result.cobblestoneCollected >= 3);
  assert.equal(result.stonePickaxesCrafted, 1);
  const { items } = await call('get_inventory');
  assert.ok(items.some(item => item.item === 'stone_pickaxe' && item.count === 1));
  const authoritative = await command(`data get entity ${botName} Inventory`, /has the following entity data: [^\r\n]+/);
  assert.match(authoritative, /minecraft:stone_pickaxe/);
  assert.match(authoritative, /minecraft:wooden_pickaxe/);
  await command(`execute if block ${result.craftingTable.x} ${result.craftingTable.y} ${result.craftingTable.z} minecraft:crafting_table`, /Test passed/);
  await command('setblock 14 -60 -5 minecraft:stone', /Changed the block/);
  const dug = await complete('dig_block', { position: xyz(14, -60, -5), expectedBlock: 'stone' });
  assert.equal(dug.tool, 'stone_pickaxe');
  await complete('go_to_waypoint', { name: '基地' });
  await complete('move_to', { position: xyz(0, -60, 2), radius: 0 });
  await complete('deposit_items', { position: xyz(0, -60, 4), item: 'oak_planks', count: 1 });
  const contents = await complete('interact_block', { position: xyz(0, -60, 4) });
  assert.deepEqual(contents.items, [{ item: 'oak_planks', count: 1 }]);
  await complete('withdraw_items', { position: xyz(0, -60, 4), item: 'oak_planks', count: 1 });
  await command(`give ${botName} minecraft:iron_helmet`, /Gave/);
  await waitAutomatic('armor');
  assert.equal((await call('get_inventory')).armor.head, 'iron_helmet');
  assert.equal((await state()).game.armor.head, 'iron_helmet');
  await command(`execute if items entity ${botName} armor.head minecraft:iron_helmet`, /Test passed/);
  // A rock-covered passage, one exposed coal block and an approved single chest.
  await command('fill -9 -60 6 -4 -57 10 minecraft:stone', /Successfully filled/);
  await command('fill -8 -60 7 -4 -58 9 minecraft:air', /Successfully filled/);
  await command('fill -9 -60 7 -9 -60 9 minecraft:coal_ore', /Successfully filled/);
  await command('setblock -2 -60 4 minecraft:chest', /Changed the block/);
  await sleep(350);
  await complete('move_to', { position: xyz(-4, -60, 8), radius: 0 });
  const scan = await call('survey_cave', { block: 'coal_ore' });
  assert.ok(scan.covered > 0 && scan.candidates.some(p => p.x === -9 && p.z === 8));
  const ore = await complete('mine_cave', { block: 'coal_ore', count: 3, returnToStart: true });
  assert.ok(ore.mined === 3 && ore.collected === 3 && ore.returned === true);
  await command('execute if block -9 -60 8 minecraft:air', /Test passed/);
  // Retrace the narrow passage before handing the outdoor leg to waypoint routing.
  await complete('move_to', { position: ore.start, radius: 0 });
  await complete('go_to_waypoint', { name: '基地' });
  await command('setblock 2 -60 2 minecraft:birch_log', /Changed the block/);
  await sleep(300);
  const goals = [{ item: 'birch_log', count: 1 }];
  assert.equal((await call('set_supply_plan', { goals })).goals[0].missing, 1);
  assert.ok((await complete('run_supply_plan', { radius: 6 })).satisfied);
  assert.ok((await call('get_supply_plan')).satisfied);
  await command(`give ${botName} minecraft:birch_log 2`, /Gave/);
  await sleep(350);
  const sorted = await complete('sort_inventory', { routes: [
    { category: 'minerals', position: xyz(-2, -60, 4) },
    { category: 'wood', position: xyz(0, -60, 4), keep: 1 }
  ] });
  assert.ok(sorted.moved.some(m => m.item === 'coal' && m.count === 3));
  assert.ok(sorted.moved.some(m => m.item === 'birch_log' && m.count === 2));
  assert.equal((await call('get_supply_plan')).goals[0].have, 1);
  await command('execute if items block -2 -60 4 container.* minecraft:coal', /Test passed/);
  await command('execute if items block 0 -60 4 container.* minecraft:birch_log', /Test passed/);
  await call('set_supply_plan', { goals: [] });
  const site = { center: xyz(-8, -60, -4), levelTerrain: true };
  await command('fill -7 -62 -2 -6 -61 -2 minecraft:air', /Successfully filled/);
  await command('setblock -6 -61 -3 minecraft:air', /Changed the block/);
  await command('setblock -10 -60 -6 minecraft:grass_block', /Changed the block/);
  await sleep(300);
  const preview = await call('inspect_cabin', site);
  assert.equal(preview.needed, 60);
  assert.equal(preview.cuts.length, 1);
  assert.ok(preview.missing > 0);
  // Supply only the additional building materials after the empty-inventory progression check.
  await command(`give ${botName} minecraft:oak_planks ${preview.missing}`, /Gave/);
  await sleep(500);
  const built = await complete('start_task', { task: 'build_cabin', ...site });
  assert.equal(built.placed, 55);
  assert.equal(built.filled, 5);
  assert.equal(built.trimmed, 1);
  await command('execute if block -7 -62 -2 minecraft:oak_planks', /Test passed/);
  await command('execute if block -6 -61 -2 minecraft:oak_planks', /Test passed/);
  assert.equal(built.total, 55);
  assert.equal('available' in built, false);
  assert.equal((await call('inspect_cabin', site)).needed, 0);
  assert.equal((await complete('start_task', { task: 'build_cabin', ...site })).placed, 0);
  // Compare all 75 cells (including air) to an independently constructed reference on the server.
  await command('fill 23 -60 -8 27 -58 -4 minecraft:oak_planks', /Successfully filled/);
  await command('fill 24 -60 -7 26 -59 -5 minecraft:air', /Successfully filled/);
  await command('fill 25 -60 -4 25 -59 -4 minecraft:air', /Successfully filled/);
  await command('execute if blocks -10 -60 -6 -6 -58 -2 23 -60 -8 all', /Test passed/);
  const furnished = { ...site, furnish: true };
  assert.deepEqual((await call('inspect_cabin', furnished)).missingFixtures, ['oak_door', 'torch']);
  await command(`give ${botName} minecraft:oak_door`, /Gave/);
  await command(`give ${botName} minecraft:torch`, /Gave/);
  await sleep(300);
  const upgraded = await complete('start_task', { task: 'build_cabin', ...furnished });
  assert.ok(upgraded.door && upgraded.torch && upgraded.placed === 0);
  await command('execute if block -9 -60 -5 minecraft:torch', /Test passed/);
  await command('execute if block -8 -59 -2 minecraft:oak_door[half=upper,open=false]', /Test passed/);
  await complete('cross_cabin', { center: site.center, direction: 'exit' });
  assert.deepEqual((await call('list_waypoints')).waypoints, [home.waypoint]);
  const returned = await complete('go_to_waypoint', { name: '基地' });
  assert.equal(Math.floor(returned.x), 0);
  assert.equal(Math.floor(returned.z), 0);
  await command('fill 3 -60 -7 7 -58 -3 minecraft:stone', /Successfully filled/);
  await command('fill 4 -60 -6 6 -59 -4 minecraft:air', /Successfully filled/);
  await command('fill 5 -60 -3 5 -59 -3 minecraft:air', /Successfully filled/);
  await sleep(400);
  await command('time set midnight', /Set the time/);
  const shelter = await waitAutomatic('shelter');
  assert.ok(shelter.covered && shelter.moved && shelter.lit && shelter.hasDoor);
  assert.deepEqual(shelter.position, site.center);
  await command('execute if block -8 -60 -2 minecraft:oak_door[half=lower,open=false]', /Test passed/);
  await command('time set day', /Set the time/);
  await complete('cross_cabin', { center: site.center, direction: 'exit' });
  await complete('go_to_waypoint', { name: '基地' });
  await call('delete_waypoint', { name: '基地' });
  assert.deepEqual((await call('list_waypoints')).waypoints, []);
  guide = mineflayer.createBot({
    host: '127.0.0.1', port, version, auth: 'offline', username: 'FixtureGuide',
    hideErrors: true, logErrors: false, respawn: false, viewDistance: 'tiny'
  });
  guide.on('error', () => {});
  await once(guide, 'spawn', { signal: AbortSignal.timeout(15_000) });
  await command('tp FixtureGuide 10.5 -60 3.5', /Teleported FixtureGuide/);
  const followed = await complete('follow_player', { player: 'FixtureGuide', distance: 3, seconds: 7 });
  assert.ok(followed.distance <= 4);
  const { task: follow } = await call('follow_player', { player: 'FixtureGuide', seconds: 30 });
  const { task: cancelled } = await call('cancel_task', { taskId: follow.id });
  assert.equal(cancelled.state, 'cancelled');
  const stop = await call('emergency_stop');
  assert.equal(stop.halted, true);
  assert.equal((await state()).game, null);
  assert.equal(stop.connection, 'disconnected');
  await serverLog(new RegExp(`${botName} left the game`));
  // Independent opt-in session. The operator supplies crops and animals but no inventory or action calls.
  await client.close();
  await command('setworldspawn -15 -60 7', /Set the (?:world )?spawn point/i);
  await command('fill -17 -60 5 -13 -59 9 minecraft:stone_bricks', /Successfully filled/);
  await command('fill -16 -60 6 -14 -59 8 minecraft:air', /Successfully filled/);
  await command('fill -16 -61 6 -14 -61 6 minecraft:farmland[moisture=7]', /Successfully filled/);
  await command('fill -16 -60 6 -14 -60 6 minecraft:carrots[age=7]', /Successfully filled/);
  await command('summon minecraft:pig -15.5 -60 8.5 {PersistenceRequired:1b}', /Summoned/);
  await command('summon minecraft:pig -13.5 -60 8.5 {PersistenceRequired:1b}', /Summoned/);
  client = new Client({ name: 'craftagent-chores-test', version: '0.6.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('dist/main.js')], cwd: work,
    env: {
      CRAFTAGENT_ALLOW_CONNECT: '1', CRAFTAGENT_HOST: '127.0.0.1', CRAFTAGENT_PORT: String(port),
      CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_LOCAL_TEST: '1', CRAFTAGENT_USERNAME: 'FixtureFarmer',
      CRAFTAGENT_VERSION: version, CRAFTAGENT_DATA_DIR: join(work, 'farm-data'),
      CRAFTAGENT_EDIT_AREAS: JSON.stringify([{ dimension: 'overworld', min: xyz(-16, -61, 6), max: xyz(-14, -60, 6) }]),
      CRAFTAGENT_AUTO_PLOT: JSON.stringify({ dimension: 'overworld', origin: xyz(-16, -60, 6), crop: 'carrots', width: 3 }),
      CRAFTAGENT_PENS: JSON.stringify([{ dimension: 'overworld', name: 'pigs', center: xyz(-15, -60, 7),
        species: 'pig', radius: 4, limit: 3, auto: true }])
    }
  }));
  await complete('connect');
  const tended = await waitAutomatic('farm');
  assert.ok(tended.replanted === 3 && tended.inventoryChange >= 2);
  const piglet = await waitAutomatic('breed_pigs');
  assert.ok(piglet.fed === 2 && piglet.newbornObserved && piglet.young === 1);
  await command('execute if entity @e[type=minecraft:pig]', /Test passed[,.] count: 3/i);
  for (const x of [-16, -15, -14]) await command(`execute if block ${x} -60 6 minecraft:carrots[age=0]`, /Test passed/);
  await call('disconnect');
  await client.close();

  // A third operator profile with a plank pen and an empty approved extension to its south.
  await command('setworldspawn 10 -60 -10', /Set the (?:world )?spawn point/i);
  await command('fill 8 -60 -16 12 -59 -12 minecraft:oak_planks', /Successfully filled/);
  await command('fill 9 -60 -15 11 -59 -13 minecraft:air', /Successfully filled/);
  client = new Client({ name: 'craftagent-build-test', version: '0.6.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('dist/main.js')], cwd: work,
    env: {
      CRAFTAGENT_ALLOW_CONNECT: '1', CRAFTAGENT_HOST: '127.0.0.1', CRAFTAGENT_PORT: String(port),
      CRAFTAGENT_AUTH: 'offline', CRAFTAGENT_LOCAL_TEST: '1', CRAFTAGENT_USERNAME: 'FixtureBuilder',
      CRAFTAGENT_VERSION: version, CRAFTAGENT_DATA_DIR: join(work, 'builder-data'),
      CRAFTAGENT_EDIT_AREAS: JSON.stringify([{ dimension: 'overworld', min: xyz(8, -60, -12), max: xyz(12, -58, -8) }]),
      CRAFTAGENT_PENS: JSON.stringify(['chicken', 'sheep'].map(species => ({
        name: species, dimension: 'overworld', center: xyz(10, -60, -12), radius: 6, species, limit: 3
      })))
    }
  }));
  await complete('connect');
  const extension = { center: xyz(10, -60, -10), material: 'oak_planks', joinNorth: true,
    exit: 'north', requireExit: true,
    rows: ['22022', '20002', '20002', '20002', '22222'] };
  const plan = await call('inspect_blueprint', extension);
  assert.equal(plan.cuts.length, 2);
  assert.equal(plan.exitAvailable, true);
  assert.equal(plan.needed, 22);
  await command('give FixtureBuilder minecraft:oak_planks 22', /Gave/);
  await sleep(400);
  const added = await complete('build_blueprint', extension);
  assert.deepEqual([added.placed, added.removed, added.verified], [22, 2, 30]);
  await command('execute if block 10 -60 -12 minecraft:air', /Test passed/);
  await command('execute if block 10 -59 -8 minecraft:oak_planks', /Test passed/);
  assert.equal((await complete('build_blueprint', extension)).placed, 0);
  for (const [species, food] of [['sheep', 'wheat'], ['chicken', 'wheat_seeds']]) {
    await command(`give FixtureBuilder minecraft:${food} 2`, /Gave/);
    for (const x of [9.5, 11.5]) {
      await command(`summon minecraft:${species} ${x} -60 -10.5 {PersistenceRequired:1b}`, /Summoned/);
    }
    await sleep(350);
    const baby = await complete('breed_animals', { pen: species });
    assert.ok(baby.newbornObserved && baby.fed === 2 && baby.young === 1);
    await command(`execute if entity @e[type=minecraft:${species}]`, /Test passed[,.] count: 3/i);
  }
  await call('disconnect');
  console.log(`PASS Minecraft Java ${version} survival, tools, farming, replanting, breeding, armor, cabin, shelter, irrigation, cave mining, sorting, supply goals, blueprint and pen extension.`);
} catch (error) {
  if (client && log.includes(botName + ' joined')) {
    const actual = await command(`data get entity ${botName} Inventory`, /(?:has the following entity data|No entity was found)[^\r\n]*/, 2000).catch(() => '');
    if (actual) console.error(actual);
  }
  console.error(log.split('\n').filter(line => line.includes('[Server thread/')).slice(-12).join('\n'));
  throw error;
} finally {
  guide?.end();
  await client?.close().catch(() => {});
  if (java.exitCode === null && !spawnError) {
    java.stdin.write('stop\n');
    const kill = setTimeout(() => java.kill(), 10_000);
    await closed;
    clearTimeout(kill);
  }
  console.log(`Fixture and server logs: ${work}`);
}
