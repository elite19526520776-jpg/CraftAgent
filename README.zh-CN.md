# CraftAgent

[English](README.md) · [工具参数与返回值](skills/craftagent/references/tools.md) · [架构](ARCHITECTURE.md)

CraftAgent 让你的 AI 在获准进入的 Minecraft Java 版世界里观察、寻路、采集、合成和执行任务。Skill 指导模型决策，本地 MCP 服务通过 Mineflayer 操作真实游戏。使用客户端已有的模型，无需额外部署聊天系统或配置模型 API Key。

## 安装并连接

1. 安装 Node.js 24 LTS 或较新的 Node.js 22 LTS。在 CraftAgent 源码目录运行 `npm run setup`。Windows PowerShell 执行 `Copy-Item .env.example .env`，macOS 和 Linux 执行 `cp .env.example .env`。
2. 编辑 `.env`，填写 `CRAFTAGENT_HOST`、`CRAFTAGENT_PORT`、`CRAFTAGENT_VERSION` 和 `CRAFTAGENT_USERNAME`。确认服务器允许该机器人后，设 `CRAFTAGENT_ALLOW_CONNECT=1`。修改方块需填写 `CRAFTAGENT_EDIT_AREAS`，箱桶操作需填写 `CRAFTAGENT_CONTAINERS`。见下方配置说明。
3. 正版认证使用 `CRAFTAGENT_AUTH=microsoft`，在本机终端运行 `npm run auth`，在微软网页输入临时设备码。账号需拥有 Java 版并有服务器准入权限。设备码、账号凭证和令牌请留在本机登录流程中。
4. 把 `craftagent-skill-v0.6.0.zip` 解压到 `$HOME/.agents/skills/`，确保最终路径是 `$HOME/.agents/skills/craftagent/SKILL.md`。也可以直接复制源码目录 `skills/craftagent`。仅在当前项目使用时，放在项目的 `.agents/skills/`。安装 Skill 只会提供操作指引，游戏连接由 MCP 进程建立。[Codex Skill 安装说明](https://learn.chatgpt.com/docs/build-skills)
5. 把 [MCP 配置样例](examples/codex.config.toml) 合并到 `~/.codex/config.toml`。将脚本路径与 `cwd` 改为本机绝对路径。Windows 可使用 `C:/Projects/CraftAgent` 格式。Node 未加入 Codex 的 PATH 时填写 Node 可执行文件的绝对路径。[Codex MCP 配置说明](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
6. 新建 Codex 本机会话，用 `codex mcp list` 检查注册，并输入「用 $craftagent 进入我配置的 Minecraft 世界，看看周围有什么」。连接任务成功后，`get_status` 会报告 `connected`。

使用预编译包时，把 `craftagent-0.6.0.tgz` 解压到独立目录，进入解压后的 `package/`，运行 `npm ci --omit=dev` 以使用包内锁文件。将该目录用作上面的配置与 MCP 工作目录。

需要在本机前台启动 MCP 时，在源码目录运行 `npm start`，或者调用 Windows 的 `scripts/start.ps1` 与 macOS/Linux 的 `sh scripts/start.sh`。进程通过 stdio 等候 MCP 请求。Codex 正常使用时会直接启动它。

## v0.6.0 自动生存与实时监控

按需把以下开关加入 `.env`，重启 MCP 服务后生效。四项默认均为 0。

```dotenv
CRAFTAGENT_AUTO_FOOD=1
CRAFTAGENT_AUTO_ARMOR=1
CRAFTAGENT_AUTO_SHELTER=1
CRAFTAGENT_DASHBOARD_PORT=8787
```

- 「去我授权的农田收集 5 份食物。」支持成熟的胡萝卜、马铃薯和甜菜，默认补种，按补种后背包净增量计数。仅在明确要收完留空时设置 `replant: false`。开启自动采食后，主世界白天空闲时，饱食度不超过 15 且没有合适食物就会在 16 格内寻找作物。每分钟至多尝试一次，连续失败三次后停止。吃东西由 `CRAFTAGENT_AUTO_EAT` 独立控制。
- 「把背包里更好的普通护甲穿上。」按材质等级选择，保留已穿戴的特殊装备和附魔护甲，跳过附魔候选物。
- 「天黑了，找个地方躲起来。」主世界夜间每 15 秒空闲复查一次，在 16 格、上下各 3 格内寻找有 3×3 屋顶和三面遮挡的落脚点。避开危险方块、其他玩家占用的位置和附近有敌对生物的地点，优先选亮处和可操作的木门。每轮最多试三处，连续三轮失败或取消后当晚暂停。不会打断进行中的任务。遮蔽物不能保证安全。
- MCP 运行期间访问[本机监控面板](http://127.0.0.1:8787/)。中英文面板每秒刷新坐标、游戏时间、生命、饱食度、氧气、危险、背包、装备和最近 8 个任务。顶部像素风景随昼夜变化。面板只读，无登录验证，同机进程可以读取数据，请勿转发端口。

## v0.6.0 的几个常用任务

新版提供 47 个 MCP 工具。下面的坐标仅供示例，请按授权场地调整。[工具参数与超时](skills/craftagent/references/tools.md)

**「把麦田扩到 5×5，给中央水坑灌水，留下 4 粒种子。」** 先用 `inspect_farm` 预检，再用相同参数调用 `farm_plot`。从空地开始，请准备锄头、28 粒种子、一桶水和四周及底部封闭的单格空坑，授权作物层和土壤层。

```json
{"origin":{"x":1,"y":64,"z":2},"width":5,"length":5,"crop":"wheat","till":true,"water":{"x":3,"y":63,"z":4},"reserve":4}
```

中央水坑不播种，实际种 24 格。水坑也可在田外，每格作物与水源的 X 和 Z 轴距离均不能超过 4 格。程序确认水源方块后，土壤湿度由服务端后续更新。省略 `water` 即保持现状。自动农田的 `reserve` 也会限制进食、喂养和分类入库，直接存取仍按指定数量执行。

**「向南扩建牧场，先围好新区域，再打通隔墙。」** 用 `inspect_blueprint` 预览，核对拆除位置后用相同参数执行 `build_blueprint`。示例要求北侧已有 5 格宽、2 格高的同材质木板隔墙。动工前请确认原牧场封闭并留好出路。

```json
{"center":{"x":10,"y":64,"z":10},"material":"oak_planks","rows":["22022","20002","20002","20002","22222"],"joinNorth":true}
```

自定义蓝图省略 `joinNorth`。五行从北向南，每行从西向东，数字 0–3 表示地面上方的材料高度。中心必须留空，最多 48 块。设置 `exit` 和 `requireExit: true` 可在建造前强制检查出口，`inspect_blueprint` 会返回出口候选坐标并标记封闭布局。已匹配的方块会跳过。扩建不会扩大养殖授权范围。

**「先勘察洞口，再采两块露出的铜矿并返回。」** `survey_cave` 和 `mine_cave` 支持煤、铁、铜、金、钻石、红石、青金石、绿宝石及石头。设置 `returnToStart: true` 会在采集后沿验证过的路线返回起点。人工隧道也可能符合条件，狭窄通道仍可能超时。

**「常备 12 块橡木原木和 16 块圆石，把多余木材放进木桶，矿物放进箱子。」** 先读 `get_supply_plan`，再用 `set_supply_plan` 替换清单，调用 `run_supply_plan` 补齐缺口。目标按世界和维度保存，每次采集需明确启动，空清单可清除目标。`sort_inventory` 允许按四类物资指定已授权的单箱或木桶，按每种物品保留适用的最高储备量。

```json
{"goals":[{"item":"oak_log","count":12},{"item":"cobblestone","count":16}]}
```

```json
{"routes":[{"category":"wood","position":{"x":0,"y":64,"z":4}},{"category":"minerals","position":{"x":2,"y":64,"z":4},"keep":1}]}
```

## 农田和养殖

- 「打理从 (1,64,2) 开始的 3×2 小麦田，翻耕空地，收完补种。」先用 `inspect_farm` 检查，再把相同参数交给 `farm_plot`。原点是作物所在格，宽向东（+X），长向南（+Z），各 1–5 格。作物与下层土壤都要在授权编辑范围内。每块地选小麦、胡萝卜、马铃薯或甜菜中的一种。准备水源或水桶及种子，`till: true` 还需背包有锄头。补种失败会停止，请重新检查现场。
- 「检查 dairy 牛栏，有空位就繁殖一对。」用 `inspect_pen` 和 `breed_animals` 指定本地配置中的畜栏名。只授权自己管理的封闭、单一物种畜栏，授权范围为球体。牛羊吃小麦、猪吃胡萝卜、鸡吃小麦种子。检查饲料消耗后最多等 12 秒，确认双亲附近出现新幼崽才报告成功。喂食开始后本地冷却 315 秒，服务端还可能有其他限制。

如需无人值守，在 `.env` 中按实际坐标填写以下设置并重启。请先缩小编辑授权范围。省略农田配置即可关闭自动巡田。畜栏改为 `auto: false` 后只接受手动任务。

```dotenv
CRAFTAGENT_AUTO_PLOT='{"dimension":"overworld","origin":{"x":1,"y":64,"z":2},"width":3,"length":2,"crop":"wheat","till":true}'
CRAFTAGENT_PENS='[{"name":"dairy","dimension":"overworld","center":{"x":8,"y":64,"z":4},"radius":4,"species":"cow","limit":6,"auto":true}]'
```

主世界白天空闲时，机器人检查 24 格内的配置点，每处每分钟最多一次，连续失败三次后本次连接内暂停。通过 `get_status` 返回的 `automatic.farm` 或 `automatic.breed_dairy` 查询任务 ID。最多 8 个畜栏。数量上限包含幼崽，仅按范围内可见动物计算，无法统计逃出或未加载的动物。

## 木屋与地点记忆

从[版本发布页](https://github.com/elite19526520776-jpg/CraftAgent/releases/tag/v0.6.0)下载配套的 MCP 程序包和 Skill。升级时保留原有 `.env` 和世界标识，更新 MCP 的路径，替换 Skill 后重启客户端。

- 「把当前位置记为基地，建好木屋后走回来。」
- 「检查以我指定坐标为中心的授权空地，橡木木板够用就建一座小木屋。」

`inspect_cabin` 使用站立时脚部所在方块的整数坐标。场地须有 5×5 的平地，上方三层可编辑，南侧（+Z）留出通行空间。地面支持草方块、泥土、石头、圆石、砖块、石砖和支持的木板。使用 `start_task` 的 `build_cabin` 一次完成墙面和平顶。新建需要 55 块同种木板，可选橡木、云杉、白桦或深色橡木。中断后可复查现场并跳过已匹配的方块。默认只建外壳，入口敞开。

「把木屋装上门和火把，补平一格深的浅坑。」在选址和建造时使用相同的 `furnish: true` 和 `fillGaps: true`。需要一扇同材质木门和一支火把。每个浅坑多消耗一块木板，要求坑底有支撑且地面方块允许编辑。已有同款木屋也能补装。用 `cross_cabin` 进出并关门。

坡地施工时，先在 `inspect_cabin` 显式设置 `levelTerrain: true`，核对 `cuts` 和 `gaps` 后用相同参数建造。每列最多削去两格裸露的泥土或草方块，最多补三格深的有底坑，包含南侧出口。挖填合计不超过 32 格。遇到液体、其他障碍或找不到可站立的施工边缘会停止。

每个世界最多保存 32 个地点，按维度区分，支持中文名称。返回时目标必须在活动半径内、已加载且可安全站立。同名覆盖需要显式指定。采集时程序会按挖掘时间选择合适工具。详见[工具参数](skills/craftagent/references/tools.md)。

## 配置活动范围

以下为格式示例，把坐标换成自己世界内获准编辑的区域。范围原点是本次生成位置，最大距离由 `CRAFTAGENT_RADIUS` 控制。每个维度的操作授权独立。背包、周围状态和任务摘要由游戏实时数据产生。

```dotenv
CRAFTAGENT_RADIUS=96
CRAFTAGENT_EDIT_AREAS='[{"dimension":"overworld","min":{"x":-24,"y":-64,"z":-24},"max":{"x":24,"y":100,"z":24}}]'
CRAFTAGENT_CONTAINERS='[{"dimension":"overworld","x":0,"y":64,"z":4}]'
```

未配置编辑区域时可观察和移动。挖掘、放置、采集及使用工作台需要匹配编辑区域。物品转移仅支持指定的单箱或木桶。更换同一地址下的存档时，修改 `CRAFTAGENT_WORLD` 以隔离本地记忆。

## 建立本地测试服务器

准备 Java 21+ 与对应版本的 Vanilla JAR。可从 [Minecraft 官网](https://www.minecraft.net/en-us/download/server) 获取，集成脚本也预设了两个版本的 Mojang 下载地址及 SHA-1。阅读并接受 [Minecraft EULA](https://aka.ms/MinecraftEULA) 后，在独立目录里写入 `eula.txt`，内容为 `eula=true`。用 `java -Xms256M -Xmx1024M -jar server.jar nogui` 启动。

仅对专用本机测试世界，将服务器设置成如下配置并重启。

```properties
server-ip=127.0.0.1
server-port=25565
online-mode=false
enforce-secure-profile=false
gamemode=survival
spawn-protection=0
```

在 CraftAgent 的 `.env` 设 `CRAFTAGENT_HOST=127.0.0.1`、`CRAFTAGENT_AUTH=offline`、`CRAFTAGENT_LOCAL_TEST=1`、`CRAFTAGENT_ALLOW_CONNECT=1`、`CRAFTAGENT_USERNAME=CraftAgent` 和精确版本。观察出生点，配置获准编辑的区域，并确认附近有可触及的橡木、石头和工作台空位。

## 自然语言示例

- 「砍 20 块橡木，以背包中新增的数量为准。」
- 「从零开始做一把石镐，做好后检查背包。」
- 「跟随 Alex 30 秒，然后告诉我你停在何处。」
- 「把 5 块橡木木板存到我配置的那个箱子。」
- 「立即停止所有任务并断开连接。」

单个动作和整个任务链均可查任务 ID。采集循环、寻路、配方选择与自动进食在本地运行。夜晚和生命值由真实世界状态提供。发现低血量、低氧气、危险脚下方块或近处敌对生物时，程序会暂停常规任务，并尝试走回可达的安全点。

## 兼容性和故障排查

| 项目 | 支持范围 |
| --- | --- |
| Minecraft Java | 配置支持 1.21.4、1.21.11，逐版本实测见[验证记录](VERIFICATION.md) |
| AI 客户端 | 提供 Codex 本地 Skill 与 stdio 配置，其他平台暂未验证 |
| 操作系统 | 安装说明覆盖 Windows、macOS、Linux。实际执行环境见[验证记录](VERIFICATION.md) |
| 限制 | 使用已加载区域。寻路不挖路、不搭桥。自动进食使用背包内食物。撤退依赖附近可达的安全点 |

`AUTH_REQUIRED` 时运行本机登录命令。`NOT_AUTHORIZED` 时核对连接许可、维度、编辑范围和容器坐标。`NO_PATH` 时检查高度差、障碍和区块加载。`NO_RECIPE` 时核对材料与工作台。`TIMEOUT` 或取消后先查看背包和世界，已完成的游戏操作仍会保留。详细说明见[故障排查](skills/craftagent/references/troubleshooting.md)。

## 开发与验证

运行 `npm ci`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`。用 `npm run test:codex-mcp` 检查当前安装的 Codex CLI。模拟测试不需要运行 Minecraft。Vanilla 集成测试会自动创建临时测试世界并通过 MCP 执行完整任务链。

接受 EULA 后，在 Windows PowerShell 运行以下命令。macOS 或 Linux 使用 `CRAFTAGENT_TEST_ACCEPT_EULA=1 CRAFTAGENT_TEST_VERSION=1.21.4 npm run test:game`。

```powershell
$env:CRAFTAGENT_TEST_ACCEPT_EULA = "1"
$env:CRAFTAGENT_TEST_VERSION = "1.21.4"
npm run test:game
```

用 `CRAFTAGENT_TEST_VERSION=1.21.11` 重跑另一版本。可以用 `CRAFTAGENT_TEST_EULA_FILE` 指向已有同意文件，或用 `CRAFTAGENT_TEST_JAR` 指向对应的官方 JAR 缓存。测试仅在回环地址运行，并把隔离世界和日志留在 `.craftagent/` 下。

运行 `npm run release:local` 生成程序包、Skill ZIP 和 SHA-256 清单。见 [MIT 许可证](LICENSE)、[贡献指南](CONTRIBUTING.md)、[安全策略](SECURITY.md)与[路线图](ROADMAP.md)。
