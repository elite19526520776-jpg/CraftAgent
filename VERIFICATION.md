# CraftAgent v0.2.0 verification

Local checks ran on December 13, 2026 on Windows with Node.js 22.22.0, npm 10.9.4 and Eclipse Temurin Java 25.0.4.1. See GitHub Actions for hosted checks on the relevant commit.

## Real Minecraft Java integration

The harness launched separate loopback-only Mojang Vanilla servers in survival mode. Each run used a fresh save and an empty bot inventory. The server console prepared terrain, oak trees, stone and a barrel. The bot performed the progression actions through the built stdio MCP server. The harness queried server inventory and checked the placed crafting table directly.

| Java version | Logs picked up | Planks crafted | Cobblestone picked up | Stone pickaxes crafted | Cabin cells matching |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1.21.4 | 3 | 12 | 3 | 1 | 75/75 |
| 1.21.11 | 3 | 12 | 4 | 1 | 75/75 |

Both servers confirmed one wooden pickaxe and one stone pickaxe. Pickup targets are minimums. Each bot selected its stone pickaxe to dig an extra stone block, walked to a saved location named 基地, and deposited and withdrew one plank at the authorized barrel.

The separate building test supplied 52 additional oak planks through the fixture console after progression. The bot placed 55 planks. Running the same task again placed zero. A server-side comparison with an independently built reference checked every wall, roof, doorway and interior cell. The bot then walked back through the doorway to 基地, deleted the waypoint, followed another player to three blocks, cancelled a second follow task and disconnected on emergency stop.

Repeat with the EULA and version settings in the README using `npm run test:game`. The fixture prints the local directory containing the logs.

## Unit, protocol and packaging checks

- Clean install, strict TypeScript, ESLint and production build passed. The npm audit reported zero known vulnerabilities in the resolved dependencies at check time.
- Vitest passed 26 tests in six files. Simulations cover building restrictions, interruption, matching partial builds, waypoint isolation, memory write failures, mining tool selection, permissions, tasks, auto-eating, danger, retreat, disconnect and sensitive data handling.
- Unit-only coverage reached 72.18% of lines and 56.52% of branches. The real server runs are separate.
- The Codex Skill validator accepted the frontmatter. The installed Codex CLI 0.177.4 app server discovered the extracted Skill ZIP and all 31 MCP tools. Repeat with `npm run test:codex-mcp`. Client discovery does not measure model decisions.

## Remaining scope

The game tests cover oak construction on a flat prepared site. Other plank variants, uneven terrain, live mid-build interruptions, long-running survival, Microsoft device login and remote servers with claim or anti-cheat plugins remain unverified. Automatic eating and retreat were tested with a simulated adapter. Other AI clients have not been verified.
