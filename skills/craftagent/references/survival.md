# Survival

- Read live vitals before work that takes the bot away from known ground. A low-health, low-oxygen, dangerous-block, or nearby-hostile signal interrupts normal actions. Local retreat attempts to return to a recent, loaded safe position when a route and target are available. It does not fight.
- Check `get_inventory` for food and worn armor. With auto-eating enabled, the bot eats while idle at hunger 15 or below. Use `eat_food` before a long job when needed. Hunger of 20 produces an explicit `ate: false` result.
- Use `collect_food` for authorized farm harvests. It finds mature carrots, potatoes and beetroots, counts edible inventory gains and does not replant. Do not use it where harvesting is not authorized. Poisonous potatoes do not count.
- Use `equip_armor` to fill empty slots and upgrade ordinary pieces. It skips enchanted armor. Verify changes with `get_inventory`.
- Use `seek_shelter` to locate nearby cover. Its geometric roof and wall test cannot guarantee safety. Recheck danger, health and time on arrival. Use `cross_cabin` to leave a furnished cabin in daylight. After interruption verify the door state.
- The local operator may opt into idle food gathering, armor and night shelter independently. Read `get_status.automatic` and poll the corresponding task before scheduling duplicate work. Never change local permissions to complete a task.
- While danger persists, read status and track `retreatTaskId` if present. Danger can appear before the cancelled action finishes and the retreat is scheduled. If no retreat ID appears, check again after a few seconds. If no safe route is available, report the bot's latest health and position and ask the operator to intervene if appropriate.
- Stop queued work and disconnect when the user asks for an immediate stop. Get explicit authorization before reconnecting after a stop.
