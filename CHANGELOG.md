# Changelog

## 0.6.0

- 新增洞穴矿物覆盖与安全返程。`survey_cave` 和 `mine_cave` 支持煤、铁、铜、金、钻石、红石、青金石、绿宝石及石头，`returnToStart` 会在采集后沿验证过的站立点返回起点。
- 蓝图预检现在报告出口候选坐标、首选出口和封闭风险。设置 `requireExit: true` 可在施工前拒绝没有指定出口的布局。
- 保持 47 个 MCP 工具和现有权限边界，升级不需要迁移世界记忆或环境变量。
- Unit、Codex MCP 和 Vanilla Java 1.21.4、1.21.11 集成回归通过后发布。详细结果见 [验证报告](VERIFICATION.md)。

## 0.5.0

- 新增农田灌溉、种子储备、扩种与牧场扩建、单材料高度图蓝图、洞内勘察采矿、物资目标和分类入库。配套 Skill 可使用 47 个 MCP 工具。
- Use an authorized, contained water cell and a water bucket to irrigate a field. Expand by setting the new rectangle and enabling tilling. Preserve a configurable planting reserve.
- Preview and build 5×5 single-material height maps. The optional pen extension closes its new perimeter before opening a matching plank divider.
- Survey connected loaded ground under rock cover. Mine small batches of exposed coal, iron or stone with a suitable tool. The job can end inside a tunnel.
- Save bounded material targets per world and dimension. Run procurement explicitly and sort surplus into approved single chests and barrels.
- Verified on local Vanilla Java 1.21.4 and 1.21.11 survival servers. See the [test report](https://github.com/elite19526520776-jpg/CraftAgent/blob/v0.5.0/VERIFICATION.md) and [中文安装与升级](https://github.com/elite19526520776-jpg/CraftAgent/blob/v0.5.0/README.zh-CN.md).
- Keep your private environment file and world ID. Extract the MCP package, run `npm ci --omit=dev` inside `package/`, replace the Skill directory, update any changed paths and restart your client.

## 0.4.0

- 新增自动巡田、收获后补种和畜栏养殖。木屋支持有限挖填整地，夜间避险会比较照明、木门和附近威胁，并定时复查。
- Add `inspect_farm`, `farm_plot`, `inspect_pen` and `breed_animals` for a total of 39 MCP tools. Use the updated Skill with the matching MCP package.
- Tend wheat, carrots, potatoes and beetroots in plots up to 5×5. **Behavior change** — `collect_food` now replants by default and counts net edible gains. Set `replant: false` for harvest only.
- Configure optional daytime care with `CRAFTAGENT_AUTO_PLOT` and `CRAFTAGENT_PENS`. Breeding requires an explicit local pen grant and checks capacity, feed use and a newly observed young animal. Unattended care is off by default.
- Preview `cuts` and `gaps` before enabling `levelTerrain` for the cabin task. Limit grading to 32 edits. Night shelter selection checks light, usable doors, hazards, nearby hostiles and occupancy.
- Tested in isolated Mojang Vanilla Java 1.21.4 and 1.21.11 survival worlds on Windows. See [verification details](https://github.com/elite19526520776-jpg/CraftAgent/blob/v0.4.0/VERIFICATION.md) and [中文安装与升级](https://github.com/elite19526520776-jpg/CraftAgent/blob/v0.4.0/README.zh-CN.md).
- Keep your world ID and private environment file when upgrading. Install the MCP package with `npm ci --omit=dev` in the extracted package directory, replace the Skill folder and restart your client.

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
