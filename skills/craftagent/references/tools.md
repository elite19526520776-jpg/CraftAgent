# Tool contract

Successful calls provide structured `{ok:true,data:{…}}`. CraftAgent errors provide `{ok:false,error:{code,message,details?}}`. The MCP SDK rejects invalid arguments before action dispatch. All coordinates are integer block coordinates `{x,y,z}` in the current dimension. Use Java registry names without the `minecraft:` prefix.

| Tool | Arguments | Result and deadline |
| --- | --- | --- |
| `connect` | `resume?` defaults false | Task with spawned position, dimension and version, 30s |
| `disconnect` | Empty | Immediate disconnect and updated status |
| `get_status` | Empty | Connection phase, active ID, pending count, halt, safety and memory summary |
| `get_position` | Empty | Live XYZ and dimension |
| `get_inventory` | Empty | Inventory totals by item ID and equipped armor |
| `inspect_farm`, `farm_plot` | `origin` at plant height, `crop` (wheat, carrots, potatoes, beetroots), `width?`, `length?` (1–5, default 1), `till?` (default false), `water?` (prepared cell at soil height), `reserve?` (0–64, default 0) | Immediate maturity, dry soil, water status, seed shortfall and supply counts or 240s queued work with tilled, planted, harvested, replanted, skipped and inventoryChange |
| `inspect_pen`, `breed_animals` | `pen` (locally configured name) | Immediate counts, capacity and feed or 60s queued work with fed and newbornObserved |
| `collect_food` | `count?` (1–32, default 1), `radius?` (4–48, default 24), `replant?` (default true) | Mature plants harvested, replanted and net edible gains by item, 120s |
| `equip_armor` | Empty | Changed slots and verified armor, 15s |
| `seek_shelter` | `radius?` (4–24, default 16) | Confirmed covered position, 60s |
| `cross_cabin` | `center`, `direction` (enter or exit) | Final position and door closure, 45s |
| `get_nearby_blocks`, `get_nearby_entities` | `name?`, `center?`, `radius?`, `limit?` | Loaded local results. Radius and result count 1–24, both default 12 |
| `get_surroundings` | Empty | Position, vitals, time, ground, danger and up to six entities |
| `get_health` | Empty | Health, hunger, saturation, oxygen |
| `get_time` | Empty | Day, time of day in ticks, daylight flag |
| `inspect_blueprint`, `build_blueprint` | `center`, `material` (one cabin plank type, bricks or cobblestone), `rows` (five strings of five digits 0–3), `joinNorth?` (default false), `exit?` (north, south, east or west), `requireExit?` (default false) | Immediate cost, cut and exit preview or 240s task reporting placed, removed and verified blocks |
| `survey_cave`, `mine_cave` | `block` (coal, iron, copper, gold, diamond, redstone, lapis, emerald ore variants or stone), `radius?` (3–16, default 10), mining only `count?` (1–8, default 1), `returnToStart?` (default false) | Immediate explored and covered counts plus ≤12 targets or 180s mining task reporting start, mined blocks, collected drops, attempted targets and optional return |
| `set_supply_plan` | `goals` array of {item,count}, up to 6 distinct items, 1–64 each, ≤128 total | Immediately replaces this dimension's list while idle. [] clears it |
| `get_supply_plan`, `run_supply_plan` | Empty for read. Run accepts `radius?` (4–48, default 24) | Immediate goal, have and missing counts or a single 300s procurement pass |
| `sort_inventory` | `routes` array of 1–4 {category,position,keep?} objects. Categories wood, stone, minerals, crops, each at most once. Keep 0–64 per item | 180s task reporting moves and transferred total, ≤12 transfers, ≤64 per item and ≤256 overall |
| `inspect_cabin` | `center` at feet height, `material?` (oak_planks by default, spruce_planks, birch_planks or dark_oak_planks), `furnish?`, `fillGaps?` and `levelTerrain?` (all default false) | Immediate site check with entrance, needed and missing planks, gaps, cuts, door, torch and missingFixtures |
| `save_waypoint` | `name` (1–32 letters, digits, hyphens or underscores), `kind?` (base, mine, resource, default other), `replace?` (default false) | Immediate saved location at the current standing block. 32 labels across dimensions per world |
| `list_waypoints` | Empty | Immediate list for this dimension |
| `delete_waypoint` | `name` | Immediate deleted entry for this dimension |
| `go_to_waypoint` | `name` | Confirmed position at the saved location, 60s. Requires loaded safe terrain within range |
| `move_to` | `position`, `radius?` (0–8, default 1) | Confirmed final position, 45s |
| `follow_player` | `player`, `distance?` (2–8, default 3), `seconds?` (1–120, default 20) | Final position and target distance, duration + 10s |
| `look_at` | `position` | Yaw and pitch, 8s |
| `dig_block` | `position`, `expectedBlock` | Broken block, position and held item ID or null, 30s |
| `place_block` | `item`, `reference`, `face` (top, bottom, north, south, west, east) | Placed block and actual position, 30s |
| `equip_item` | `item`, `slot?` (hand, off-hand, head, torso, legs, feet) | Equipped slot, 10s |
| `craft_item` | `item`, `count?` (1–64 output items, default 1), `craftingTable?` | Actual inventory gain, batches and total, 60s |
| `collect_resource` | `block`, `count` (1–64), `radius?` (4–48, default 24) | Actual pickup count and block count, 150s |
| `eat_food` | `item?` | Food consumed and hunger afterwards, 10s |
| `interact_block` | `position` | Authorized single chest or barrel summary, 25s |
| `deposit_items`, `withdraw_items` | `position`, `item`, `count` (1–64) | Actual transferred count, 30s |
| `start_task` | `task: "starter_tools"`, `oakLogs?` (3–8), `radius?`, `timeoutSeconds?` (15–300), or `task: "sequence"`, `steps`, `timeoutSeconds?` (5–300) | Preset or up to 12 base actions under one task ID. Each step is an object with `action` and that tool's parameters |
| `start_task` (cabin) | `task: "build_cabin"`, same site parameters including `furnish?`, `fillGaps?` and `levelTerrain?` as inspection, `timeoutSeconds?` (15–300, default 180) | Verified shell total, placed, filled, trimmed, door and torch, material, center and entrance |
| `get_task_status`, `cancel_task` | `taskId` | Task record including progress, structured error or result |
| `emergency_stop` | Empty | Immediate control reset, cancellation, disconnect, latch |

Read the ID at `data.task.id` in a queued action response. Deadlines start at submission. Terminal task states are `succeeded`, `failed`, `cancelled`, and `timed_out`. The runtime can also return `queued` and `running`. The session allows one action and up to three pending actions. An unsuccessful sequence may have finished individual steps. Common errors are `NOT_AUTHORIZED`, `OUT_OF_RANGE`, `NOT_FOUND`, `NO_PATH`, `NO_RECIPE`, `ACTION_FAILED`, `DISCONNECTED`, `DANGER`, `BUSY`, `HALTED`, and `TIMEOUT`.
