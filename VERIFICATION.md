# CraftAgent v0.3.0 verification

Local checks ran on Windows on December 13, 2026 with Node.js 22.22.0, npm 10.9.4 and Eclipse Temurin Java 25.0.4.1.

## Real Minecraft Java integration

The harness launched two fresh loopback-only Mojang Vanilla survival worlds. The built stdio server performed game actions. The server console prepared terrain, crops, oak, stone and a barrel, disabled natural mob spawning and temporarily applied hunger in normal difficulty. The fixture cleared remaining food before the starter tool chain and checked that the inventory was empty.

| Java version | Carrots | Potatoes | Hunger before → after eating | Logs | Planks crafted | Cobblestone | Cabin cells matching |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1.21.4 | 4 | 3 | 15 → 16 | 3 | 12 | 4 | 75/75 |
| 1.21.11 | 4 | 3 | 15 → 16 | 3 | 12 | 3 | 75/75 |

Both servers confirmed the immature carrot plant remained, the mature plant was removed, and the bot acquired a wooden pickaxe, stone pickaxe and workbench. Automatic jobs harvested potatoes when hungry, ate one and equipped a supplied iron helmet. The harness checked the helmet on the server and in the dashboard snapshot. Each bot used the stone pickaxe, walked to a saved location and deposited and withdrew one plank at the authorized barrel.

The fixture supplied 53 additional planks, one door and one torch after progression. Each bot filled a one-block gap, built the 55-block shell, repeated it without adding blocks, and upgraded it with a door and torch. The harness compared the shell to an independent server-side reference including the air cells. It checked the torch and door on the server. After returning to base, the bot automatically found the cabin at midnight, entered and closed the door. It exited by day, followed a second player, cancelled a second follow job, and disconnected on emergency stop. The dashboard stopped returning live game data.

Repeat with the EULA and version settings in the README using npm run test:game. The fixture prints its local log directory.

## Unit, protocol and packaging checks

- Clean installation, strict TypeScript, ESLint and production build passed. The npm audit reported zero known vulnerabilities in the resolved dependencies at check time.
- Vitest passed 34 tests in seven files. The suite includes simulated game operations, authorization, cancellation, secret protection, armor, food, cover, building, memory and dashboard access controls. Unit coverage was 65.06% of lines and 51.90% of branches. Vanilla tests run separately.
- Codex CLI 0.177.4 discovered the extracted Skill ZIP and all 35 MCP tools via its app server. The Skill validator passed. Client discovery does not measure model decisions.
- Chrome headless checked the disconnected dashboard, a simulated populated view, language toggle, and desktop and mobile layouts at 1240 and 375 CSS pixels. The Vanilla tests separately exercised the live HTTP endpoint.

## Remaining scope

The live tests used prepared oak construction sites, a single shallow gap, a matching door and a single torch. Other materials, irregular slopes, live mid-build interruption, full armor sets, beetroot harvests, hostile encounters, Microsoft account login, remote servers and other AI clients remain outside the verified scope. Retreat was checked with a simulated adapter. A roof and three sides do not guarantee safety.
