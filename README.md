# 潮汐渔港 · Tide Harbor

一款可以在浏览器里和渔友实时同钓的 3D 休闲钓鱼游戏。  
**JDK 21 · Maven · Spring Boot 3 · WebSocket · MySQL 8.0 · Flyway · Three.js · TypeScript · Git**

![潮汐渔港联机钓场](docs/screenshots/room.png)

> 当前版本 **0.1.0**。已按 [游戏方案 V0.1](GAME_PROPOSAL.md) 完成 M1–M3：账号、装备、经济、多人房间、共享鱼潮、排行榜、游戏用时、占位 3D 场景和完整测试均已落地。  
> **没有背景音乐，也没有音效**；最终 3D 场景使用可替换的 Three.js 低多边形占位体，等待接入你在 MiniMax 侧准备的模型（M4）。

---

## 1. 已实现内容

| 模块 | 已实现 |
| --- | --- |
| 账号与会话 | 注册、登录、退出；BCrypt 密码哈希；随机令牌只保存 SHA-256 摘要，可吊销、7 天过期 |
| 玩家档案 | 金币、累计渔获、最大渔获重量、累计游戏用时；断线重连、刷新页面自动恢复登录 |
| 钓场与鱼种 | 晨雾码头、珊瑚浅湾、深海鲸湾 3 个房间；每房上限 12 人；累计 5 / 15 条渔获解锁后续钓场；17 种鱼、5 档稀有度 |
| 钓鱼玩法 | 服务端权威状态机：抛竿 → 随机等待咬钩 → 限时提竿 → 收线拉锯 → 结算；失败分支含错过提竿、断线、超时 |
| 装备与商店 | 鱼竿 / 鱼线 / 鱼饵 3 槽 × 3 档 = 9 件装备；永久使用不消耗；商店购买、背包、切换装备；数值由服务端计算 |
| 多人联机 | WebSocket 实时房间；同场玩家列表和状态、聊天和快捷短语、房间渔获动态、共享潮汐能量、黄金鱼潮 |
| 排行榜 | 全服前 10 名：累计渔获、最大鱼王、垂钓时长；离线后保留 |
| 数据持久化 | MySQL 8.0 + Flyway；用户、库存、当前装备、渔获流水、账号令牌、游戏会话与时长全部落库；购买和结算使用事务与行锁 |
| 3D 与界面 | Three.js WebGL 占位钓场（3 个场景、可动的钓手/浮漂/鱼线/水面/鱼跃）；响应式 HUD、渔获弹窗、渔具工坊、风云榜、聊天侧栏；移动端无横向溢出 |
| 工程化 | JUnit 5 单元测试、真实 MySQL 集成测试、双 WebSocket 客户端端到端测试、真实浏览器双账号验收脚本、Git 提交记录 |

### 界面预览

| 渔港大厅 | 渔获结算 |
| --- | --- |
| ![渔港大厅](docs/screenshots/lobby.png) | ![渔获结算](docs/screenshots/catch.png) |

| 渔具工坊 | 手机竖屏钓场 |
| --- | --- |
| ![渔具工坊](docs/screenshots/shop.png) | ![手机竖屏钓场](docs/screenshots/mobile-room.png) |

更多截图见 [docs/screenshots](docs/screenshots)，包括登录页、竿类商店、重新登录后的档案页和手机大厅。

---

## 2. 快速开始

### 2.1 环境要求

| 软件 | 版本 / 说明 |
| --- | --- |
| JDK | 21（实测 Oracle JDK 21.0.12.1） |
| Maven | 3.9+（实测 3.10.3） |
| MySQL | 8.0（实测 8.0.44，服务已启动） |
| Node.js + pnpm | 仅构建 / 开发前端时需要；实测 Node 24.22.3、pnpm 11.28.5。普通 Node 20+ 即可 |
| 浏览器 | 支持 WebGL 2 的 Edge / Chrome / Firefox 等现代浏览器；WebGL 不可用时会降级为 CSS 海面背景，玩法仍可操作 |
| Git | 仅拉取代码 / 查看版本记录时需要 |

无背景音乐、无音频文件、无外部图片或在线字体依赖。

### 2.2 初始化数据库

在项目根目录打开终端（PowerShell / cmd 均可）：

