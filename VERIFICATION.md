# CraftAgent v0.6.0 verification

Local checks ran on Windows on December 20, 2026 with Node.js 22.22.0, npm 10.9.4 and Eclipse Temurin Java 25.0.4.1.

## Real Minecraft Java integration

The harness started separate loopback-only Mojang Vanilla survival worlds. It used the compiled stdio MCP service for player actions. The console prepared the test sites, crops, materials and animals, disabled natural mob spawning and random ticks, and controlled time, difficulty and hunger. The bot had no operator commands. These are controlled live tests, with no waiting for natural crop growth.

| Server | Irrigation and expansion | Breeding (4 species) | Cave and stock targets | Sorting | Blueprint and cabin |
| --- | --- | --- | --- | --- | --- |
| Java 1.21.4 | Passed | Passed | Passed | Passed | Passed |
| Java 1.21.11 | Passed | Passed | Passed | Passed | Passed |

- The bot used a water bucket on an approved empty pit beside a wheat field. A second farm pass found the source and skipped placement. A separate 5×1 beetroot plot included its own central pit. The bot irrigated it, harvested and replanted the ripe beetroot, and hoed and planted the other three soil cells. The console verified both water sources and all four age-0 beetroot plants. Soil hydration over time was outside this test.
- The bot harvested and replanted one ripe wheat plant, left one young plant at age 1 and hoed and planted one grass block. The server confirmed both new plants at age 0. Repeating the task skipped all three plants. Two cows consumed two wheat, a calf appeared, and the console counted three cows.
- Food collection replanted carrots and potatoes. The fixture checked carrot state and inventory gains, applied hunger, then verified automated potato collection and eating. The harness cleared inventory and verified it was empty before starting the oak-to-stone-pickaxe chain. Both pickaxes and the workbench were confirmed by the server.
- Each bot used a stone pickaxe, returned to a saved location, deposited and withdrew a plank through an authorized barrel, and equipped a supplied iron helmet. The dashboard reported the helmet and cleared game state after emergency stop.
- In a prepared, rock-covered passage the bot surveyed the wall, walked to three exposed coal ore blocks, mined them with a pickaxe and picked up three coal. The console checked the central block disappeared. A separate supply target caused the bot to collect one birch log. After providing two extra birch logs the fixture verified that sorting kept one and routed two to the barrel. The bot deposited three coal in a single chest. Server-side checks confirmed both destinations.
- An earlier run missed a drop in a one-block recess. The pickup routine now approaches the edge and makes one bounded attempt to recover a displaced drop. A separate Java 1.21.11 run completed six consecutive three-block batches in the prepared passage and collected 18 coal. Drops can still be lost. Success requires a measured inventory gain.
- The v0.6 fixture requested `returnToStart: true`. Both servers mined three coal blocks, measured three inventory drops and returned to the recorded entrance before the next waypoint route. This bounded return is not a guarantee for an unloaded or changed route.
- With additional building supplies, the bot removed one mound block and filled five missing foundation blocks across one- and two-block depressions. It built 55 shell blocks. All 75 cells matched the server reference, including the air cells. A repeat placed zero blocks. The bot added an oak door and torch. At midnight it selected the lit cabin over a closer dark shelter, entered and closed the door. It left by day, followed a second player, cancelled another follow job and disconnected on emergency stop.
- A separate player with an empty inventory used opt-in daytime routines. After connection the harness only observed the tasks. The player harvested and replanted three carrots, fed two pigs and observed a piglet. The console checked three age-0 plants and three pigs.

- A third player built an extension to a prepared plank enclosure. It placed 22 blocks, opened a two-block divider and verified 30 matching perimeter blocks. The new `exit: north, requireExit: true` preview reported the divider exit before construction. A repeat changed nothing. Sheep and chicken breeding each consumed two feed items and produced an observed baby, with three animals of each species counted by the server.

Reproduce with the EULA and version settings in the [README](README.md) and `npm run test:game`. Run once per version. The fixture prints its local log directory.

## Unit, protocol and packaging checks

- Clean installation, strict TypeScript, ESLint and production build passed. npm audit reported zero known vulnerabilities in the resolved dependencies at check time.
- Vitest passed 54 tests in eight files. Coverage was 67.35% of lines and 56.63% of branches. Simulated checks include normalized v0.6 cave and blueprint inputs, an unreachable preferred shelter, unsafe sites, area permissions, cancellation, breeding cooldown, no observed birth, pen limits and deeper foundation planning. Vanilla tests run separately.
- The Codex MCP discovery command was attempted, but the installed Windows Codex CLI wrapper could not load its missing optional native component `@openai/codex-win32-x64`, so it timed out during `initialize`. This is an environment installation issue and is recorded as unverified for this release. The ZIP was generated and its contents passed the existing Skill packaging checks.

## Remaining scope

Natural caves, live copper, gold, diamond, redstone, lapis and emerald extraction, unattended multi-cycle farming, natural growth, hostile encounters, arbitrary terrain, three-block-deep construction, other cabin materials, interruptions during construction, Microsoft login, remote servers and other AI clients were outside the live checks. Supply plan persistence after reopening the world file and a 5×5 plot with internal water were checked by unit tests. Cover cannot guarantee safety. A new young animal within sight cannot prove parentage. Existing world edits are not rolled back.
