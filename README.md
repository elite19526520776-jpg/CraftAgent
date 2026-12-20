# CraftAgent

[简体中文](README.zh-CN.md) · [Tool reference](skills/craftagent/references/tools.md) · [Architecture](ARCHITECTURE.md)

CraftAgent connects an AI client to an authorized Minecraft Java Edition world. A portable Agent Skill guides the AI. A local MCP server runs the actual game actions through Mineflayer. CraftAgent uses the model already available in your client and requires no separate chat service or model API key.

- Inspect live health, inventory, time, players, and loaded blocks.
- Tend plots, replant mature crops, and feed animal pairs inside designated pens.
- Preview uneven ground, build 5×5 cabins or height-map layouts, and return to saved waypoints. Mining selects tools locally and can retrace a verified cave route.
- Walk, follow, mine batches of blocks, craft, place permitted blocks, and use designated storage.
- Run the oak-to-stone-pickaxe workflow in one task. Track progress and cancel from the client.
- Let the local engine handle pathfinding, food selection, and basic retreat. Keep an emergency stop available.

## Install

Use Node.js 24 LTS or a recent Node.js 22 LTS with npm. Java 21+ is needed only if you are hosting a test server. Open the source directory and run the setup command.

| Platform | Commands |
| --- | --- |
| Windows PowerShell | `npm run setup`, then `Copy-Item .env.example .env` |
| macOS / Linux | `npm run setup`, then `cp .env.example .env` |

For the prebuilt release, extract `craftagent-0.6.0.tgz` into a dedicated directory, enter the extracted `package/` directory, and run `npm ci --omit=dev`. This uses the included CLI lockfile. Use the extracted directory for the configuration below and start the server with `npm start`.

