export const messages = {
  INVALID_ARGUMENT: 'Check the tool arguments or local configuration.',
  NOT_AUTHORIZED: 'The configured server, dimension or location does not permit this operation.',
  AUTH_REQUIRED: 'Run npm run auth in a local terminal to authorize the configured Microsoft account.',
  CONNECT_FAILED: 'Could not spawn on the configured Minecraft server.',
  NOT_CONNECTED: 'Connect and wait for the Minecraft spawn to finish.',
  ALREADY_CONNECTED: 'Disconnect before starting another session.',
  DISCONNECTED: 'The Minecraft connection ended.',
  HALTED: 'Emergency stop is latched. Call connect with resume after the operator authorizes resuming.',
  BUSY: 'The action queue is full or an interrupted operation is still draining.',
  DANGER: 'Safety monitoring interrupted or paused game actions.',
  OUT_OF_RANGE: 'The target is outside the authorized activity range.',
  NOT_FOUND: 'No matching loaded block, player, item or task was found.',
  SITE_BLOCKED: 'The site does not meet the required terrain, clearance or occupancy conditions.',
  PEN_FULL: 'The local animal limit has been reached.',
  COOLDOWN: 'Wait for the breeding cooldown before feeding this pen again.',
  MEMORY_UNAVAILABLE: 'Cannot access the world memory file. Check its format and local permissions.',
  WAYPOINT_EXISTS: 'The waypoint already exists. Use replace only to update it intentionally.',
  NO_PATH: 'No allowed path was found to the target.',
  NO_RECIPE: 'The requested recipe is unavailable with the current ingredients and crafting station.',
  ACTION_FAILED: 'The game did not confirm the requested result. Inspect the current state.',
  TIMEOUT: 'The action deadline elapsed.',
  CANCELLED: 'The operation was cancelled.',
  INTERNAL: 'The operation failed. Check the local setup.'
} as const;

export type ErrorCode = keyof typeof messages;
export class Fault extends Error {
  constructor(readonly code: ErrorCode, readonly details?: Record<string, unknown>) {
    super(messages[code]);
  }
}

export function errorResult(error: unknown, fallback: ErrorCode = 'INTERNAL') {
  return error instanceof Fault
    ? { code: error.code, message: error.message, ...(error.details && { details: error.details }) }
    : { code: fallback, message: messages[fallback] };
}

export function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason;
}
