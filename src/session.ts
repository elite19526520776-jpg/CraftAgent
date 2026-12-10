import { connect as openSocket } from 'node:net';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import mineflayer, { type Bot, type BotOptions } from 'mineflayer';
import pathfinding from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { type Config, type Position } from './config.js';
import { checkAbort, Fault } from './fault.js';

export const point = ({ x, y, z }: Position) => ({ x, y, z });
export const vector = ({ x, y, z }: Position) => new Vec3(x, y, z);
export const worldDimension = (bot: Bot) => bot.game.dimension.replace(/^minecraft:/, '');
export const pathGoals = pathfinding.goals;

export class GameSession {
  private bot?: Bot;
  private origin?: Vec3;
  private startingDimension?: string;
  private ready = false;
  private ending = false;
  lastEnd?: string;

  constructor(readonly config: Config,
    private readonly hooks: { ended: () => void; tick: () => void },
    private readonly createBot: (options: BotOptions) => Bot = mineflayer.createBot) {}

  get connected() { return this.ready; }
  get phase() { return this.ready ? 'connected' : this.bot ? 'connecting' : 'disconnected'; }

  current(): Bot {
    if (!this.bot || !this.ready) throw new Fault('NOT_CONNECTED');
    return this.bot;
  }

  inRange(pos: Position): boolean {
    return Boolean(this.origin && this.bot && this.startingDimension === worldDimension(this.bot) &&
      this.origin.distanceTo(vector(pos)) <= this.config.radius);
  }

  guard(pos?: Position): void {
    const bot = this.current();
    if (!bot.entity || !this.inRange(bot.entity.position) || (pos && !this.inRange(pos))) {
      throw new Fault('OUT_OF_RANGE');
    }
  }

  async start(signal: AbortSignal, device?: NonNullable<BotOptions['onMsaCode']>) {
    if (!this.config.allowed) throw new Fault('NOT_AUTHORIZED');
    if (this.bot) throw new Fault('ALREADY_CONNECTED');
    checkAbort(signal);
    this.lastEnd = undefined;
    const { host, port, version, username, auth } = this.config;
    const profilesFolder = join(this.config.dataDir, 'auth');
    if (auth === 'microsoft') mkdirSync(profilesFolder, { recursive: true, mode: 0o700 });
    const authRequired = () => { throw new Fault('AUTH_REQUIRED'); };
    const bot = this.createBot({
      host, port, version, username, auth, profilesFolder,
      onMsaCode: device ?? authRequired, hideErrors: true, logErrors: false,
      chat: 'disabled', defaultChatPatterns: false, respawn: false, viewDistance: 'short',
      connect: client => {
        if (!signal.aborted && this.bot?._client === client) {
          client.setSocket(openSocket({ host, port }));
          return;
        }
        // Offline protocol invokes connect on the next tick, but keep a guard for synchronous adapters.
        queueMicrotask(() => {
          if (!signal.aborted && this.bot?._client === client) client.setSocket(openSocket({ host, port }));
        });
      }
    });
    this.bot = bot;
    bot.loadPlugin(pathfinding.pathfinder);
    bot.on('error', () => { if (this.bot === bot && this.ready) this.end('network_error'); });
    bot.on('end', () => { if (this.bot === bot) this.end('connection_ended'); });
    bot.on('death', () => { if (this.bot === bot) this.end('death'); });
    bot.on('physicsTick', () => { if (this.bot === bot && this.ready) this.hooks.tick(); });
    bot.on('health', () => { if (this.bot === bot && this.ready) this.hooks.tick(); });
    const abort = () => { if (this.bot === bot) this.end('interrupted'); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      await this.waitSpawn(bot, signal);
      // A spawn packet can precede the first chunk or position packet.
      while (!bot.entity?.position || !Number.isFinite(bot.entity.position.x) ||
        !bot.blockAt(bot.entity.position.floored().offset(0, -1, 0))) {
        await sleep(50, undefined, { signal });
        if (this.bot !== bot) throw new Fault('CONNECT_FAILED');
      }
      this.origin = bot.entity.position.clone();
      this.startingDimension = worldDimension(bot);
      this.configureMovement(bot);
      this.ready = true;
      return { version: bot.version, dimension: this.startingDimension, position: point(this.origin) };
    } catch (error) {
      if (this.bot === bot) this.end('connect_failed');
      checkAbort(signal);
      throw error instanceof Fault ? error : new Fault('CONNECT_FAILED');
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  stopControls(bot = this.bot): void {
    if (!bot) return;
    bot.pathfinder?.setGoal(null);
    bot.clearControlStates();
    bot.stopDigging();
    if (bot.usingHeldItem) bot.deactivateItem();
    if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
  }

  end(reason = 'operator_disconnect'): void {
    const bot = this.bot;
    if (!bot || this.ending) return;
    this.ending = true;
    const wasReady = this.ready;
    this.ready = false;
    this.bot = undefined;
    this.lastEnd = reason;
    try {
      // Run cleanup independently because the socket may already be closed.
      try { this.stopControls(bot); } catch { /* Continue closing the connection. */ }
      bot.end();
    } finally {
      this.ending = false;
      if (wasReady) this.hooks.ended();
    }
  }

  private waitSpawn(bot: Bot, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        bot.off('spawn', spawn);
        bot.off('error', error);
        bot.off('end', fail);
        bot.off('kicked', fail);
        signal.removeEventListener('abort', abort);
      };
      const spawn = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Fault('CONNECT_FAILED')); };
      const error = (cause: Error) => {
        cleanup();
        reject(cause instanceof Fault && cause.code === 'AUTH_REQUIRED' ? cause : new Fault('CONNECT_FAILED'));
      };
      const abort = () => { cleanup(); reject(signal.reason); };
      bot.once('spawn', spawn);
      bot.once('error', error);
      bot.once('end', fail);
      bot.once('kicked', fail);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  private configureMovement(bot: Bot): void {
    const moves = new pathfinding.Movements(bot);
    moves.canDig = false;
    moves.canOpenDoors = false;
    moves.allow1by1towers = false;
    moves.allowParkour = false;
    moves.allowSprinting = false;
    moves.allowFreeMotion = false;
    moves.scafoldingBlocks = [];
    moves.maxDropDown = 2;
    moves.infiniteLiquidDropdownDistance = false;
    moves.exclusionAreasStep = [block => block && this.inRange(block.position) ? 0 : 100];
    const hazards = ['lava', 'fire', 'soul_fire', 'magma_block', 'cactus', 'sweet_berry_bush', 'powder_snow', 'campfire', 'soul_campfire'];
    for (const name of hazards) {
      const block = bot.registry.blocksByName[name];
      if (block) moves.blocksToAvoid.add(block.id);
    }
    bot.pathfinder.thinkTimeout = 2500;
    Object.assign(bot.pathfinder, { searchRadius: this.config.radius });
    bot.pathfinder.setMovements(moves);
  }
}
