# Architecture

| Layer | Responsibility | Entry point |
| --- | --- | --- |
| Skill | Read live state, plan in coarse batches, verify effects, and replan | `skills/craftagent/SKILL.md` |
| MCP | Bound input with Zod, advertise tools, wrap results and faults, serve local stdio | `src/mcp.ts`, `src/main.ts` |
| Bot Engine | Own one Minecraft client. Translate actions to pathfinding, recipes and confirmed game-state changes | `src/session.ts`, `src/actions.ts`, `src/observations.ts` |
| Task Engine | Serialize actions. Track queue, deadline, cancellation, progress, and terminal result | `src/task-engine.ts` |
| Safety Engine | Enforce session authorization, edit grants, container coordinates, danger and emergency stop | `src/config.ts`, `src/controller.ts`, `src/safety.ts` |
| Memory | Keep the latest progress summary and last safe point per configured world | `src/memory.ts` |

## Ownership and flow

Load one profile from the operator's environment. The connect tool takes no network address or account. The process dials the configured host and port directly without SRV redirect. Startup makes no game connection. The configured radius is anchored to the first spawn, and a dimension change invalidates the activity boundary.

Observations read only local Mineflayer state and return bounded summaries. Position is continuous in responses and tools accept integer target coordinates. All mutating actions share one worker and up to three queued slots. The deadline includes queue time. Cancellation and emergency stop abort task contexts, remove pathfinder goals, clear controls, stop dig/food interactions and close any window. An interrupted inventory transaction closes the socket to prevent late actions from sharing the session. The queue waits for the cancelled worker's cleanup before starting a new operation. Previously applied Minecraft changes are visible after failure.

The safety monitor responds to physics and health events on a capped cadence. It uses live vitals, hazard blocks and hostile entity distance. A danger transition cancels normal work. The monitor can schedule one retreat to a recently visited safe point while the condition persists. Automatic eating runs in the same scheduler while idle. The emergency latch stays on for the lifetime of the process until an explicitly authorized `connect` with `resume: true`.

Progress records are capped in memory. A small world summary is written in a temporary file and replaced by rename. Scope is a hash of the configured host, port and world ID. Persistent records supply context but never resume unfinished jobs automatically. Run one process per account and set a different world ID for a different save at the same address.

## Error and verification boundaries

The MCP server reports its own domain errors by code and lets the SDK handle protocol validation. Unknown game errors map to fixed messages. Logs, chat, signs, command text, account identifiers and tokens are excluded from MCP game summaries. Viewing local terrain and inventory is based on server-fed client state. The integration harness separately checks the stock Minecraft server's inventory and world for the release task chain.

Treat results as observations within the current loaded world. Protection plugins, other players and latency can change state between observation and action. The operator controls the permissions profile. There is no server-wide claim-system integration.
