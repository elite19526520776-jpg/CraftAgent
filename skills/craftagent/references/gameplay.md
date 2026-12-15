# Gameplay

## Material targets and cave mining

- Read `get_supply_plan` first. Set persistent targets only on request. Preserve unrelated targets unless the operator asks to remove them. Use oak_log, spruce_log, birch_log, cobblestone, dirt or sand. A cobblestone goal requires a pickaxe and collectible stone. `run_supply_plan` gathers current deficits once. It never resumes automatically. Read the plan again after a failure.
- Before entering a cave, check vitals, food, tools and threats. Save an authorized return waypoint at a safe entrance if requested. Use `survey_cave` near the entrance. It estimates candidate walls from loaded cells under rock cover. The scan can also match artificial tunnels. Never assume ownership from geometry.
- Mine a small batch with `mine_cave`. Use a suitable ordinary pickaxe. Compare mined blocks with actual drops and read position and danger afterwards. The worker can stop inside the tunnel. Reassess the route before returning. In a narrow tunnel, use a short move back to the reported `start` when safe, then navigate outdoors to the base waypoint. If a path times out, read the current position before retrying. On hazard, allow the safety monitor to act and stop requesting mining.

## Gathering, crafting and following

- Use exact Java registry IDs such as `oak_log`, `oak_planks`, `stick`, `crafting_table`, `wooden_pickaxe`, `stone`, `cobblestone`, and `stone_pickaxe`. For mining cobblestone from exposed stone, pass `block: "stone"`.
- The `starter_tools` preset gathers three oak logs by default, crafts twelve planks, four sticks and a crafting table, places the table in an editable position, crafts and equips a wooden pickaxe, collects three cobblestone, and crafts a stone pickaxe. It needs accessible oak, exposed stone, and one free placement position.
- For a custom plan, compare ingredients and desired output using `get_inventory`. Turn oak logs into planks, turn two planks into four sticks, and turn four planks into a table. A wooden pickaxe needs three planks and two sticks. A stone pickaxe needs three cobblestone and two sticks. Pass the actual table coordinates for both pickaxes.
- Use bounded scans to find blocks in loaded chunks. If a resource is absent, inspect the surroundings and pick a reachable vantage point inside the authorized range. The local pathfinder avoids path-driven block edits.
- For following, identify the player from a trusted user request, ensure the player is visible, then submit `follow_player`. The task ends after its requested duration or when the player leaves the loaded area or permitted range. Check the terminal distance before claiming arrival.