```powershell
.\scripts\setup-db.cmd
```

脚本会创建 `fishing_game`、`fishing_game_test` 两个 utf8mb4 数据库，以及只能从本机登录的 `fishing_app` 账号；默认开发密码为 `fishing_dev_pw`。表结构不在这里创建，由应用启动时的 Flyway 迁移以及首次 `mvn test` 自动创建。

- 如果 MySQL root 有密码：`.\scripts\setup-db.cmd -RootPassword "your-root-password"`。
- 如果 `mysql.exe` 不在 `PATH`：追加 `-Mysql "D:\MySQL\bin\mysql.exe"`。
- 如果换端口 / 主机：追加 `-HostName`、`-Port`，同时设置对应的 `FISHING_DB_URL` 环境变量。
- 如果 PowerShell 执行策略拦截 `.ps1`：直接使用上面的 `.cmd` 包装脚本，它只对本次初始化进程临时绕过策略。
- 也可使用自定义应用账号：`-AppUser my_user -AppPassword "a-strong-password"`，并在启动 / 测试前设置 `FISHING_DB_USER`、`FISHING_DB_PASSWORD`。

> 默认账号、密码仅用于本地开发。生产环境请换成独立强密码，不要把真实凭据提交到 Git。

### 2.3 构建前端

前端源码在 `frontend/`，产物输出到 `frontend/dist/`，随后由 Maven 打包进 JAR 的静态资源目录。

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm build
cd ..
```

`pnpm build` 会先运行 `tsc --noEmit` 做严格类型检查，再由 Vite 生产构建。`frontend/pnpm-workspace.yaml` 已显式允许 esbuild 的安装脚本，适配 pnpm 11 的构建脚本审批策略。

### 2.4 构建并启动

```powershell
mvn clean package
java -jar target\tide-harbor-0.1.0.jar
```

- 一键命令（已装好 JDK、Maven、Node、pnpm 且在 `PATH` 中时）：先 `.\scripts\build.cmd`，再 `.\scripts\run.cmd`。
- 浏览器访问 **http://localhost:8080**。
- 想体验多人联机：用普通窗口 + 无痕窗口（或两个浏览器）各注册一个账号，进入同一钓场。
- 同一局域网的其他设备访问 `http://<你的主机 IP>:8080`；如访问不到，请允许 Windows 防火墙放行 Java 的入站端口。
- 默认监听 `0.0.0.0:8080`。要换端口：设置环境变量 `FISHING_PORT=9090` 后再启动。

可选前端热更新开发方式（后端仍需在 8080 运行）：

```powershell
cd frontend
pnpm dev
# http://localhost:5173，Vite 会把 /api 与 /ws 代理到 127.0.0.1:8080
```

### 2.5 环境变量

可参考 [.env.example](.env.example)。项目不会自动加载 `.env` 文件，请在启动前把变量设置到当前 shell 或部署环境中。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FISHING_PORT` | `8080` | HTTP / WebSocket 监听端口 |
| `FISHING_HOST` | `0.0.0.0` | 监听地址 |
| `FISHING_DB_URL` | `jdbc:mysql://127.0.0.1:3306/fishing_game?...` | 开发库 JDBC URL |
| `FISHING_DB_USER` | `fishing_app` | 数据库账号 |
| `FISHING_DB_PASSWORD` | `fishing_dev_pw` | 数据库密码 |
| `FISHING_ROOM_CAPACITY` | `12` | 每个钓场房间的人数上限 |
| `FISHING_TEST_DB_URL` | `jdbc:mysql://127.0.0.1:3306/fishing_game_test?...` | `mvn test` 使用的独立测试库 |
| `FISHING_TEST_DB_USER` / `FISHING_TEST_DB_PASSWORD` | 同开发账号 / 密码 | 测试库账号（可选覆盖） |

其他玩法数值在 [application.yml](src/main/resources/application.yml) 的 `fishing` 段配置；测试用覆盖值在 [application-test.yml](src/test/resources/application-test.yml)。

---

## 3. 怎么玩

### 3.1 操作

