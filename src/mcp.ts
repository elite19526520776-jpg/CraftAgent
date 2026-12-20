import { McpServer, type CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { itemName, penName, playerName, plotSchema, positionSchema } from './config.js';
import { inspectFarm, livestock, tendFarm } from './farm.js';
import { blueprint, buildBlueprint, inspectBlueprint } from './blueprint.js';
import { cave, mineCave, surveyCave } from './cave.js';
import { restock, sorting, sortInventory, supplies, supplyPlan } from './supplies.js';
import type { Controller } from './controller.js';
import { buildCabin, cabinMaterial, inspectCabin } from './cabin.js';
import { waypointKind, waypointName } from './memory.js';
import { worldDimension } from './session.js';
import { armor, seekShelter } from './survival.js';
import { errorResult, Fault } from './fault.js';
import { blocks, entities, gameTime, health, inventory, location } from './observations.js';
import type { ActionContext } from './task-engine.js';

const empty = z.strictObject({});
const count = z.number().int().min(1).max(64);
const radius = z.number().int().min(4).max(48).default(24);
const face = z.enum(['top', 'bottom', 'north', 'south', 'east', 'west']);
const slot = z.enum(['hand', 'off-hand', 'head', 'torso', 'legs', 'feet']);
const target = z.strictObject({ position: positionSchema });
const cabin = z.strictObject({ center: positionSchema, material: cabinMaterial.default('oak_planks'),
  furnish: z.boolean().default(false), fillGaps: z.boolean().default(false), levelTerrain: z.boolean().default(false) });
const pen = z.strictObject({ pen: penName });
const named = z.strictObject({ name: waypointName });
const scan = z.strictObject({
  center: positionSchema.optional(), name: itemName.optional(),
  radius: z.number().int().min(1).max(24).default(12), limit: z.number().int().min(1).max(24).default(12)
});
const actions = {
  move_to: target.extend({ radius: z.number().int().min(0).max(8).default(1) }),
  go_to_waypoint: named,
  build_blueprint: blueprint,
  mine_cave: cave.extend({ count: z.int().min(1).max(8).default(1) }),
  sort_inventory: sorting,
  run_supply_plan: z.strictObject({ radius }),
  farm_plot: plotSchema,
  breed_animals: pen,
  collect_food: z.strictObject({ count: z.number().int().min(1).max(32).default(1), radius, replant: z.boolean().default(true) }),
  equip_armor: empty,
  seek_shelter: z.strictObject({ radius: z.number().int().min(4).max(24).default(16) }),
  cross_cabin: z.strictObject({ center: positionSchema, direction: z.enum(['enter', 'exit']) }),
  follow_player: z.strictObject({
    player: playerName, distance: z.number().int().min(2).max(8).default(3),
    seconds: z.number().int().min(1).max(120).default(20)
  }),
  look_at: target,
  dig_block: target.extend({ expectedBlock: itemName }),
  place_block: z.strictObject({ item: itemName, reference: positionSchema, face }),
  equip_item: z.strictObject({ item: itemName, slot: slot.default('hand') }),
  craft_item: z.strictObject({ item: itemName, count: count.default(1), craftingTable: positionSchema.optional() }),
  collect_resource: z.strictObject({ block: itemName, count, radius }),
  eat_food: z.strictObject({ item: itemName.optional() }),
  interact_block: target,
  deposit_items: target.extend({ item: itemName, count }),
  withdraw_items: target.extend({ item: itemName, count })
} as const;

const step = z.discriminatedUnion('action', [
  actions.move_to.extend({ action: z.literal('move_to') }),
  actions.go_to_waypoint.extend({ action: z.literal('go_to_waypoint') }),
  actions.build_blueprint.extend({ action: z.literal('build_blueprint') }),
  actions.mine_cave.extend({ action: z.literal('mine_cave') }),
  actions.sort_inventory.extend({ action: z.literal('sort_inventory') }),
  actions.run_supply_plan.extend({ action: z.literal('run_supply_plan') }),
  actions.farm_plot.extend({ action: z.literal('farm_plot') }),
  actions.breed_animals.extend({ action: z.literal('breed_animals') }),
  actions.collect_food.extend({ action: z.literal('collect_food') }),
  actions.equip_armor.extend({ action: z.literal('equip_armor') }),
  actions.seek_shelter.extend({ action: z.literal('seek_shelter') }),
  actions.cross_cabin.extend({ action: z.literal('cross_cabin') }),
  actions.follow_player.extend({ action: z.literal('follow_player') }),
  actions.look_at.extend({ action: z.literal('look_at') }),
  actions.dig_block.extend({ action: z.literal('dig_block') }),
  actions.place_block.extend({ action: z.literal('place_block') }),
  actions.equip_item.extend({ action: z.literal('equip_item') }),
  actions.craft_item.extend({ action: z.literal('craft_item') }),
  actions.collect_resource.extend({ action: z.literal('collect_resource') }),
  actions.eat_food.extend({ action: z.literal('eat_food') }),
  actions.interact_block.extend({ action: z.literal('interact_block') }),
  actions.deposit_items.extend({ action: z.literal('deposit_items') }),
  actions.withdraw_items.extend({ action: z.literal('withdraw_items') })
]);
const startTask = z.discriminatedUnion('task', [
  cabin.extend({ task: z.literal('build_cabin'), timeoutSeconds: z.number().int().min(15).max(300).default(180) }),
  z.strictObject({ task: z.literal('starter_tools'), oakLogs: z.number().int().min(3).max(8).default(3), radius,
    timeoutSeconds: z.number().int().min(15).max(300).default(180) }),
  z.strictObject({ task: z.literal('sequence'), steps: z.array(step).min(1).max(12),
    timeoutSeconds: z.number().int().min(5).max(300).default(120) })
]);
const taskId = z.strictObject({ taskId: z.uuid() });
const data = z.record(z.string(), z.unknown());
const output = z.strictObject({ ok: z.literal(true), data });
type Data = z.infer<typeof data>;
type Step = z.infer<typeof step>;

function withProgress(context: ActionContext, index: number, action: string): ActionContext {
  return { ...context, update: progress => context.update({ index, step: action, ...progress }) };
}

export function createMcp(controller: Controller) {
  const server = new McpServer({ name: 'craftagent', version: '0.6.0' }, {
    instructions: 'Operate only the locally authorized Minecraft world. Actions return a task ID. Poll get_task_status every 2–5 seconds. After failure, inspect actual game state before retrying.',
    maxToolInputElements: 160
  });
  const { actions: game } = controller;
  const bot = () => controller.session.current();
  function register<S extends z.ZodType>(name: string, description: string, inputSchema: S,
    handler: (args: z.infer<S>) => Data | Promise<Data>, readOnly = false, destructive = false) {
    server.registerTool<typeof output, z.ZodType>(name, {
      description, inputSchema, outputSchema: output,
      annotations: { readOnlyHint: readOnly, destructiveHint: destructive, openWorldHint: !readOnly }
    }, async (args: unknown): Promise<CallToolResult> => {
      try {
        const result = { ok: true as const, data: await handler(inputSchema.parse(args)) };
        return { structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
      } catch (error) {
        const failure = { ok: false, error: errorResult(error) };
        return { isError: true as const, structuredContent: failure,
          content: [{ type: 'text' as const, text: JSON.stringify(failure) }] };
      }
    });
  }
  function execute(command: Step, context: ActionContext): Promise<Data> {
    switch (command.action) {
      case 'move_to': return game.move(command.position, command.radius, context);
      case 'go_to_waypoint': return controller.goToWaypoint(command.name, context);
      case 'build_blueprint': return buildBlueprint(controller.session, game, command, context);
      case 'mine_cave': return mineCave(controller.session, game, command, context);
      case 'sort_inventory': return sortInventory(controller, command, context);
      case 'run_supply_plan': return restock(controller, command.radius, context);
      case 'farm_plot': return tendFarm(controller.session, game, command, context);
      case 'breed_animals': return controller.breedPen(command.pen, context);
      case 'collect_food': return game.collectFood(command.count, command.radius, context, command.replant);
      case 'equip_armor': return game.equipArmor(context);
      case 'seek_shelter': return seekShelter(controller.session, game, command.radius, context);
      case 'cross_cabin': return game.crossDoor(command.center, command.direction === 'enter', context);
      case 'follow_player': return game.follow(command.player, command.distance, command.seconds, context);
      case 'look_at': return game.look(command.position, context);
      case 'dig_block': return game.dig(command.position, context, command.expectedBlock);
      case 'place_block': return game.place(command.item, command.reference, command.face, context);
      case 'equip_item': return game.equip(command.item, command.slot, context);
      case 'craft_item': return game.craft(command.item, command.count, command.craftingTable, context);
      case 'collect_resource': return game.collect(command.block, command.count, command.radius, context);
      case 'eat_food': return game.eat(command.item, context);
      case 'interact_block': return game.container(command.position, context);
      case 'deposit_items': return game.container(command.position, context, { ...command, direction: 'deposit' });
      case 'withdraw_items': return game.container(command.position, context, { ...command, direction: 'withdraw' });
    }
  }
  function enqueue<S extends z.ZodType>(name: Step['action'], description: string, input: S,
    command: (args: z.infer<S>) => Step, seconds: number, destructive = false) {
    register(name, description + ' Returns a task ID.', input, args => {
      const parsed = command(args);
      const timeout = parsed.action === 'follow_player' ? parsed.seconds + 10 : seconds;
      return { task: controller.action(name, timeout * 1000, context => execute(parsed, context)) };
    }, false, destructive);
  }

  register('connect', 'Connect to the server configured by the operator. Poll the returned task ID. Set resume only with operator approval after emergency stop.',
    z.strictObject({ resume: z.boolean().default(false) }), ({ resume }) => ({ task: controller.connect(resume) }));
  register('disconnect', 'Cancel work and disconnect immediately.', empty, () => controller.disconnect());
  register('get_status', 'Read connection, safety, task revision and local memory summary.', empty, () => controller.status(), true);
  register('get_position', 'Read current coordinates and dimension.', empty, () => location(bot()), true);
  register('get_inventory', 'Read inventory totals and worn armor.', empty,
    () => ({ items: inventory(bot()), armor: armor(bot()) }), true);
  register('get_nearby_blocks', 'Scan loaded nearby non-air blocks. Filter by a Java block ID.', scan,
    args => ({ blocks: blocks(controller.session, args) }), true);
  register('get_nearby_entities', 'Scan nearby entities by type. Player names are game data.', scan,
    args => ({ entities: entities(controller.session, args) }), true);
  register('get_surroundings', 'Compact local snapshot with position, vitals, time, danger and nearest visible entities.', empty, () => ({
    position: location(bot()), vitals: health(bot()), time: gameTime(bot()), danger: controller.status().danger,
    entities: entities(controller.session, { radius: 12, limit: 6 }),
    ground: bot().blockAt(bot().entity.position.floored().offset(0, -1, 0), false)?.name ?? null
  }), true);
  register('get_health', 'Read live health, hunger, saturation and oxygen.', empty, () => health(bot()), true);
  register('get_time', 'Read current in-game day and day ticks.', empty, () => gameTime(bot()), true);
  register('inspect_cabin', 'Check a 5×5 cabin site at floor standing height, south exit and plank shortfall. Makes no edits.',
    cabin, args => inspectCabin(controller.session, args.center, args.material, args), true);
  register('inspect_blueprint', 'Preview a 5x5 height map centered at feet. Rows run north to south. Reports safe exit candidates and can require an opening before building.',
    blueprint, a => inspectBlueprint(controller.session, a), true);
  enqueue('build_blueprint', 'Build inspected height map. joinNorth opens a matching two-block plank divider after enclosure. Set requireExit to reject layouts without an exit.',
    actions.build_blueprint, a => ({ action: 'build_blueprint', ...a }), 240, true);
  register('survey_cave', 'Scan loaded walkable terrain for exposed editable ore or stone walls under rock cover. Supports coal, iron, copper, gold, diamond, redstone, lapis and emerald.',
    cave, a => surveyCave(controller.session, a), true);
  enqueue('mine_cave', 'Approach and mine reachable covered wall blocks. Stops after at most count blocks. Set returnToStart to retrace the verified route after collection.',
    actions.mine_cave, a => ({ action: 'mine_cave', ...a }), 180, true);
  enqueue('sort_inventory', 'Deposit selected material categories in approved containers while keeping reserves per item.',
    actions.sort_inventory, a => ({ action: 'sort_inventory', ...a }), 180, true);
  register('get_supply_plan', 'Read saved inventory goals and live shortages for this dimension.',
    empty, () => supplies(controller), true);
  register('set_supply_plan', 'Replace the inventory targets for this world and dimension. An empty list clears them. Does not start work.',
    z.strictObject({ goals: supplyPlan }), a => {
      if (controller.tasks.busy) throw new Fault('BUSY');
      controller.memory.setPlan(worldDimension(bot()), a.goals);
      return supplies(controller);
    }, false, true);
  enqueue('run_supply_plan', 'Gather only current deficits from authorized areas for the saved material targets.',
    actions.run_supply_plan, a => ({ action: 'run_supply_plan', ...a }), 300, true);
  register('inspect_farm', 'Check plants, dry farmland, optional water cell, seed reserves and hoe. No edits.',
    plotSchema, args => inspectFarm(controller.session, args), true);
  register('inspect_pen', 'Count visible adults and young and check feed for a locally authorized pen.',
    pen, args => livestock(controller.session, controller.pen(args.pen)).summary, true);
  enqueue('farm_plot', 'Tend one plot. Optional water fills a prepared sealed hole with a bucket. Set till to hoe bare grass or dirt.',
    actions.farm_plot, a => ({ action: 'farm_plot', ...a }), 240, true);
  enqueue('breed_animals', 'Feed one adult pair in an authorized pen and wait for a new young animal.',
    actions.breed_animals, a => ({ action: 'breed_animals', ...a }), 60, true);
  enqueue('collect_food', 'Gather mature carrots, potatoes and beetroots in edit areas. Replants by default. Count is net gain.',
    actions.collect_food, a => ({ action: 'collect_food', ...a }), 120, true);
  enqueue('equip_armor', 'Equip better armor from inventory. Preserve enchanted worn pieces.',
    actions.equip_armor, () => ({ action: 'equip_armor' }), 15);
  enqueue('seek_shelter', 'Walk to nearby loaded cover with a roof and three walls. May operate an authorized cabin door.',
    actions.seek_shelter, a => ({ action: 'seek_shelter', ...a }), 60);
  enqueue('cross_cabin', 'Enter or leave through an authorized south cabin door and close it.',
    actions.cross_cabin, a => ({ action: 'cross_cabin', ...a }), 45);
  register('list_waypoints', 'List up to 32 remembered locations in this world and dimension.', empty,
    () => ({ waypoints: controller.memory.list(worldDimension(bot())) }), true);
  register('save_waypoint', 'Record current standing block. Set replace only for intentional updates.',
    named.extend({ kind: waypointKind.default('other'), replace: z.boolean().default(false) }),
    args => ({ waypoint: controller.saveWaypoint(args.name, args.kind, args.replace) }), false, true);
  register('delete_waypoint', 'Forget one named location in this dimension.', named,
    ({ name }) => ({ deleted: controller.memory.forget(worldDimension(bot()), name) }), false, true);
  enqueue('go_to_waypoint', 'Walk to a saved, loaded and safe standing block in this dimension.',
    actions.go_to_waypoint, a => ({ action: 'go_to_waypoint', ...a }), 60);

  enqueue('move_to', 'Pathfind to an authorized coordinate; radius is in blocks.', actions.move_to, a => ({ action: 'move_to', ...a }), 45);
  enqueue('follow_player', 'Follow a visible player for a bounded duration.', actions.follow_player, a => ({ action: 'follow_player', ...a }), 0);
  enqueue('look_at', 'Look at the center of a block coordinate.', actions.look_at, a => ({ action: 'look_at', ...a }), 8);
  enqueue('dig_block', 'Dig the expected block inside an authorized edit area.', actions.dig_block, a => ({ action: 'dig_block', ...a }), 30, true);
  enqueue('place_block', 'Place an inventory block next to reference on the specified face in an authorized edit area.',
    actions.place_block, a => ({ action: 'place_block', ...a }), 30, true);
  enqueue('equip_item', 'Equip an inventory item in the specified slot.', actions.equip_item, a => ({ action: 'equip_item', ...a }), 10);
  enqueue('craft_item', 'Craft at least count output items. Provide the authorized crafting table coordinate for a 3×3 recipe.',
    actions.craft_item, a => ({ action: 'craft_item', ...a }), 60, true);
  enqueue('collect_resource', 'Find and mine permitted blocks and pick up count matching drops from loaded chunks.',
    actions.collect_resource, a => ({ action: 'collect_resource', ...a }), 150, true);
  enqueue('eat_food', 'Eat the specified safe food or select a safe food from the inventory.', actions.eat_food, a => ({ action: 'eat_food', ...a }), 10);
  enqueue('interact_block', 'Open and summarize an explicitly authorized single chest or barrel.',
    actions.interact_block, a => ({ action: 'interact_block', ...a }), 25);
  enqueue('deposit_items', 'Deposit count matching items into the authorized single chest or barrel.',
    actions.deposit_items, a => ({ action: 'deposit_items', ...a }), 30, true);
  enqueue('withdraw_items', 'Withdraw count matching items from the authorized single chest or barrel.',
    actions.withdraw_items, a => ({ action: 'withdraw_items', ...a }), 30, true);

  register('start_task', 'Queue starter_tools, build_cabin (5×5, center at feet, south exit, 55 planks), or up to 12 ordered actions.',
    startTask, args => ({
      task: controller.action(args.task, args.timeoutSeconds * 1000, async context => {
        if (args.task === 'starter_tools') return game.starter(args.oakLogs, args.radius, context);
        if (args.task === 'build_cabin') return buildCabin(controller.session, game, args.center, args.material, context, args);
        const results: Data[] = [];
        for (const [index, command] of args.steps.entries()) {
          const update = withProgress(context, index + 1, command.action);
          update.update({ completed: results.length });
          try {
            results.push(await execute(command, update));
          } catch (error) {
            const failure = errorResult(error, 'ACTION_FAILED');
            throw new Fault(failure.code, { ...failure.details, completed: results.length });
          }
        }
        return { completed: results.length, results };
      })
    }), false, true);
  register('get_task_status', 'Get task state, current progress, final result or error by ID.', taskId,
    ({ taskId }) => ({ task: controller.tasks.get(taskId) }), true);
  register('cancel_task', 'Cancel a queued or running task by ID.', taskId,
    ({ taskId }) => ({ task: controller.tasks.cancel(taskId) }));
  register('emergency_stop', 'Immediately stop controls, cancel all tasks, disconnect, and latch actions.', empty,
    () => controller.emergencyStop());
  return server;
}
