# Architecture

| Layer | Responsibility | Entry point |
| --- | --- | --- |
| Skill | Read live state, plan in coarse batches, verify effects, and replan | `skills/craftagent/SKILL.md` |
| MCP | Bound input with Zod, advertise tools, wrap results and faults, serve local stdio | `src/mcp.ts`, `src/main.ts` |
| Bot Engine | Own one Minecraft client. Translate actions to pathfinding, recipes and confirmed game-state changes | `src/session.ts`, `src/actions.ts`, `src/observations.ts` |
| Task Engine | Serialize actions. Track queue, deadline, cancellation, progress, and terminal result | `src/task-engine.ts` |
| Safety Engine | Enforce session authorization, edit grants, container coordinates, danger and emergency stop | `src/config.ts`, `src/controller.ts`, `src/safety.ts` |
| Memory | Keep task progress, the last safe point and up to 32 named waypoints per world | `src/memory.ts` |

## Ownership and flow

Load one profile from the operator's environment. The connect tool takes no network address or account. The process dials the configured host and port directly without SRV redirect. Startup makes no game connection. The configured radius is anchored to the first spawn, and a dimension change invalidates the activity boundary.

Observations read only local Mineflayer state and return bounded summaries. Position is continuous in responses and tools accept integer target coordinates. All mutating actions share one worker and up to three queued slots. The deadline includes queue time. Cancellation and emergency stop abort task contexts, remove pathfinder goals, clear controls, stop dig/food interactions and close any window. An interrupted inventory transaction closes the socket to prevent late actions from sharing the session. The queue waits for the cancelled worker's cleanup before starting a new operation. Previously applied Minecraft changes are visible after failure.

The safety monitor responds to physics and health events on a capped cadence. It uses live vitals, hazard blocks and hostile entity distance. A danger transition cancels normal work. The monitor can schedule one retreat to a recently visited safe point while the condition persists. Automatic eating runs in the same scheduler while idle. The emergency latch stays on for the lifetime of the process until an explicitly authorized `connect` with `resume: true`.

Progress records are capped in memory. A small world summary is written in a temporary file and replaced by rename. Scope is a hash of the configured host, port and world ID. Persistent records supply context but never resume unfinished jobs automatically. Run one process per account and set a different world ID for a different save at the same address.

## Construction and waypoints

`src/cabin.ts` plans 55 placements with known supporting neighbors. The site must fit the edit grant, including the interior. The worker checks ground, occupancy, exit, and material supply before moving and again at the center. It delegates each change to the ordinary guarded placement operation. Final verification reads all 75 cells. A subsequent run skips matching blocks. Interrupted or obstructed builds can require manual recovery.

Waypoints are keyed by dimension and case-sensitive name within the configured world. The memory layer accepts older summaries without waypoints and refuses to overwrite unreadable files. Named edits are synchronous and roll back on a failed write. Walking resolves the label at execution time and checks range, ground and clearance. Saving a label grants no permissions.

## Survival and local monitoring

The idle monitor dispatches jobs through the same task engine. Emergency stop and danger take precedence. Food gathering rechecks crop maturity and edit authorization at the target, then verifies inventory gains. Armor selection conservatively skips enchanted gear. Shelter search checks a bounded vertical slice of loaded terrain and yields between rows. Its roof and wall test is a heuristic. Door crossing checks both halves of an approved door, centers the bot, moves through the doorway with a deadline, then confirms closure. An interrupted crossing can leave the door open.

Cabin construction optionally fills supported shallow gaps and installs a matching wooden door and torch. The initial inspection checks all required items before changing terrain. The shell count stays separate from ground repairs and accessories.

## Farm, terrain and shelter routines

`src/farm.ts` plans a serpentine traversal of one crop at a time. It validates the whole plot before the first change and checks cells again before working. `GameActions` verifies crop age, soil and planting results. A net inventory delta is distinct from the number of plants harvested. Pens use a separate local grant. The controller rate-limits each pen and records an observed newborn only after two feed consumptions and a new nearby baby entity.

The controller runs optional daytime jobs through the same serialized task engine and suppresses repeated failures. At night, idle checks look for lost cover every 15 seconds. Candidates are filtered by geometry, hazards, occupancy and hostile proximity, then ranked by light, door access and travel distance.

Terrain leveling checks the full edit budget and supply before construction. It removes only authorized bare soil from above, fills supported columns from below and validates the site again before building the shell. There is no rollback of world edits.

The optional loopback HTTP server in `src/dashboard.ts` exposes static files from `dashboard/` and a bounded read-only snapshot. The browser polls once per second. It receives no task inputs, raw results, labels, server address, account, chat or command channel. Stdio remains the sole MCP transport.

## Supply and expansion workflows

- `src/farm.ts` excludes a designated irrigation cell and checks its reach across the field. An empty pit requires a sealed base and sides. The worker confirms its aim and checks the source state after using the bucket. The configured plot reserve also limits automatic consumption.
- `src/blueprint.ts` validates one 5×5 height map, plans supported columns from far to near, rechecks occupancy and verifies the result. A separate explicit north join requires a matching plank perimeter and defers cuts until it is complete.
- `src/cave.ts` visits up to 256 connected standing cells in loaded terrain and returns up to 12 nearby candidates. Each extraction checks the wall again at execution. Search and pathfinding are different checks. A candidate may be unreachable.
- `src/supplies.ts` reads bounded per-dimension inventory goals from world memory. The worker computes current deficits at execution. Inventory routing preflights all grants, keeps reserves and verifies each container transfer. The plan stores desired quantities only. It cannot schedule work at startup.

## Error and verification boundaries

The MCP server reports its own domain errors by code and lets the SDK handle protocol validation. Unknown game errors map to fixed messages. Logs, chat, signs, command text, account identifiers and tokens are excluded from MCP game summaries. Viewing local terrain and inventory is based on server-fed client state. The integration harness separately checks the stock Minecraft server's inventory and world for the release task chain.

Treat results as observations within the current loaded world. Protection plugins, other players and latency can change state between observation and action. The operator controls the permissions profile. There is no server-wide claim-system integration.
