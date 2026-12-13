import { GameActions, chooseFood, type Face, type Slot } from './actions.js';
import type { Config, Position } from './config.js';
import { Fault } from './fault.js';
import { WorldMemory, type Waypoint } from './memory.js';
import { assessDanger, groundIsSafe, retreatTarget } from './safety.js';
import { GameSession, point, vector, worldDimension } from './session.js';
import { night, seekShelter, slots, upgrade } from './survival.js';
import { TaskEngine, type ActionContext, type Runner } from './task-engine.js';
import type { Bot, BotOptions } from 'mineflayer';

export class Controller {
  readonly tasks: TaskEngine;
  readonly memory: WorldMemory;
  readonly session: GameSession;
  readonly actions: GameActions;
  private danger = { reasons: [] as string[], hostileCount: 0 };
  private retreat?: string;
  private safeTrail: Position[] = [];
  private seenSafeAt = 0;
  private nextTick = 0;
  private nextEat = 0;
  private eatingFailures = 0;
  private clearSince = 0;
  private nextFood = 0;
  private foodFailures = 0;
  private nextArmor = 0;
  private armorFailures = 0;
  private shelteredTonight = false;
  private automatic = new Map<string, string>();

  constructor(readonly config: Config, createBot?: (opts: BotOptions) => Bot) {
    this.memory = new WorldMemory(config);
    this.tasks = new TaskEngine(3, task => this.memory.rememberTask(task));
    this.session = new GameSession(config, {
      ended: () => {
        this.tasks.abortAll('DISCONNECTED');
        this.safeTrail = [];
        this.danger = { reasons: [], hostileCount: 0 };
        this.retreat = undefined;
      },
      tick: () => this.monitor()
    }, createBot);
    this.actions = new GameActions(this.session);
  }

  connect(resume: boolean) {
    if (!this.config.allowed) throw new Fault('NOT_AUTHORIZED');
    if (this.session.phase !== 'disconnected') throw new Fault('ALREADY_CONNECTED');
    if (this.tasks.busy) throw new Fault('BUSY');
    if (this.tasks.halted && !resume) throw new Fault('HALTED');
    if (resume) this.tasks.reset();
    return this.tasks.start('connect', 30_000, async ({ signal }) => {
      const snapshot = await this.session.start(signal);
      this.clearSince = this.nextTick = this.nextEat = this.seenSafeAt = 0;
      this.eatingFailures = this.foodFailures = this.armorFailures = 0;
      this.nextFood = this.nextArmor = 0;
      this.shelteredTonight = false;
      this.automatic.clear();
      this.monitor();
      return snapshot;
    });
  }

  disconnect() {
    this.tasks.abortAll('CANCELLED');
    this.session.end();
    return this.status();
  }

  emergencyStop() {
    this.tasks.halt();
    this.session.end('emergency_stop');
    return this.status();
  }

  action(name: string, timeout: number, run: Runner) {
    if (this.tasks.halted) throw new Fault('HALTED');
    this.session.guard();
    if (this.danger.reasons.length) throw new Fault('DANGER', this.danger);
    return this.schedule(name, timeout, run);
  }

  saveWaypoint(name: string, kind: Waypoint['kind'], replace: boolean) {
    this.session.guard();
    const bot = this.session.current();
    const position = point(bot.entity.position.floored());
    this.session.guard(position);
    if (!bot.entity.onGround || !groundIsSafe(bot, position)) throw new Fault('NO_PATH');
    return this.memory.save({ name, kind, dimension: worldDimension(bot), position }, replace);
  }

  async goToWaypoint(name: string, context: ActionContext) {
    const bot = this.session.current();
    const { position } = this.memory.find(worldDimension(bot), name);
    this.session.guard(position);
    if (!groundIsSafe(bot, position)) throw new Fault('NO_PATH', { requirement: 'loaded_safe_waypoint' });
    const result = await this.actions.move(position, 0, context);
    if (!groundIsSafe(bot, position)) throw new Fault('NO_PATH');
    return result;
  }

