# CraftAgent v0.4.0 verification

Local checks ran on Windows on December 13, 2026 with Node.js 22.22.0, npm 10.9.4 and Eclipse Temurin Java 25.0.4.1.

## Real Minecraft Java integration

The harness started separate loopback-only Mojang Vanilla survival worlds. It used the compiled stdio MCP service for player actions. The console prepared the test sites, crops, materials and animals, disabled natural mob spawning and random ticks, and controlled time, difficulty and hunger. The bot had no operator commands. These are controlled live tests, with no waiting for natural crop growth.

| Server | Wheat | Cow pen | Cabin | Night | Autonomous carrot and pig pen |
| --- | --- | --- | --- | --- | --- |
| Java 1.21.4 | Passed | Passed | Passed | Passed | Passed |
| Java 1.21.11 | Passed | Passed | Passed | Passed | Passed |

- The bot harvested and replanted one ripe wheat plant, left one young plant at age 1 and hoed and planted one grass block. The server confirmed both new plants at age 0. Repeating the task skipped all three plants. Two cows consumed two wheat, a calf appeared, and the console counted three cows.
- Food collection replanted carrots and potatoes. The fixture checked carrot state and inventory gains, applied hunger, then verified automated potato collection and eating. The harness cleared inventory and verified it was empty before starting the oak-to-stone-pickaxe chain. Both pickaxes and the workbench were confirmed by the server.
- Each bot used a stone pickaxe, returned to a saved location, deposited and withdrew a plank through an authorized barrel, and equipped a supplied iron helmet. The dashboard reported the helmet and cleared game state after emergency stop.
- With additional building supplies, the bot removed one mound block and filled five missing foundation blocks across one- and two-block depressions. It built 55 shell blocks. All 75 cells matched the server reference, including the air cells. A repeat placed zero blocks. The bot added an oak door and torch. At midnight it selected the lit cabin over a closer dark shelter, entered and closed the door. It left by day, followed a second player, cancelled another follow job and disconnected on emergency stop.
- A separate player with an empty inventory used opt-in daytime routines. After connection the harness only observed the tasks. The player harvested and replanted three carrots, fed two pigs and observed a piglet. The console checked three age-0 plants and three pigs.

Reproduce with the EULA and version settings in the [README](README.md) and `npm run test:game`. Run once per version. The fixture prints its local log directory.

## Unit, protocol and packaging checks

- Clean installation, strict TypeScript, ESLint and production build passed. npm audit reported zero known vulnerabilities in the resolved dependencies at check time.
- Vitest passed 43 tests in seven files. Coverage was 66.49% of lines and 55.23% of branches. Simulated checks include an unreachable preferred shelter, unsafe sites, area permissions, cancellation, breeding cooldown, no observed birth, pen limits and deeper foundation planning. Vanilla tests run separately.
- Codex CLI 0.177.4 discovered the extracted Skill ZIP and all 39 MCP tools through its app server. The Skill validator passed. Discovery does not measure model decisions.

## Remaining scope

Beetroot, sheep, chickens, multiple breeding cycles, natural growth, hostile encounters, arbitrary terrain, three-block-deep construction, other cabin materials, interruptions during construction, Microsoft login, remote servers and other AI clients were outside the live checks. Cover cannot guarantee safety. A new young animal within sight cannot prove parentage. Existing world edits are not rolled back.
