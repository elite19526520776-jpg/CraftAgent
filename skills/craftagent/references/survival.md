# Survival

- Read live vitals before work that takes the bot away from known ground. A low-health, low-oxygen, dangerous-block, or nearby-hostile signal interrupts normal actions. Local retreat attempts to return to a recent, loaded safe position when a route and target are available. It does not fight.
- With auto-eating enabled, the bot attempts to eat safe food from its inventory while idle at hunger 15 or below. Use `eat_food` before a long job when needed. Hunger of 20 produces an explicit `ate: false` result. Food gathering requires a separate plan.
- While danger persists, read status and track `retreatTaskId` if present. Danger can appear before the cancelled action finishes and the retreat is scheduled. If no retreat ID appears, check again after a few seconds. If no safe route is available, report the bot's latest health and position and ask the operator to intervene if appropriate.
- Stop queued work and disconnect when the user asks for an immediate stop. Get explicit authorization before reconnecting after a stop.