  status() {
    return {
      connection: this.session.phase, version: this.config.version, authorized: this.config.allowed,
      mode: this.config.auth, halted: this.tasks.halted, revision: this.tasks.revision,
      activeTaskId: this.tasks.activeId ?? null, pending: this.tasks.pending,
      danger: this.danger, retreatTaskId: this.retreat ?? null, lastEnd: this.session.lastEnd ?? null,
      activityRadius: this.config.radius, memoryAvailable: this.memory.available,
      automatic: Object.fromEntries(this.automatic), dashboardPort: this.config.dashboardPort,
      lastSafePosition: this.memory.safe ?? null, lastTask: this.memory.lastTask ?? null
    };
  }

  private schedule(name: string, timeout: number, run: Runner) {
    return this.tasks.start(name, timeout, context => {
      const bot = this.session.current();
      context.onStop(() => this.session.stopControls(bot));
      return run(context);
    });
  }

  private monitor() {
    const now = Date.now();
    if (!this.session.connected || this.tasks.halted || now < this.nextTick) return;
    this.nextTick = now + 250;
    const bot = this.session.current();
    if (!this.session.inRange(bot.entity.position)) {
      this.session.end('activity_boundary');
      return;
    }
    const current = assessDanger(bot);
    if (current.reasons.length) {
      this.clearSince = 0;
      if (!this.danger.reasons.length) this.tasks.abortAll('DANGER');
      this.danger = current;
      if (!this.retreat && !this.tasks.busy) {
        const safe = this.memory.safe;
        const trail = this.safeTrail.filter(pos => this.session.inRange(pos));
        if (safe?.dimension === worldDimension(bot) && this.session.inRange(safe)) trail.push(safe);
        const target = retreatTarget(bot, trail);
        if (target) {
          this.retreat = this.schedule('auto_retreat', 12_000, context => this.actions.move(target, 0, context)).id;
        }
      }
      return;
    }
    if (this.danger.reasons.length) {
      this.clearSince ||= now;
      if (now - this.clearSince < 1500) return;
      this.danger = current;
      this.retreat = undefined;
    }
    if (now >= this.seenSafeAt && bot.entity.onGround) {
      const pos = point(bot.entity.position.floored());
      const last = this.safeTrail.at(-1);
      if ((!last || vector(last).distanceTo(vector(pos)) >= 4) && groundIsSafe(bot, pos)) {
        this.safeTrail.push(pos);
        if (this.safeTrail.length > 12) this.safeTrail.shift();
        this.memory.rememberSafe(pos, worldDimension(bot));
        this.seenSafeAt = now + 1500;
      }
    }
    if (this.tasks.busy) return;
    const dark = this.config.autoShelter && night(bot);
    if (!dark) this.shelteredTonight = false;
    if (this.config.autoEat && this.eatingFailures < 3 && now >= this.nextEat &&
      bot.food <= 15 && chooseFood(bot)) {
      this.nextEat = now + 10_000;
      const eating = this.schedule('auto_eat', 7000, async context => {
        try {
          const result = await this.actions.eat(undefined, context);
          this.eatingFailures = 0;
          return result;
        } catch (error) {
          this.eatingFailures += 1;
          throw error;
        }
      });
      this.automatic.set('eat', eating.id);
    } else if (dark && !this.shelteredTonight) {
      this.shelteredTonight = true;
      const task = this.schedule('auto_shelter', 60_000, ctx => seekShelter(this.session, this.actions, 16, ctx));
      this.automatic.set('shelter', task.id);
    } else if (this.config.autoArmor && now >= this.nextArmor && this.armorFailures < 3 &&
      slots.some((_, i) => upgrade(bot, i))) {
      this.nextArmor = now + 5000;
      const task = this.schedule('auto_armor', 15_000, async ctx => {
        try {
          const result = await this.actions.equipArmor(ctx);
          this.armorFailures = 0;
          return result;
        } catch (error) {
          this.armorFailures++;
          throw error;
        }
      });
      this.automatic.set('armor', task.id);
    } else if (this.config.autoFood && worldDimension(bot) === 'overworld' && !night(bot) &&
      bot.food <= 15 && !chooseFood(bot) &&
      now >= this.nextFood && this.foodFailures < 3) {
      this.nextFood = now + 60_000;
      const task = this.schedule('auto_food', 60_000, async ctx => {
        try {
          const result = await this.actions.collectFood(1, 16, ctx);
          this.foodFailures = 0;
          return result;
        } catch (error) {
          this.foodFailures++;
          throw error;
        }
      });
      this.automatic.set('food', task.id);
    }
  }
}

export type { Face, Slot };
