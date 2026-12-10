# CraftAgent v0.1.0 verification

Local checks ran on Windows on December 10, 2026 with Node.js 22.22.0, npm 10.9.4 and Eclipse Temurin Java 25.0.4.1. The repository workflow covers Node.js 22 and 24 on Windows, macOS and Linux when GitHub Actions runs.

## Real Minecraft Java integration

The harness launched separate loopback-only Mojang Vanilla servers in survival mode. Each run used a fresh save and an empty bot inventory. The server console prepared terrain, trees, stone and a barrel. The bot performed every progression action through the packaged MCP entry point. The harness queried server-authoritative inventory after the sequence and checked the placed crafting table with the server's block check.

| Java version | Oak logs collected | Oak planks crafted | Cobblestone collected | Stone pickaxes crafted | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| 1.21.4 | 3 | 12 | 3 | 1 | Pass |
| 1.21.11 | 4 | 12 | 4 | 1 | Pass |

Both runs confirmed one wooden pickaxe and one stone pickaxe in the server inventory, plus the crafting table in the world. Both also verified exact-coordinate movement, a one-plank deposit and withdrawal through an authorized barrel, following a second connected player to three blocks, cancelling a follow task, and disconnecting the bot with emergency stop. Collection counts are minimum targets. A nearby matching drop can enter inventory before the next collection check.

Run `npm run test:game` for either version using the EULA and version settings in the README. From the development workspace, the final game logs are at `.craftagent/integration-TmroLv/logs/latest.log` and `.craftagent/integration-jcb9z8/logs/latest.log`.

## Unit and protocol tests

- `npm ci`, TypeScript strict check, ESLint and production build completed.
- Vitest passed 17 tests in five files. This includes a simulated game adapter and in-memory MCP client, parameter rules, permissions, action handling, cancellation, automatic eating, danger and retreat, disconnect, secret redaction, and skill package reproducibility.
- Unit-only coverage reported 68.42% lines and 51.91% branches. The Vanilla runs use a separate process and are outside those coverage totals.
- `npm audit --audit-level=low` reported zero known vulnerabilities in the resolved dependency tree at the time of the check.

## Codex client

The installed Codex CLI (0.174.0-alpha.17) discovered the Skill after unpacking its ZIP into a fixture's `.agents/skills`. Its app server started the local stdio MCP server and discovered all 26 tools. Two paper scenarios also checked the Skill's progression and danger-handling instructions. No model turn was used as proof of live Minecraft execution. Run `npm run test:codex-mcp` to repeat discovery.

## Remaining test scope

Microsoft account device login, remote servers with anti-cheat or claim plugins, other AI clients, and hosted macOS/Linux CI were not run here. Automatic eating and retreat were exercised with the simulated game adapter. The live fixture tests the specified task chain and basic storage and following. General long-running survival and automatic house construction remain outside this release's acceptance.
