# Changelog

## 0.3.0

- Add mature crop gathering, plain armor upgrades, shelter search and authorized door crossing. Four new tools bring the MCP total to 35.
- Add independent idle food, armor and nighttime options. Keep them disabled by default. Detect nearby slimes and magma cubes.
- Extend the cabin preset with an optional matching door, torch and shallow gap filling. Existing open-shell plans still work.
- Add an optional bilingual, read-only loopback dashboard for live vitals, inventory, equipment and task history.
- Update the Skill, bilingual guides, unit tests and Vanilla server fixture. Keep the same world ID when upgrading.

## 0.2.0

- Build a 5×5 cabin with one local task. Inspect ground, permissions, clearance and plank shortfall first. Reuse matching shell blocks and verify the finished structure.
- Save, list, revisit and delete named locations in the current dimension. Existing v0.1.0 world files load without migration. Damaged files are preserved.
- Select faster eligible harvesting tools, including a normal pickaxe when gathering cobblestone from stone.
- Add five MCP tools (31 total), updated bilingual setup and Skill guidance, and server-side comparisons for all 75 cabin cells.
- Upgrade the MCP package and Skill together. Keep the existing environment file and world ID. The cabin has an open doorway and requires prepared ground and materials.

## 0.1.0

- Local stdio MCP server with 26 game, observation, and task tools.
- Authorized Minecraft Java connections, Microsoft device-auth flow, and loopback-only offline test mode.
- Deterministic starter workflow from harvested oak logs to a stone pickaxe. Bounded action sequences, movement, following, inventory, and permitted storage.
- Task cancellation, deadlines, emergency latch, hazard monitoring, automatic food consumption, and local world progress.
- Agent Skill with Codex metadata, independent ZIP, bilingual docs, cross-platform CI and Mojang Vanilla test fixture.