1. Edit `.env`. Set `CRAFTAGENT_HOST`, `CRAFTAGENT_PORT`, `CRAFTAGENT_VERSION`, `CRAFTAGENT_USERNAME`, and explicitly set `CRAFTAGENT_ALLOW_CONNECT=1` for the approved server. Set `CRAFTAGENT_EDIT_AREAS` to operator-controlled coordinates. Omit edit grants for observation and movement only. For storage, set `CRAFTAGENT_CONTAINERS` to exact approved coordinates.
2. For Microsoft authentication, keep `CRAFTAGENT_AUTH=microsoft`, use the account identifier in `CRAFTAGENT_USERNAME`, and run `npm run auth` from a local terminal. Complete the Microsoft device flow in your browser. The bot must own Minecraft Java and be allowed on the server. End an active session using the same account beforehand if your server disallows duplicate sessions.
3. Install the Skill. Unzip `craftagent-skill-v0.6.0.zip` into `$HOME/.agents/skills` so Codex sees `$HOME/.agents/skills/craftagent/SKILL.md`. Or copy `skills/craftagent` there. To scope it to one project, use that project's `.agents/skills/` directory. The Skill supplies guidance. The separately built MCP process supplies game connectivity.
4. Merge [examples/codex.config.toml](examples/codex.config.toml) into `~/.codex/config.toml`. Set the two absolute paths. Use an absolute Node executable path if Codex cannot resolve `node`. Open a fresh local Codex session, confirm the MCP entry with `codex mcp list`, and select `$craftagent`. Use [the current Codex installation guide](https://learn.chatgpt.com/docs/build-skills) and [stdio configuration reference](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
5. Ask Codex to enter your configured world. Verify `get_status` reports `connected`. The bot joins on an explicit request and does not reconnect by itself.

The one-command foreground launch is `npm start` after setup. From any directory, use the repository's absolute `scripts/start.ps1` on Windows or `sh /absolute/path/CraftAgent/scripts/start.sh` on macOS/Linux. The process waits for MCP JSON-RPC over stdio. Codex ordinarily starts this process itself.

## Natural language examples

- “Use $craftagent to join my Minecraft world and tell me what is nearby.”
- “Gather 20 oak logs in the authorized area. Report how many landed in your inventory.”
- “Start from oak and make a stone pickaxe. Confirm it is in your inventory.”
- “Follow the player Alex for 30 seconds, then tell me where you stopped.”
- “Put five oak planks into my designated chest at the coordinates I configured.”
- “Emergency stop.”

## Survival and monitoring in v0.6.0

Enable only the idle behaviors you want. All four options below default to zero. Keep the profile private and restart the MCP process after editing it.

```dotenv
CRAFTAGENT_AUTO_FOOD=1
CRAFTAGENT_AUTO_ARMOR=1
CRAFTAGENT_AUTO_SHELTER=1
CRAFTAGENT_DASHBOARD_PORT=8787
```

- “Harvest five edible items from my approved farm and check the inventory.” `collect_food` looks for mature carrots, potatoes and beetroots in edit areas. It replants by default and counts net gains. Use `replant: false` only for an intentional one-way harvest. Automatic gathering runs in the Overworld during daylight at hunger 15 or below with no suitable food, at most once per minute and up to three consecutive failures. Auto-eating is controlled separately.
- “Put on my best available plain armor.” `equip_armor` picks higher material tiers, preserves enchanted and special worn pieces and skips enchanted candidates.
- “Find shelter for the night.” `seek_shelter` checks for a 3×3 roof, three sides and standing room. Night mode rechecks cover every 15 seconds while idle in the Overworld, within 16 blocks and three vertical levels either way. It avoids nearby hazards, other players at the target and visible hostiles, favors light and usable doors, and tries up to three sites. After three failed searches or cancellation it stops until daylight. Active jobs keep their turn. Check danger on arrival. Cover cannot guarantee safety.
- Visit [the local dashboard](http://127.0.0.1:8787/) while the MCP server runs. The bilingual read-only page refreshes each second. It displays position, time, vitals, threats, inventory, armor and eight recent jobs. The landscape illustrates the day/night cycle. The dashboard has no login and is accessible to other local processes. Keep it on a trusted computer and do not forward the port.

## Irrigation, expansion, cave return and supply runs

CraftAgent v0.6.0 exposes 47 MCP tools. The [tool contract](skills/craftagent/references/tools.md) covers their arguments and deadlines.

**“Expand this wheat field to 5×5, irrigate it and keep four seeds.”** Preview with `inspect_farm` and run `farm_plot` with the same parameters. For a fresh field prepare a hoe, 28 seeds, a filled water bucket and a one-cell pit with a solid bottom and four solid sides. Grant edits at soil and crop height. Adjust the sample coordinates to your world.

```json
{"origin":{"x":1,"y":64,"z":2},"width":5,"length":5,"crop":"wheat","till":true,"water":{"x":3,"y":63,"z":4},"reserve":4}
```

The center water cell is excluded from planting, leaving 24 crops. Water may also be outside the rectangle. Each plant must be within four blocks horizontally along both axes. The task confirms a source block. The server updates soil moisture on later ticks. Omit `water` to leave irrigation unchanged. An unattended plot's reserve also applies to eating, breeding and bulk sorting. Direct transfers still follow explicit quantities.

**“Extend my pen south without opening it until the new walls are finished.”** Preview the proposed cuts with `inspect_blueprint` first. Use the same settings for `build_blueprint`. This example assumes an existing two-high, five-wide north divider made of matching planks. Verify the adjoining enclosure and an exit route before starting.

```json
{"center":{"x":10,"y":64,"z":10},"material":"oak_planks","rows":["22022","20002","20002","20002","22222"],"joinNorth":true}
```

For custom layouts omit `joinNorth`. Five rows run north to south. Each digit from west to east specifies height 0–3 above a supported floor. Keep the center at zero. Set `exit` to a preferred side and `requireExit: true` when a build must have an opening. `inspect_blueprint` reports candidates and warns about enclosed layouts. The worker skips matching blocks and accepts up to 48 blocks. Pen grants never expand automatically.

**“Survey this cave entrance and mine two exposed copper blocks, then come back.”** `survey_cave` and `mine_cave` support coal, iron, copper, gold, diamond, redstone, lapis, emerald and stone. `mine_cave` checks nearby risks and targets a supported wall under rock cover. Set `returnToStart: true` to retrace the verified route after collection. The scan can also match artificial tunnels. A long route from a narrow recess can still time out.

**“Keep 12 oak logs and 16 cobblestone, then put surplus wood in the barrel and minerals in the chest.”** Read `get_supply_plan`, then replace the list with `set_supply_plan` and run `run_supply_plan`. Only shortages are gathered. Targets persist per world and dimension. Each run is explicit. An empty list clears them. `sort_inventory` accepts up to four routes to authorized single chests or barrels. It keeps the largest applicable reserve per item. Check the results after partial runs.

```json
{"goals":[{"item":"oak_log","count":12},{"item":"cobblestone","count":16}]}
```

```json
{"routes":[{"category":"wood","position":{"x":0,"y":64,"z":4}},{"category":"minerals","position":{"x":2,"y":64,"z":4},"keep":1}]}
```

## Farming and breeding

- “Tend the 3×2 wheat patch starting at (1,64,2). Hoe empty dirt and replant after harvest.” Use `inspect_farm` and `farm_plot` with the same parameters. The origin is the plant block. Width extends east (+X), length south (+Z), both 1–5. Provide edit permission for plants and soil, seeds and a hoe for `till: true`. Choose a single crop per plot from wheat, carrots, potatoes and beetroots. Work stops if seedlings cannot be replaced. Reinspect after interruptions.
- “Check dairy and breed one pair if there is space.” `inspect_pen` and `breed_animals` take a local pen name. The operator must control the whole sphere. Use an enclosed single-species pen. Cows and sheep use wheat, pigs use carrots and chickens use wheat seeds. The routine checks feed consumption and waits up to 12 seconds to observe a new baby near the pair. A 315-second local cooldown applies from feeding. Adults may still be ineligible.

Optional unattended operation uses the following local settings. Replace the coordinates before enabling them. Set `auto` to false for manual-only animal care. Omit the plot to disable periodic farming. Keep the edit grant narrow.

```dotenv
CRAFTAGENT_AUTO_PLOT='{"dimension":"overworld","origin":{"x":1,"y":64,"z":2},"width":3,"length":2,"crop":"wheat","till":true}'
CRAFTAGENT_PENS='[{"name":"dairy","dimension":"overworld","center":{"x":8,"y":64,"z":4},"radius":4,"species":"cow","limit":6,"auto":true}]'
```

In daylight an idle bot in the Overworld checks nearby configured sites within 24 blocks, at most once a minute per site. Three consecutive failures suspend that routine for the session. Track task IDs under `get_status` → `automatic` → `farm` or `breed_dairy`. Up to eight pens are supported. Counts include visible young within the radius and cannot guarantee a population limit for unloaded or escaped animals.

## Cabins and waypoints

[Download the MCP package and Skill together](https://github.com/elite19526520776-jpg/CraftAgent/releases/tag/v0.6.0). When upgrading, preserve your environment file and world ID, update the paths in your MCP configuration, and restart the client.

- “Remember this spot as home. Once the cabin is built, walk back here.”
- “Check the approved flat site centered at my feet. If I have enough oak planks, build a cabin.”

Use `inspect_cabin` with the integer center at standing height. The site needs a flat 5×5 grass block, dirt, stone, cobblestone, brick, stone brick or supported plank floor, three clear layers and a walkable exit to the south (+Z). The entire volume must be editable. One `start_task` with `task: "build_cabin"` builds the walls and flat roof from 55 matching oak, spruce, birch or dark oak planks. Existing matching blocks count toward completion. The default shell leaves the entrance open.

For a furnished cabin, set `furnish: true` in both inspection and construction. Supply a matching door and one torch in addition to the shell materials. This also upgrades an existing matching shell. Use `cross_cabin` to enter or exit and close the door. `fillGaps: true` spends one extra plank per supported, editable one-block depression. For uneven sites explicitly enable `levelTerrain: true` during inspection and building. Review `cuts` and `gaps` first. This can trim up to two bare dirt or grass blocks per column and fill supported holes up to three blocks deep including the exit, with a combined limit of 32 terrain edits. Liquids, other obstructions and inaccessible edges can stop work.

Save up to 32 named locations per world. Return requires a loaded, safe standing block in the same dimension and activity radius. Changing a label needs explicit replacement. See [building guidance](skills/craftagent/references/building.md).

## Local Vanilla server

Use the [official Java server download](https://www.minecraft.net/en-us/download/server) or the pinned links in [test-game.mjs](scripts/test-game.mjs). Put the corresponding server JAR in its own directory. Read and accept the [Minecraft EULA](https://aka.ms/MinecraftEULA) before creating an `eula.txt` containing `eula=true`. Run `java -Xms256M -Xmx1024M -jar server.jar nogui`.

For a dedicated offline test, set these values in the server's `server.properties` and restart the server.

```properties
server-ip=127.0.0.1
server-port=25565
online-mode=false
enforce-secure-profile=false
gamemode=survival
spawn-protection=0
```

In CraftAgent's `.env` use `CRAFTAGENT_HOST=127.0.0.1`, `CRAFTAGENT_AUTH=offline`, `CRAFTAGENT_LOCAL_TEST=1`, `CRAFTAGENT_ALLOW_CONNECT=1`, a distinct `CRAFTAGENT_USERNAME=CraftAgent`, and the exact Java version. Find spawn coordinates and set the editable area around your test resources. Use survival mode and make sure the bot can reach oak, exposed stone, and a clear place for the crafting table. Keep the offline server bound to loopback.

## Compatibility

| Component | Scope |
| --- | --- |
| Minecraft Java | Configured versions 1.21.4 and 1.21.11. See [verification](VERIFICATION.md) for each real-server run |
| Server types | Vanilla is the release test target. Paper, Fabric, Forge, proxies, Realms and Bedrock are outside the tested target |
| Codex | Local Skill and stdio MCP. See [verification](VERIFICATION.md) for the tested client operations |
| Other AI clients | Use a client with Agent Skills and local MCP support. Platform integration remains unverified |
| OS | Source setup supports Windows, macOS and Linux. See CI for the configured matrix and verification for actual runs |

The lockfile pins the runtime stack. The official [Mineflayer tested version list](https://github.com/PrismarineJS/mineflayer/blob/master/lib/version.js), [pathfinder API](https://github.com/PrismarineJS/mineflayer-pathfinder), [Minecraft Data](https://github.com/PrismarineJS/minecraft-data), [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/), and [Agent Skills specification](https://agentskills.io/specification) were used to define the release scope.

## Architecture and limits

```text
Agent Skill → local stdio MCP → controller → serialized Task Engine → Mineflayer
                                     ├─ Safety monitor
                                     └─ per-world progress, safe position and waypoints
```

Scans cover loaded chunks, and work is bounded around the spawn position for the current session. Pathfinder uses existing routes and does not dig or build its own bridge. Collection supports the built-in material allowlist and counts observed matching drops in inventory. Non-interruptible inventory transactions can cause a disconnect on cancellation. Game changes already committed remain in the world. Retreat uses recent safe positions and is best-effort. Auto-eating uses food already in the inventory while idle. Blueprint construction is limited to a single material and supported columns. See [architecture](ARCHITECTURE.md) and [roadmap](ROADMAP.md).

## Testing and release

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run release:local
```

The unit suite covers policy, scheduling, game adapters and MCP without a Minecraft server. `npm run test:codex-mcp` requires the Codex CLI and tests local discovery. `npm run test:game` launches a fresh Mojang Vanilla server, checks the downloaded JAR against its pinned hash and runs through stdio. The bot makes tools from an empty inventory. After that check, the fixture supplies the additional planks needed for a separate cabin test. Read the EULA before running.

```powershell
$env:CRAFTAGENT_TEST_ACCEPT_EULA = "1"
$env:CRAFTAGENT_TEST_VERSION = "1.21.4"
npm run test:game
```

```sh
CRAFTAGENT_TEST_ACCEPT_EULA=1 CRAFTAGENT_TEST_VERSION=1.21.11 npm run test:game
```

Optionally set `CRAFTAGENT_TEST_EULA_FILE` to an existing accepted EULA file and `CRAFTAGENT_TEST_JAR` to a local official JAR. The harness uses a fresh ephemeral localhost port and leaves the stopped fixture under `.craftagent/` for inspection. See [verification](VERIFICATION.md), [contributing](CONTRIBUTING.md), and [security](SECURITY.md). CraftAgent is [MIT licensed](LICENSE).
