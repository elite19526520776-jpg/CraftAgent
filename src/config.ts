import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { isIP } from 'node:net';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Fault } from './fault.js';

export const versions = ['1.21.4', '1.21.11'] as const;
export const positionSchema = z.strictObject({
  x: z.number().int().min(-29_999_984).max(29_999_984),
  y: z.number().int().min(-64).max(319),
  z: z.number().int().min(-29_999_984).max(29_999_984)
});
export type Position = z.infer<typeof positionSchema>;
export const itemName = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const playerName = z.string().regex(/^[a-zA-Z0-9_]{1,16}$/);
const dimension = z.enum(['overworld', 'the_nether', 'the_end']);
const point = positionSchema.extend({ dimension });
export const plotSchema = z.strictObject({
  origin: positionSchema, width: z.int().min(1).max(5).default(1), length: z.int().min(1).max(5).default(1),
  crop: z.enum(['carrots', 'potatoes', 'beetroots', 'wheat']), till: z.boolean().default(false),
  water: positionSchema.optional(), reserve: z.int().min(0).max(64).default(0)
});
export type Plot = z.infer<typeof plotSchema>;
export const penName = z.string().regex(/^[\p{L}\p{N}_-]{1,32}$/u);
const penSchema = z.strictObject({
  name: penName, dimension, center: positionSchema, radius: z.int().min(2).max(8),
  species: z.enum(['cow', 'sheep', 'pig', 'chicken']), limit: z.int().min(3).max(16).default(6),
  auto: z.boolean().default(false)
});
export type Pen = z.infer<typeof penSchema>;
const area = z.strictObject({ dimension, min: positionSchema, max: positionSchema }).refine(
  ({ min, max }) => min.x <= max.x && min.y <= max.y && min.z <= max.z
);
const hostName = z.string().max(253).refine(value => isIP(value) !== 0 ||
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(value));

function readJson<T>(value: string | undefined, schema: z.ZodType<T>, fallback: string): T {
  return schema.parse(JSON.parse(value ?? fallback) as unknown);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  try {
    const allowed = env.CRAFTAGENT_ALLOW_CONNECT === '1';
    const auth = z.enum(['microsoft', 'offline']).parse(env.CRAFTAGENT_AUTH ?? 'microsoft');
    const host = hostName.parse(env.CRAFTAGENT_HOST ?? '127.0.0.1').toLowerCase();
    const port = z.coerce.number().int().min(1).max(65535).parse(env.CRAFTAGENT_PORT ?? '25565');
    const username = auth === 'offline'
      ? playerName.parse(env.CRAFTAGENT_USERNAME ?? 'CraftAgent')
      : z.string().trim().min(1).max(254).regex(/^[^\s\p{C}]+$/u).parse(env.CRAFTAGENT_USERNAME ?? 'default');
    const version = z.enum(versions).parse(env.CRAFTAGENT_VERSION ?? '1.21.4');
    const world = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/).parse(env.CRAFTAGENT_WORLD ?? 'default');
    const worldKey = createHash('sha256').update(JSON.stringify([host, port, world])).digest('hex').slice(0, 24);
    const dataDir = resolve(env.CRAFTAGENT_DATA_DIR ?? join(homedir(), '.craftagent'));
    const areas = readJson(env.CRAFTAGENT_EDIT_AREAS, z.array(area).max(16), '[]');
    const containers = readJson(env.CRAFTAGENT_CONTAINERS, z.array(point).max(32), '[]');
    const pens = readJson(env.CRAFTAGENT_PENS, z.array(penSchema).max(8), '[]');
    if (new Set(pens.map(p => p.name)).size !== pens.length) throw new Fault('INVALID_ARGUMENT');
    const farm = env.CRAFTAGENT_AUTO_PLOT ?
      readJson(env.CRAFTAGENT_AUTO_PLOT, plotSchema.extend({ dimension }), '{}') : undefined;
    const radius = z.coerce.number().int().min(16).max(192).parse(env.CRAFTAGENT_RADIUS ?? '96');
    if (allowed && (!env.CRAFTAGENT_HOST || (auth === 'microsoft' && !env.CRAFTAGENT_USERNAME))) {
      throw new Fault('INVALID_ARGUMENT');
    }
    if (auth === 'offline' && (!['127.0.0.1', '::1'].includes(host) || env.CRAFTAGENT_LOCAL_TEST !== '1')) {
      throw new Fault('NOT_AUTHORIZED');
    }
    return { allowed, auth, host, port, username, version, worldKey, dataDir, areas, containers, radius,
      autoEat: env.CRAFTAGENT_AUTO_EAT !== '0',
      autoFood: env.CRAFTAGENT_AUTO_FOOD === '1', farm, pens,
      autoArmor: env.CRAFTAGENT_AUTO_ARMOR === '1',
      autoShelter: env.CRAFTAGENT_AUTO_SHELTER === '1',
      dashboardPort: z.coerce.number().int().min(0).max(65535).parse(env.CRAFTAGENT_DASHBOARD_PORT ?? '0') };
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault('INVALID_ARGUMENT');
  }
}
export type Config = ReturnType<typeof loadConfig>;

export function canEdit(config: Config, dimensionName: string, { x, y, z }: Position): boolean {
  return config.areas.some(({ dimension, min, max }) => dimension === dimensionName &&
    x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z);
}

export function canUseContainer(config: Config, dimensionName: string, pos: Position): boolean {
  return config.containers.some(p => p.dimension === dimensionName &&
    p.x === pos.x && p.y === pos.y && p.z === pos.z);
}