| 场景 | 操作 |
| --- | --- |
| 登录 / 注册 | 输入 3–16 位中英文 / 数字 / 下划线渔夫名，以及至少 8 位密码 |
| 进入钓场 | 大厅里点击已解锁钓场卡片上的「进入钓场」；房间显示当前人数 / 12 |
| 抛竿 / 提竿 | 点击底部大按钮，或按 `空格`（输入框、普通按钮聚焦时不会抢空格） |
| 收线 | 进入拉锯后 **按住** 大按钮或 `空格`：进度上升、张力同步上升；**松开**：张力回落、进度缓慢回落 |
| 关闭弹窗 | 点击 × / 继续垂钓 / 前往工坊，或按 `Esc` |
| 小屋互动 | 右侧（手机端为「渔友与聊天」抽屉）可切换「同场动态」和「渔友聊天」，支持输入或快捷短语 |
| 查看风云榜 | 顶栏奖杯按钮 → 累计渔获 / 最大鱼王 / 垂钓时长 |
| 退出 | 顶栏退出按钮；本次在线用时在 WebSocket 断开时结算 |

### 3.2 一竿的判定

1. **抛竿**：需要已在钓场内、空闲且冷却结束。
2. **等待咬钩**：基础 1.2–2.8 秒，按鱼饵 `biteSpeed` 缩短；玩家此时看不到鱼种。
3. **提竿**：基础窗口 1.7 秒，鱼线额外增加 0 / 250 / 500 毫秒；超过截止时间则鱼吐钩。提竿太早会提示「再等等」，不会结束这一竿。
4. **收线**：进度到 100% 即成功；张力到 100% 断线；总时长超过 45 秒则脱钩。
   - 按住收线：进度 `+12%/秒 × 鱼竿收线力`；张力 `+23/秒 × 鱼难度 × (1 − 鱼线稳定性)`。初始装备下一直按住不收力，鱼线一定先断——必须松放管理张力。
   - 松开泄力：张力 `−24/秒`；进度 `−1.2%/秒`。
   - 鱼竿的收线力、鱼线的稳定性、鱼饵的幸运和诱鱼速度影响以上参数。
5. **结算**：由服务端在事务里写入渔获流水、金币、累计渔获、最大重量与房间动态；客户端只负责展示。

### 3.3 内容与数值（默认配置）

| 钓场 | 解锁条件 | 鱼种数 | 场所稀有加成 |
| --- | --- | --- | --- |
| 晨雾码头 `dawn_pier` | 0 条 | 6 | +0% |
| 珊瑚浅湾 `coral_bay` | 累计 5 条 | 6 | +16% |
| 深海鲸湾 `abyss_bay` | 累计 15 条 | 5 | +34% |

- **稀有度**：普通 / 精良 / 稀有 / 史诗 / 传说；基础权重 66 / 24 / 8 / 1.8 / 0.2。装备幸运、钓场加成、黄金鱼潮通过 `基础权重 × (1 + (幸运×0.9 + 钓场加成 + 鱼潮加成) × 稀有度序号)` 提高高稀有度的相对权重；它不是“概率直接加 N 个百分点”。
- **重量和售价**：每条鱼在自身重量区间内随机；越重售价越高、收线难度略高。渔获自动卖出换成金币。
- **初始资源**：60 金币 + 青竹钓竿 / 麻丝鱼线 / 谷香面饵。
- **装备价格**：
  - 鱼竿：青竹钓竿 0（收线 ×1.00）→ 碳纹路亚竿 180（×1.22，幸运 +8%）→ 潮汐宗师竿 520（×1.45，幸运 +18%）。
  - 鱼线：麻丝鱼线 0 → 荧光尼龙线 140（稳定 +18%，提竿窗口 +250ms）→ 深海编织线 420（稳定 +34%，提竿窗口 +500ms）。
  - 鱼饵：谷香面饵 0 → 鲜虾秘饵 90（幸运 +8%，诱鱼 ×1.18）→ 星辉诱饵 280（幸运 +20%，诱鱼 ×1.32）。
  - 所有装备永久使用、不消耗、不损坏；未拥有的装备不能穿；正在抛竿 / 等待咬钩 / 收线时不能购买或切换装备。
- **共享鱼潮**：每次成功渔获按稀有度充能普通 8 / 精良 12 / 稀有 20 / 史诗 36 / 传说 60；房间能量达到 50 即触发 30 秒「黄金鱼潮」，全房获得额外 +0.60 稀有加成，随后能量清零。鱼潮期间的成功收线不重复充能。
- **聊天**：最长 120 字，同一连接最短间隔 700ms；当前只做了基础屏蔽词替换和长度 / 频率限制，生产运营前应接入正式内容安全方案。

以上内容目录集中在 [Catalog.java](src/main/java/com/tideharbor/fishing/domain/Catalog.java) 与 [FishingProperties.java](src/main/java/com/tideharbor/fishing/config/FishingProperties.java)，方便之后调平衡。

---

## 4. 数据与用时

### 4.1 游戏用时口径

- 玩家通过 WebSocket 登录成功后开始计时；停留在渔港大厅或钓场都算；退出登录、关闭页面或 WebSocket 断开即停止。
- 服务端每 10 秒做一次检查点，把已满的秒数同时累加到 `users.play_time_seconds` 和 `play_sessions.duration_seconds`；正常关闭应用时对在线会话做最终结算。异常进程崩溃最多丢失最后一个检查点内的秒数。
- 重新登录会新建一条 `play_sessions`，总时长在新的 `users.play_time_seconds` 基础上继续叠加；不会清零。
- 仅打开登录页但未登录不计时；断线重连期间不计时。

### 4.2 表结构（Flyway `V1__init.sql`）

| 表 | 用途 |
| --- | --- |
| `items` | 9 件装备的目录数值，应用启动时由代码内 Catalog 同步进库，供库存外键和查询使用 |
| `users` | 用户名、BCrypt 密码哈希、金币、累计渔获、最大重量、累计用时、创建/更新时间 |
| `user_items` | 玩家拥有的装备（购买后写入） |
| `user_equipment` | 当前穿戴的鱼竿 / 鱼线 / 鱼饵，和库存分开 |
| `catches` | 每次成功渔获的流水：钓场、鱼种、名称、稀有度、重量、售价、时间 |
| `play_sessions` | 每次登录会话的开始 / 检查点 / 结束时间和有效秒数 |
| `auth_sessions` | 登录令牌的 SHA-256 摘要、过期时间、吊销时间 |

- **用户名**唯一；**密码**从不以明文入库；**令牌**也只保存摘要，原令牌只返回给浏览器一次。
- 购买：行锁读取余额 → 校验是否已拥有 / 是否买得起 → 扣款 + 写库存，同一事务完成。
- 渔获结算：行锁读取用户统计 → 写渔获流水 → 加金币、累计数和最大重量，同一事务完成。
- 统一用 epoch 毫秒存时间，数据库连接固定 `UTC`，避免时区歧义。
- Flyway 迁移文件位于 [db/migration](src/main/resources/db/migration)。应用重启后房间、未完成的一竿和聊天记录会清空，账号 / 装备 / 金币 / 统计 / 用时不会丢。

---

## 5. 测试与验收

### 5.1 后端自动化测试

先确保 MySQL 已运行并执行过数据库初始化，然后：

```powershell
mvn test
```

测试库固定为 `fishing_game_test`，不会污染 `fishing_game`。测试分为三层：

| 测试类 | 覆盖内容 |
| --- | --- |
| `CatalogTest` | 3 个钓场、17 种鱼（6/6/5）、9 件装备、每槽 1 件初始装备、解锁门槛、初始套装 |
| `FishGeneratorTest` | 同随机种子可复现；所有抽取属于本钓场；重量 / 售价 / 难度边界；幸运、钓场、鱼潮加成提高高稀有度占比 |
| `FightTest` | 按住收线与松开泄力、进度先满、张力先爆、超时、鱼竿 / 鱼线修正、结算后输入无效、初始装备持续按住时即使最轻的鱼也会先断线 |
| `GameRepositoryIntegrationTest` | 真实 MySQL：注册与哈希、重复用户名、密码校验、令牌吊销、买装备 / 装备切换、余额不足与重复购买、渔获事务与榜单、游戏会话累计 / 封存 |
| `GameEndToEndTest` | 启动真实端口 + 两个真实 WebSocket 客户端：注册失败场景、双人认证、锁定的钓场被服务端拒绝、同房同场、聊天与屏蔽词、抛竿 / 咬钩 / 双人可见、收线 / 结算、房间动态 / 共享鱼潮、购买 / 换装、用时检查点、一方断线后在线人数、双方会话封存、重新登录后数据一致 |

最近一次本地运行（2026-12-17，JDK 21 / Maven 3.10.3 / MySQL 8.0.44）：**Tests run: 21, Failures: 0, Errors: 0, Skipped: 0**。

### 5.2 真实浏览器双账号验收

先启动打包后的服务，再在 `frontend/` 执行：

```powershell
cd frontend
pnpm smoke
```

脚本 `frontend/e2e/smoke.mjs` 使用本机已安装的 Edge 或 Chrome（无头模式），用真实鼠标 / 键盘事件执行：

- 匿名访问、注册两个账号、刷新页面后自动恢复登录、大厅在线人数更新；
- 两人进入同一钓场、互相看到在场、聊天与快捷短语实时到达；
- 用鼠标完成多次收线直到钓到鱼，检查渔获弹窗、金币、累计渔获和双人房间动态；
- 反复充能直到 50 点并触发黄金鱼潮，检查另一个客户端同步进入鱼潮；
- 用金币在工坊里购买并装备「鲜虾秘饵」，验证余额扣除和装备摘要；
- 另一个账号用空格键抛竿 / 提竿 / 持续按住收线，验证张力爆表断线且不发奖励；
- 退出后重新登录，检查金币、累计渔获、游戏用时和已装备鱼饵仍然保留；
- 390×844 手机视口下登录、看大厅、进房间，检查无横向溢出和主操作按钮可见。

可配置环境变量：`GAME_URL`（默认 `http://127.0.0.1:8080`）、`EDGE_PATH`（浏览器路径）、`SCREENSHOT_DIR`（默认 `docs/screenshots`）、`HEADED=1`（显示浏览器窗口）。脚本会真实注册两个随机账号；如运行后想恢复干净的本地榜单 `/ 档案，可在 `fishing_game` 上手动执行 [scripts/clean-dev-data.sql](scripts/clean-dev-data.sql)（仅用于本地开发库）。

最近一次对**打包后的 JAR + Three.js 生产构建**完整验收：**全部检查通过**，包括连续多次成功收线（足以买下一件装备并填满共享潮汐）、黄金鱼潮跨客户端同步、购买 / 换装、断线跑鱼、重新登录后的数据持久化和手机端布局。

### 5.3 手工体验清单

1. 用两个浏览器窗口注册「甲」「乙」，都进入晨雾码头，确认两侧玩家列表都出现 2 人。
2. 甲发聊天、快捷短语，乙应能实时看到；乙切到「同场动态」。
3. 甲抛竿、提竿、按住 / 松开收线；乙观察动态和潮汐条变化，甲观察进度条和张力条。
4. 持续按住收线，确认张力到 100% 时断线且没有加金币；再试一次有节奏地松放，直到触发鱼潮。
5. 到工坊买 / 换一件装备，退出再登录，确认金币、装备、累计渔获和用时仍在。

---

## 6. 项目结构

```text
.
├─ pom.xml                         # Maven 构建、测试、JAR 打包
├─ GAME_PROPOSAL.md                # 已确认的游戏方案（需求基线）
├─ README.md
├─ .env.example
├─ scripts/
│  ├─ setup-db.ps1 / .cmd          # 创建开发库、测试库、应用账号
│  ├─ build.cmd                    # pnpm 构建 + Maven 打包
│  ├─ run.cmd                      # 启动最终 JAR
│  └─ clean-dev-data.sql           # 清理本地验收账号（不删表结构 / 装备目录）
├─ docs/
│  ├─ ASSET_GUIDE.md               # MiniMax 3D 素材交接规格与 manifest 示例
│  ├─ PROTOCOL.md                  # REST / WebSocket 消息字典
│  └─ screenshots/                 # 真实浏览器验收截图
├─ frontend/
│  ├─ package.json / pnpm-lock.yaml / pnpm-workspace.yaml / tsconfig.json / vite.config.ts
│  ├─ index.html
│  ├─ public/favicon.svg
│  ├─ public/assets/models/manifest.json
│  ├─ src/main.ts                  # 状态、WebSocket 客户端、界面 / 弹窗 / 聊天 / 输入
│  ├─ src/scene.ts                 # Three.js 占位场景、角色、水面、加载 MiniMax 模型
│  ├─ src/styles.css               # 视觉和响应式布局
│  ├─ src/types.ts / icons.ts
│  └─ e2e/smoke.mjs                # 真实浏览器双账号验收
└─ src/
   ├─ main/java/com/tideharbor/fishing/
   │  ├─ TideHarborApplication.java
   │  ├─ ApiException.java / GameRuleException.java
   │  ├─ config/                   # 配置、Flyway 后同步装备目录、WebSocket、时钟、BCrypt
   │  ├─ domain/                   # 鱼 / 装备 / 钓场目录、鱼种生成、Fight 状态机
   │  ├─ dto/                      # 实时消息使用的数据载体
   │  ├─ repo/                     # JDBC 持久化与事务
   │  ├─ service/                  # 认证、限流、GameService 房间 / 钓鱼循环、ClientConnection
   │  └─ web/                      # REST 控制器、WebSocket 处理器、API 异常
   ├─ main/resources/
   │  ├─ application.yml
   │  └─ db/migration/V1__init.sql
   └─ test/                        # 单元 / MySQL 集成 / 双客户端 E2E 测试及测试配置
```

---

## 7. 3D 素材与 MiniMax 接入

开发阶段的 3D 是**真实可运行的占位场景**：天空渐变、动态低多边形水面、三种钓场、玩家、鱼竿、浮漂、鱼线、水面倒影、鱼跃等全部由 Three.js 基础几何与代码动画构成，不依赖外部模型。

MiniMax 模型准备好后，按 [docs/ASSET_GUIDE.md](docs/ASSET_GUIDE.md) 的格式放入 `frontend/public/assets/models/` 并在 `manifest.json` 注册即可。当前自动接入支持：

- `slot: "spot"`：按 `id` 替换 `dawn_pier` / `coral_bay` / `abyss_bay` 的整个占位环境（水面、天空、灯光仍由代码渲染）。
- `slot: "avatar"`：用同一份 GLB 替换每名玩家当前的低多边形钓手占位体。

其余 P0/P1 槽位（每种鱼独立模型、鱼竿外观、浮标、小道具等）以及精细的骨骼动画 / 手持对齐会在 M4 拿到实际素材后一起接入，游戏规则、数据库和接口不需要改动；缺素材时永远保留可使用占位场景，不阻塞可玩性验证。

---

## 8. 首版边界与后续

**首版边界：**

- 没有背景音乐、没有音效；没有支付、广告、账号找回、实名 / 防沉迷、语音。
- 没有好友、私聊、组队、公会、交易、PvP、赛季和运营后台。
- 定位单实例小型联机：房间、钓鱼状态、鱼潮、聊天只保存在内存中；重启服务会清空房间 / 未完成的一竿，但账号数据在 MySQL 中不丢。要做多实例 / 高可用需要把房间与限流下沉到 Redis 等共享存储。
- 占位 3D 是程序化低多边形美术，不是最终 MiniMax 视觉；最终模型交接见上。
- 基础聊天过滤仅作演示；不要把它当作生产内容安全方案。

**下一步（按需）：**

1. 接入你的 MiniMax 3D 素材，完成 M4（场景、角色、鱼、动作、特效）。
2. 无背景音乐前提下的短音效（提竿、中鱼、水花、断线），带开关。
3. 鱼种图鉴 / 成就、每日任务、运营活动、好友与组队房间。
4. 运营化：账号找回、内容安全、监控、备份、多实例部署。

---

## 9. 文档索引

- [游戏方案 V0.1](GAME_PROPOSAL.md) — 定位、玩法、范围、里程碑和已确认的 9 项决策。
- [3D 素材交接指南](docs/ASSET_GUIDE.md) — MiniMax 资产清单、glTF 约定、manifest 字段、当前替换机制和接入步骤。
- [实时协议与接口](docs/PROTOCOL.md) — REST 端点、WebSocket 上下行消息、字段说明和错误码。
- [.env.example](.env.example) — 环境变量示例。

**Git：** 主分支为 `main`。构建产物（`target/`、`frontend/dist/`）、依赖（`frontend/node_modules/`）、本地日志和真实凭据均已忽略。
