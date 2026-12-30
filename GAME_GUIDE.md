# 潮汐渔港 · Tide Harbor

> **V0.4 行走与 PK 版** — 沿着栈桥/沙滩自己挑位置下竿；大厅开房，用房间码组 1v1 或 2v2，30 秒内比谁钓到的鱼更值钱。
> 垂钓本身仍是单人实时通道；PK 是显式开房后的限时对局，战绩写入数据库。其他渔夫的进度通过**异步渔夫名录**查看，没有聊天或共享鱼潮。

![第一人称垂钓：挥竿入水后的抛投画面](docs/screenshots/casting.png)

| 渔夫名录（异步档案） | 渔获结算 |
| --- | --- |
| ![渔夫名录弹窗](docs/screenshots/anglers.png) | ![渔获弹窗展示远投距离与稀有加成](docs/screenshots/catch.png) |

---

## 1. 这一版变了什么

| 方向 | V0.3 的做法 |
| --- | --- |
| 视角 | 在大厅点击「进入第一视角」即自动尝试通过浏览器 **Pointer Lock** 锁定鼠标，无需再点第二次；鼠标移动直接控制第一人称相机环顾（yaw / pitch）。若浏览器拒绝锁定，会自动切换为**兼容模式**（光标可见、仍可移动鼠标环顾与按住左键拖动甩竿），不会卡在入口。场景里有右手鱼竿、握把/绕线轮、浮漂与吊线。 |
| 单人体验 | 删除房间、房间人数、实时玩家列表、聊天、直播动态、共享潮汐能量、黄金鱼潮和三榜排行榜。WebSocket 现在只承载**当前登录账号自己的**钓鱼状态。 |
| 甩竿 | 空闲时**按住鼠标左键并移动鼠标**甩出：幅度到 100% 后**自动回摆一次**（约 1.6 秒），顶部 90%–100% 是绿色**最佳释放窗口**，用松开左键那一刻的力度决定远近；回落到 12% 以下仍未松手则本次作废。甩竿过程中视野仍跟随鼠标（灵敏度 55%），落点方向由此决定。 |
| 远投加成 | 服务器根据 `powerPermille` 计算：`castRarityBonus = powerPermille / 1000 × 0.80`；落点距离线性映射到 `5.0 m – 18.0 m`。动作越大 → 越远 + 稀有鱼相对权重越高。 |
| 其他玩家 | 登录后可通过「渔夫名录」查看**所有账号**的持久化档案：用户名、等级、游戏用时、累计渔获、最大重量、图鉴进度、解锁海域、当前三件装备。离线玩家也在。 |
| 节奏 | 咬钩、提竿、收线/泄力规则保留；收线改为**按住左键收线、松开泄力**，更符合第一人称直觉。 |
| 鱼与动画 | 17 种鱼各有**程序化低多边形 3D 模型**（体型/配色/鳍尾/花纹/大小不同）。BITE 时水下出现鱼影与水花（不剧透鱼种）；提竿后鱼跃出水面、鱼线连到竿尖、按稀有度周期性跃水与摆尾；成功时先把鱼举到镜头前约 1.2 秒再弹结算卡；脱钩则挣扎入水消失。 |
| 镜头挣扎 | 拉锯时叠加独立的“镜头挣扎层”，只晃动画面、不改实际 yaw/pitch 与操控灵敏度。幅度/频率随稀有度递增（普通 0.55× → 传说 1.8×），收线与跃水时更明显，出水面/脱钩/暂停/弹窗立刻停止。`prefers-reduced-motion` 下自动减弱。 |
| 自定义鱼模型 | `assets/models/manifest.json` 新增 `slot: "fish"`：按 `id`(=fishId) 指定 GLB，可带 `scale`/`position`/`rotationY`；有则替换、加载失败回退程序化鱼。`id: "*"` 作为兜底模型。 |
| 桌面窗口 | EXE 不再打开浏览器：双击后在**没有地址栏/标签页**的独立窗口中直接进入游戏，关闭窗口即停止后台服务。 |
| 其他 | 认证、金币、购买/装备、游戏用时、渔获结算、移动端大厅布局、暗色玻璃 HUD 保留并围绕第一人称重做。 |

### V0.5 素材融合

| 方向 | 做法 |
| --- | --- |
| 声音 | 游戏首次有声音：大厅 BGM、钓点海浪环境音、抛投风声、咬钩气泡、上鱼成功音、按钮/悬停/开关音效。顶栏新增喇叭按钮一键静音（状态本地记忆）；音频在首次点击后创建，不阻塞首屏。 |
| 登录页 | 换成日落码头写实照片（1920 宽 WebP），并新增启动加载页（品牌 + 进度条），进入游戏后淡出。 |
| 渔获弹窗 | 12 种鱼改用 900px 手绘插画（从小鲫到金枪鱼），未匹配的鱼种仍用程序化 SVG。 |
| 素材登记 | 采用/弃用清单、授权与体积见 `docs/ASSET_USAGE.md`。 |

### V0.4 追加

| 方向 | V0.4 的做法 |
| --- | --- |
| 岸上移动 | 进入钓点后可用 **WASD / 方向键**沿栈桥、沙滩、礁石平台走动（**Shift 跑**），走到水边会自动停住；移动时相机位置随之改变，抛投方向与落点由**当前站位 + 朝向**决定。蓄力时双脚站定，已抛出的浮漂不受走动影响。移动完全在浏览器端完成，服务端不存坐标。 |
| 可走区域 | 三个钓点各有可行走矩形与障碍（木箱、椰子树、灯柱、礁石），采用圆形玩家半径 0.35 m 的滑动碰撞：贴边会沿边缘滑走，不会卡死也不会掉进水里。 |
| PK 通道 | 大厅顶部「PK ARENA · 30 秒」卡片：选 **1v1 / 2v2** → 创建房间得到 6 位房间码 → 对手输入房间码加入 → 房主点「开始比赛」。空位**自动用机器人补齐**，所以 2v2 一个人也能开；1v1 未凑齐第二人时同样可用机器人。 |
| 对局规则 | 3 秒倒计时后开赛，**30 秒**内钓到的鱼按金币价值计入个人与队伍总分；比分相同先比**最大单条价值**，再相同判平。比赛期间**咬钩更快**（450–1100 ms），普通垂钓不变。 |
| 战绩 | 每场结束立即写入 `pk_match` / `pk_participant`；结算弹窗列出双方每人渔获数量与金币，回到大厅后卡片下方显示最近 5 场比分。接口：`GET /api/pk/history`、`GET /api/pk/stats`（见 `docs/PROTOCOL.md` §2.6–2.7）。 |
| 断线与重连 | PK 中断线只标记离线并停止计分，比赛照常结算；重连后会收到当前对局状态继续同步。房主在等待阶段离开会解散房间。 |

> 关于“异步”的边界：名录是一次性拉取的**账号档案快照**，不是实时在线状态，也不推送。别人钓到鱼、下线、换装备不会实时通知你；每次打开名录（或进入钓点、渔获结算、购买/换装、重新登录后）会重新拉取。一个账号同一时间只允许一个 WebSocket 连接。

---

## 2. 运行与构建

### 2.1 环境

| 组件 | 版本 / 说明 |
| --- | --- |
| JDK | 21（`D:\Java21`） |
| Maven | 3.9+（实测 3.10.3） |
| MySQL | 8.0（实测 8.0.44）；默认库 `fishing_game`、测试库 `fishing_game_test`，应用账号 `fishing_app / fishing_dev_pw` |
| Node.js + pnpm | 仅构建前端、运行浏览器 smoke 时需要；实测 Node 24 + pnpm 11，Node 20+ 即可 |
| 浏览器 | 支持 WebGL 2 + Pointer Lock 的桌面 Chromium / Edge / Chrome；本项目用 **Edge 无头模式 + 真实 Pointer Lock** 完成浏览器验收 |

没有背景音乐/音效、没有外部图片或在线字体依赖。

### 2.2 初始化数据库

在项目根目录执行：

```powershell
.\scripts\setup-db.cmd
```

会创建两个 utf8mb4 数据库、只能本机登录的 `fishing_app` 账号；表结构由 Flyway 迁移在应用启动/测试时创建。`mysql.exe` 不在 PATH 时追加 `-Mysql "D:\MySQL80\bin\mysql.exe"`；root 有密码时追加 `-RootPassword "..."`。默认凭据仅用于本地开发。

需要清空开发库账号时（**先停止服务**）：

```powershell
$env:MYSQL_PWD='fishing_dev_pw'
mysql --protocol=tcp -h 127.0.0.1 -P 3306 -u fishing_app fishing_game < scripts\clean-dev-data.sql
Remove-Item Env:MYSQL_PWD
```

### 2.3 构建前端

```powershell
cd frontend
pnpm install --frozen-lockfile
pnpm build
cd ..
```

`pnpm build` 会先执行 `tsc --noEmit` 严格类型检查，再由 Vite 打包到 `frontend/dist/`；Maven 会把 `frontend/dist` 复制进 JAR 静态资源。

### 2.4 构建并启动

```powershell
mvn clean package
java -jar target\tide-harbor-0.1.0.jar
```

浏览器打开 **http://localhost:8080**。

- 一键脚本：先 `.\scripts\build.cmd`（需要 PATH 中有 pnpm），再 `.\scripts\run.cmd`。
- **不想装 Java / 想双击启动**：使用 Windows 免安装 EXE，见下方 2.6。
- 默认监听 `0.0.0.0:8080`；改端口可设 `FISHING_PORT=9090`。
- 本次仓库交付物包含已构建 JAR：`target/tide-harbor-0.1.0.jar`（构建产物，不入 Git）。
- 本地开发库保留了最近一次浏览器验收留下的两位演示渔夫（例如 `海风_…` / `灯塔_…`），新注册账号即可在名录里看到他们；要空白库请用上面的清理脚本。

前端热更新（后端仍在 8080）：

```powershell
cd frontend
pnpm dev     # http://localhost:5173，/api 与 /ws 代理到 127.0.0.1:8080
```

### 2.5 环境变量

参考 `.env.example`；项目不会自动加载 `.env`，请在启动前设置到 shell 或部署环境。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `FISHING_PORT` | `8080` | HTTP / WebSocket 端口 |
| `FISHING_HOST` | `0.0.0.0` | 监听地址 |
| `FISHING_DB_URL` | `jdbc:mysql://127.0.0.1:3306/fishing_game?...` | 开发库 JDBC URL |
| `FISHING_DB_USER` / `FISHING_DB_PASSWORD` | `fishing_app` / `fishing_dev_pw` | 数据库账号 |
| `FISHING_TEST_DB_URL` | `.../fishing_game_test?...` | `mvn test` 使用的独立测试库 |
| `FISHING_TEST_DB_USER` / `FISHING_TEST_DB_PASSWORD` | 同开发账号 / 密码 | 测试库账号（可选） |

玩法数值在 [application.yml](src/main/resources/application.yml) 的 `fishing` 段；测试覆盖值在 [application-test.yml](src/test/resources/application-test.yml)。V0.2 已移除 `FISHING_ROOM_CAPACITY` 等多人配置。

### 2.6 Windows 可运行 EXE（免安装文件夹）

已构建好的 Windows 版本位于 `release/`（构建产物，不入 Git）：

- 双击运行：**`release\TideHarbor\TideHarbor.exe`**
- 分享 / 拷贝用压缩包：**`release\TideHarbor-Windows-x64.zip`**（约 76.8 MB，解压后保留整个 `TideHarbor` 文件夹）
- 校验值：`release\TideHarbor-Windows-x64.zip.sha256`

**启动**：双击 `TideHarbor.exe` → **不再打开浏览器、也没有地址栏和标签页**，而是直接弹出一个标题为「潮汐渔港」的游戏窗口（Microsoft Edge / Google Chrome 的 application mode）。约 3–10 秒完成启动，首次初始化数据库会更久。窗口内出现大厅画面即启动完成。

**关闭**：直接关闭游戏窗口即可，后台服务会随窗口退出，不留残留进程。若窗口被误关，重新双击 `TideHarbor.exe` 即可（同一时间只允许一个实例，重复双击会提示「已经在运行」）。

**实现方式（V0.3 起）**：`TideHarbor.exe` 仍是 JDK 21 jpackage 生成的窗口化启动器（**没有黑色命令行窗口**），启动 Spring Boot 后由 `DesktopWindowLauncher` 监听 `ApplicationReadyEvent`：绑定 `127.0.0.1` 的随机空闲端口 → 用 Edge/Chrome 的 `--app=<url>` 打开无地址栏窗口 → 等待窗口进程退出 → 优雅关闭 Tomcat 与连接池。

**兼容处理（实测于 Windows 11 + 腾讯电脑管家环境）**：受管电脑会给“未签名启动器拉起的进程”一个受限令牌，Chromium 自己的沙箱在这种令牌下会让渲染进程崩溃、窗口白屏。启动器用「页面是否请求了 JS/CSS 包」判断窗口是否真的渲染出来了；若 8 秒内没有，就关掉白屏窗口，给**本地页面（仅 127.0.0.1）**加 `--no-sandbox` 重开同一个无地址栏窗口（同时加 `--test-type`，避免 Edge 在窗口顶部压一条「不受支持的命令行标志」提示条），并把这次选择记到 `<state>\use-no-sandbox`，之后启动不再等待；重开仍失败才回退到系统默认浏览器（普通标签页）并给出提示。页面只有本地游戏，不加载外网内容。

如果更在意渲染沙箱、宁可要普通浏览器标签页，把环境变量 `FISHING_WINDOW_STRICT_SANDBOX` 设为 `1`：程序会跳过 `--no-sandbox` 重试，直接改用系统默认浏览器。

可用环境变量：`FISHING_BROWSER_PATH` 指定浏览器 exe、`FISHING_PORT` 固定端口、`FISHING_BROWSER_SAFE_MODE=1` 关闭显卡加速（软件渲染）。

**包含什么**：`TideHarbor.exe`（窗口化 jpackage 启动器）、`app\tide-harbor-0.1.0.jar`（Spring Boot 应用与前端的完整 JAR）、`runtime\`（精简 Java 21 运行时）、`README-Windows.txt`、`VERSION.txt`。**不需要另外安装 Java**，但不能只复制 exe 单个文件——`app\`、`runtime\` 必须和 exe 放在同一文件夹。

**仍然需要 MySQL 8**：默认连接本机 `127.0.0.1:3306` 的 `fishing_game`，账号 `fishing_app / fishing_dev_pw`（当前本机 MySQL 服务已配置好，直接双击即可）。压缩包**不包含** MySQL 安装包/数据；复制到另一台电脑前，需要在那台电脑准备 MySQL 8 并初始化数据库，或通过 `FISHING_DB_URL` / `FISHING_DB_USER` / `FISHING_DB_PASSWORD` 指向已有数据库。

**数据放在哪**：日志、Tomcat 工作目录、游戏窗口的浏览器配置写在 `%LOCALAPPDATA%\TideHarbor`；若该目录不可写（受管电脑/只读安装位置），自动回退到 exe 同级的 `state\`，最后才用系统临时目录，启动失败会弹窗给出日志路径。游戏窗口的临时目录 `temp\` 是安装时创建的，**安装目录因此可以只读**（只要还有可写的 `%LOCALAPPDATA%` 或可写的安装目录之一）。

**打包命令**：

```powershell
.\scripts\build-exe.cmd
```

该脚本先执行 `scripts\build.cmd`（pnpm 构建前端 + `mvn clean package` 并跑完 23 个测试），再用 JDK 21 的 `jpackage` 生成 app-image、复制说明文件、重新生成 ZIP 与 SHA-256。需要 PATH 中有 pnpm 与 Maven，能找到 JDK 21 的 `jpackage`（自动尝试 `JAVA_HOME`、`D:\Java21` 和 PATH）。也可以单独执行 `mvn clean package` 后运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\windows\build-exe.ps1
```

**已验证**：实际启动打包后的 `TideHarbor.exe` → 日志写入 `<state>\logs\tide-harbor.log`（`Tomcat started on port <随机端口>`、`以桌面窗口模式启动 http://127.0.0.1:<端口>/`、`游戏窗口已打开`）→ 游戏窗口出现并由 Edge 加载页面 → 关闭窗口后 `游戏窗口已关闭，正在停止本地服务` + `Graceful shutdown complete`，进程与端口一起释放。源码为 `packaging\windows\`（图标生成脚本、打包脚本与 `README-Windows.txt`）。

> 为什么不直接用 Electron：本机（Windows 11 24H2 + 腾讯电脑管家实时防护）下，任何**未签名**的 Electron 可执行文件在初始化 Chromium 时都会以 `0xC0000005` / `0x80000003` 崩溃（已用 45.8.2 与 44.11.5、`--no-sandbox`、独立 `--user-data-dir`、以及把 DSH 自带 Electron 换成我们的 app 逐一复现；同时用 C# 探针确认“未签名 exe 写入用户目录被拒绝”，而 Edge 与签名的 java.exe 正常）。因此改为复用系统自带 Edge 的 application mode：同样没有地址栏与标签页，体积还从 ~450 MB 降到 ~78 MB，且不会引入自带 Chromium 的崩溃面。

---

## 3. 怎么玩（桌面鼠标）

| 时刻 | 操作 |
| --- | --- |
| 登录 / 注册 | 渔夫名 3–16 位中英文/数字/下划线，密码 8–64 位（UTF-8 ≤72 字节，至少 8 位） |
| 进入钓点 | 大厅点已解锁钓点卡片上的「进入第一视角」：这一下点击会**直接锁定鼠标并进入游戏**（HUD 立即显示，不再需要二次点击）；未解锁点会显示累计渔获门槛 |
| 释放鼠标 / 继续 | 浏览器原生 `Esc` 会释放鼠标并显示「点击画面继续垂钓」覆盖层；点击画面任意处或按钮即可重新锁定。锁定后可直接移动鼠标环顾，不需要按着任何键 |
| 兼容模式（自动） | 如果浏览器/网页嵌入环境拒绝 Pointer Lock，进入钓点时会自动切换到兼容模式并弹出提示，HUD 右下角显示「兼容模式」：光标可见，在水面移动鼠标即可环顾，**在水面按住左键拖动**蓄力、松开左键抛投；顶栏按钮直接可点，弹窗关闭后不需要重新锁定鼠标 |
| 环顾 | **鼠标移动** → 第一人称视角旋转；**水平可转满 360°**（yaw 循环，不再卡在 ±60°），俯仰限制在约 ±72°，避免翻过头 |
| 走动 | **WASD / 方向键** 沿栈桥、沙滩、礁石平台移动，**Shift** 跑（约 2.7 / 4.5 m/s）；走到水边或障碍会被挡住，贴边会顺着滑走。蓄力时站定，已抛出的浮漂不受影响 |
| PK 对局 | 大厅顶部 PK 卡片：选 1v1 / 2v2 →「创建房间」得到 6 位房间码 → 对手填码加入 → 房主「开始比赛」。开赛自动进入你最熟练的钓点，顶部横幅显示双方总分与倒计时；30 秒结束弹出结算 |
| 甩竿蓄力 | 空闲且冷却结束时，**按住鼠标左键并移动鼠标**；累计位移（px）映射到 0–100%，`320 px` 为满幅。**幅度到 100% 后自动回摆一次**（约 1.6 秒），HUD 标出「甩出中 / 回收中」，顶部 90%–100% 是绿色**最佳释放窗口** |
| 甩竿时环顾 | 甩竿过程中视野仍跟随鼠标，但灵敏度只有平时的 **55%**（`SWING_LOOK_SENSITIVITY_RATIO`）：可以顺手把落点方向转到想抛的方向，落点环随之移动 |
| 松手时机 | **松手瞬间的力度**决定抛投距离：在顶部绿区松手 ≈ 满幅 1000‰；回收中松手更近；回落到 12% 以下仍未松手 → 本次甩竿**作废**并提示「错过了最佳时机」，需松开左键重来（不计冷却、不消耗抛投） |
| 取消/太轻 | 松开左键时低于最低幅度 **12%**：不会发送抛竿，提示「挥竿幅度太小…」，鱼竿和浮标回到静止 |
| 抛投 | 幅度 ≥12% 时松开左键 → 浮漂从竿尖做抛物线飞出并落水，等待咬钩 |
| 咬钩 | HUD 进入 BITE 并显示倒计时（约 1.7 秒，鱼线可延长）；浮漂旁会出现**鱼影**和水花（不暴露鱼种）；**点击鼠标左键**提竿 |
| 上钩 | 提竿成功 → 按鱼种生成 3D 鱼并跃出水面，鱼线与竿尖相连；普通/精良/稀有/史诗/传说对应不同体型、游动与挣扎强度 |
| 收线 / 泄力 | 进入拉锯后 **按住左键** 收线（进度↑、张力↑、鱼被拉近）；**松开左键** 泄力（张力↓、进度缓慢↓、鱼又拉开距离）。进度到 100% 成功；张力到 100% 断线；超过 45 秒脱钩 |
| 挣扎镜头 | 拉锯中视角会有轻微摇晃（不影响实际朝向与操控），稀有度越高幅度/频率越大；收线时更剧烈，鱼跃出水面时最明显。出水面、脱钩、暂停或弹窗时立即停止 |
| 收鱼动画 | 成功瞬间先播放约 1.2 秒「把鱼举到镜头前」的展示（HUD 自动让位），再弹出渔获结算卡；脱钩时鱼会挣扎入水消失 |
| 鼠标意外释放 | 自动取消当前蓄力/收线并显示「点击画面继续垂钓」覆盖层；点击后重新锁定（兼容模式不受影响） |
| 关闭弹窗 | 点击 × / 继续垂钓 / 背景，或按 `Esc`；**渔获结算一关掉就自动重新锁定鼠标**，可以立刻接着甩下一竿，不会每钓一条鱼都被「点击画面继续垂钓」挡一次；工坊/名录关闭后仍回到该覆盖层，点击画面即可恢复 |
| 查看其他渔夫 | 顶栏「渔夫名录」；大厅右侧有「同海渔友」预览，「我的航程」显示自己的等级/用时/进度；钓点右上角显示最多 3 位其他渔夫的档案摘要 |
| 退出 | 顶栏退出按钮；本次在线用时在 WebSocket 断开时结算 |

> **如果进入钓点后觉得“没开始”**：正常情况下「进入第一视角」那一下就已经锁定鼠标了，直接**按住左键并移动鼠标**甩竿；只点一下左键不移动会被判定为「挥竿幅度太小」。若看到的是「点击画面继续垂钓」卡片，按提示再点一下画面即可。若 HUD 右下显示「兼容模式」，则表示浏览器拒绝了 Pointer Lock，游戏仍可正常开始：在水面移动鼠标环顾、按住左键拖动甩竿。
>
> 手机端只做大厅响应式布局与无横向溢出验收；核心玩法依赖桌面鼠标（锁定或自动兼容模式），**移动端不是主玩目标**。

### 3.1 一竿的服务器判定

1. **CAST**：需已在主界面（空闲）且冷却结束；钓点存在并已解锁；`powerPermille` ∈ 0…1000；低于 `castMinPowerPermille=120` 返回 `CAST_TOO_SOFT`。这些校验全部由服务端完成，客户端只发测量值。
2. **等待咬钩**：CAST 成功后随机 1.2–2.8 秒（按鱼饵 `biteSpeed` 缩短）；**到 BITE 时才抽鱼**，所以本次甩竿的远投加成必定参与抽鱼。
3. **提竿窗口**：基础 1700 ms，加鱼线 `strikeBonusMs`；超时 `ESCAPED reason=STRIKE_MISSED`。提竿太早返回 `TOO_EARLY`，不结束这一竿。
4. **拉锯**：进度到 100% → 结算；张力到 100% → `ESCAPED reason=TENSION`；超时 → `ESCAPED reason=TIMEOUT`。初始装备一直按住不收力仍会先断线（保留原数值与测试）。
5. **结算**：服务端事务写入 `catches`、金币、累计渔获、最大重量、个人最佳等；回包带 `spotId / castPowerPermille / castDistanceMeters / castRarityBonus`，客户端用于展示“这一竿甩了多远、加成多少”。

### 3.2 远投公式与数值（默认配置）

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `castMinPowerPermille` | `120` | 最低幅度 12%，低于则取消，不发 CAST |
| `castRareBonusMax` | `0.80` | 满幅的远投稀有加成 |
| `castMinDistanceMeters` | `5.0` | 最低有效幅度的展示落点 |
| `castMaxDistanceMeters` | `18.0` | 满幅的展示落点 |

```
norm       = clamp(peakPointerPathPx / 320, 0, 1)     # 客户端测量
power‰     = clamp(round(norm × 1000), 120, 1000)       # 发出 CAST 前按最小值兜底
distanceM  = 5.0 + (power‰ / 1000) × (18.0 − 5.0)
castBonus  = (power‰ / 1000) × 0.80
rareBonus  = spot.rareBonus + castBonus
```

鱼种抽取（与旧版一致）：

```
weight_i = rarity.baseWeight_i × (1 + (luck × 0.9 + rareBonus) × rarityOrdinal_i)
```

即远投加成**不是**直接加 N 个百分点，而是按稀有度序号抬高稀有鱼种的相对权重；普通 / 精良 / 稀有 / 史诗 / 传说的基础权重为 66 / 24 / 8 / 1.8 / 0.2。`power` 只影响稀有分布与展示落点，不影响拉锯属性。

- 3 个钓点：晨雾码头（0 条解锁，6 种鱼，场所加成 +0%）；珊瑚浅湾（累计 5 条，6 种，+16%）；深海鲸湾（累计 15 条，5 种，+34%）。
- 初始：60 金币 + 青竹钓竿 / 麻丝鱼线 / 谷香面饵。
- 装备：青竹 ×1.00、碳纹路亚竿 180（×1.22，幸运 +8%）、潮汐宗师竿 520（×1.45，+18%）；麻丝线 0、荧光尼龙线 140（稳定 +18%，窗口 +250 ms）、深海编织线 420（稳定 +34%，+500 ms）；谷香面饵 0、鲜虾秘饵 90（幸运 +8%，诱鱼 ×1.18）、星辉诱饵 280（幸运 +20%，×1.32）。
- 咬钩基础 1.2–2.8 秒；收线 `+12%/秒 × 鱼竿收线力`；张力 `+23/秒 × 鱼难度 × (1−稳定)`；泄力 `−24/秒`、进度 `−1.2%/秒`；总限时 45 秒；抛竿冷却 600 ms。
- 等级：`1 + floor(累计渔获 / 5)`；名录的 `unlockedSpots` 按账号累计渔获与钓点门槛计算（0 条→1 片、5 条→2 片、15 条→3 片）。

### 3.3 渔夫名录字段

`GET /api/anglers?limit=100`（默认 100，服务端把 `limit` 夹在 1…100；必须 `Authorization: Bearer <token>`，否则 401 `AUTH_REQUIRED`）。

| 字段 | 含义 |
| --- | --- |
| `userId`, `username` | 账号 ID 与渔夫名（含自己） |
| `level` | `1 + floor(totalCatches / 5)` |
| `playTimeSeconds` | 已持久化的游戏用时（仅 WebSocket 连接期间累计；大约每 10 秒检查点，断线结算） |
| `totalCatches`, `biggestWeightG` | 累计渔获条数、最大鱼重量（克） |
| `discoveredFish` | 图鉴已收集的不同鱼种数（上限 17） |
| `unlockedSpots` | 已解锁钓点数（1–3） |
| `rodId`, `lineId`, `baitId` | 当前装备的三件物品 ID |

排序：累计渔获降序 → 最大重量降序 → 游戏用时降序 → userId 升序。包含所有账号（离线、0 进度也显示）；**不返回**密码哈希、认证令牌或金币。`totalAnglers` 是账号总数，`anglers` 为排序后截取 `limit` 的列表。客户端大厅预览只显示除自己外前 3 位；完整名录在弹窗中展示。

---

## 4. 技术架构

```
Browser (Three.js + Vite/TS)
  │  HTTP: /api/auth/*, /api/health, /api/anglers
  │  WS:   /ws  — 单人实时钓鱼会话（AUTH / CAST / STRIKE / REEL_* / BUY / EQUIP）
  ▼
Spring Boot 3.4.1 / Java 21
  ├─ AuthController / AuthService —— bcrypt + Bearer 令牌（SHA-256 存库）
  ├─ AnglerController —— 异步名录只读查询
  ├─ GameWebSocketHandler → GameService（单人状态机）→ GameLoop（50 ms tick）
  ├─ FightRules / FishGenerator —— 拉锯规则与按远投加成抽鱼
  └─ GameRepository（JdbcTemplate 事务 + 行锁）→ MySQL 8 / Flyway
```

- 认证令牌有效期 168 小时；同一账号新连接会 `KICKED` 旧连接。
- 实时状态（当前这一竿、拉锯数据、冷却）只在**该连接的会话内存**里；服务重启会中断进行中的一竿与冷却，但金币/装备/统计/用时/渔获不丢。
- 游戏用时：WebSocket 认证成功后开始计时，约每 10 秒写一次 `users.play_time_seconds` 与 `play_sessions.duration_seconds`，断开时补写并把会话写上 `ended_at_ms`。
- 购买/换装：必须处于空闲状态；购买与渔获结算在同一事务内锁用户行，防重复扣款/并发刷奖。
- 无实时多人数据流：没有 `ROOM_STATE` / `LOBBY` / `CHAT` / `CAUGHT` 广播；别人的会话收不到你的抛竿、渔获或装备变化（只有 `PLAY_TIME` 是发给自己的）。

### 4.1 目录

```
src/main/java/com/tideharbor/fishing/
  web/        AuthController, AnglerController, HealthController,
              GameWebSocketHandler, ApiExceptionHandler
  service/    AuthService, GameService（单人状态机）, GameLoop, RateLimiterService
  domain/     CatalogData, Catalog, FishGenerator, Fight, FightRules, ...
  repo/       GameRepository, AuthUser, PlayerProfile
  dto/        AnglerSummaryDto, AnglerDirectoryDto, PlayerDto, EquipmentDto, ...
  config/     FishingProperties, SecurityConfig, WebSocketConfig, ItemCatalogSynchronizer
src/main/resources/db/migration/   Flyway SQL（users、play_sessions、catches 等）
src/test/    CatalogTest, FishGeneratorTest, FightTest,
              GameRepositoryIntegrationTest, GameEndToEndTest
frontend/src/ types.ts（V0.2 协议类型）, scene.ts（第一人称场景/鱼竿/浮漂/落点环）,
              main.ts（指针锁定/手势/HUD/商店/名录）, styles.css, icons.ts
frontend/e2e/smoke.mjs              V0.2 真实浏览器验收（Pointer Lock + 两个账号）
docs/PROTOCOL.md                    REST + WS 权威协议
docs/ASSET_GUIDE.md                 场景占位与 GLB 素材替换说明
GAME_PROPOSAL.md                    V0.2 产品方案与验收口径
packaging/windows/                  build-exe.ps1 / make-icon.py / 图标 / README-Windows.txt
scripts/                            setup-db.cmd / build.cmd / build-exe.cmd / run.cmd / clean-dev-data.sql
release/                            Windows EXE、运行时与 ZIP（构建产物，已 gitignore）
```

---

## 5. 测试与验收

### 5.1 后端自动化（29 个测试全通过）

```powershell
mvn -B -ntp test
```

- `CatalogTest`（4）：目录 / 装备 / 远投配置默认值。
- `FishGeneratorTest`（5）：权重区间、幸运/场所/远投加成提高高稀有度相对权重（全幅 > 场所加成 > 中性且 >1.75 倍）。
- `FightTest`（7）：收线/泄力/断线/超时/提竿窗口/初始装备持续按住必断线。
- `GameRepositoryIntegrationTest`（6）：金币扣款/装备/渔获事务、用时检查点、名录的等级/图鉴/解锁/装备/limit 等。
- `PkRoomTest`（4）：机器人补位、队伍拆分、总分胜负、平分时比最大单条、完全相同判平。
- `PkServiceIntegrationTest`（2）：房间码建房/加入/满员拒绝 → 开局 → 计分 → 结算写库 → `history`/`stats` 一致；单人开 2v2 时自动补 3 个机器人。
- `GameEndToEndTest`（1）：真实 Spring Boot 随机端口 + 真实 WebSocket 客户端 + 真实 MySQL 测试库的 V0.2 单人全流程：
  - 注册/登录校验、名录未认证 401；`JOIN_ROOM`/`CHAT` 已返回 `UNKNOWN_MESSAGE`；`AUTH_OK` 不含 rooms/leaderboard/onlineCount。
  - 钓点/锁定/非法力度/低于 12% 的 `CAST_TOO_SOFT`；全幅甩竿 → CASTING 带 power/distance/bonus → BITE → STRIKE → FIGHT_START → REEL_START → FIGHT_TICK → CAUGHT（+0.80 加成）；DB 校验金币/渔获/鱼种。
  - 第二个账号 Bob 收不到 Alice 的渔获/房间广播；Alice 购买并装备 `rod_carbon` 后名录立即反映装备；Bob 断线后其档案仍可查；Alice 用时检查点与断线封存、重新登录后金币/装备/渔获/用时一致。
- 上一次运行结果：`Tests run: 29, Failures: 0, Errors: 0, Skipped: 0`。

### 5.2 浏览器端到端验收（已通过）

先启动服务（`java -jar target\tide-harbor-0.1.0.jar`），再：

```powershell
cd frontend
pnpm smoke
```

`frontend/e2e/smoke.mjs` 使用本机 Edge/Chrome（可用 `EDGE_PATH` 指定）无头 + WebGL，控制**真实鼠标事件和真实 Pointer Lock**，并注册两个带时间后缀的临时账号：

1. **Bob** 注册 → 点击晨雾码头的「进入第一视角」→ 首次点击就确认 Pointer Lock 生效、HUD 直接可见 → 移动鼠标改变 yaw/pitch → 中等幅度挥竿并完整收线钓到一条鱼 → 退出登录（成为离线渔夫）。
2. **Alice** 注册 → 大厅立即看到 Bob 的用户名、非零游戏用时、图鉴 1/17、累计 1 条；刷新后自动恢复登录；确认页面无 `#room-sidebar` / `#tide-widget` / `#chat-input` 等旧联机 UI。
3. Alice 点击「进入第一视角」→ 首次点击即确认 `document.pointerLockElement` 存在、准星/HUD 直接显示、无需二次解锁；用脚本模拟 `Esc` 释放鼠标后确认「点击画面继续垂钓」覆盖层与提示，再点击覆盖层空白处重新锁定 → 鼠标右移/上移使 yaw/pitch 改变并夹在范围内，再移回；**<12% 的极小挥竿**被客户端取消并提示「挥竿幅度太小」，不产生 CAST/浮漂。
3b. **V0.3 甩竿时机与环顾**：同样的 100 px 位移，甩竿过程中 yaw 变化约为普通环顾的 55%；甩到满幅后 `gesturePhase` 变 `recoil`、力度从 100% 回落；顶部绿区松手得到 `1000‰`，回收中段松手只有 `~650‰`（同屏对比更远的落点与更高稀有加成）；一直不松手则回落过 12% 后作废并提示「错过了最佳时机」，不发送 CAST。
3c. **V0.3 鱼与镜头**：`STRIKE` 后 `getSceneState().fish` 出现 `fishId/rarity/phase:"hooked"/worldLength`，`shake.active=true` 且幅度随稀有度递增（`getStruggleProfiles()` 对照）；上一条鱼成功时 `cinematic=true`、`body.is-cinematic` 隐藏 HUD，约 1.2 s 后才出现结算卡；截取 `fish-hooked.png` 与 `catch-cinematic.png`。
4. 中等幅度（约 140×−60 px → `476‰`）甩竿 → 收线钓到第一条鱼，HUD/渔获弹窗显示远投距离与稀有加成；再用 `315×−105 px` 满幅（`1000‰`）甩竿（第二次锁定通过点击覆盖层空白处进入，验证整层可点击），对比确认**幅度更大 → 力量更大（476→1000‰）→ 更远（11.19→18.00 m）→ 稀有加成更高（+38%→+80%）**；一直钓到金币足够购买鲜虾秘饵（本次 2 条后 300 金币）。
5. 顶栏打开渔具工坊 → 切到鱼饵 → 花 90 金币买鲜虾秘饵并装备 → 关闭弹窗回到覆盖层；打开渔夫名录 → Bob（离线）与 Alice 的用时、渔获、图鉴、最大鱼、当前装备（Alice 已装备鲜虾秘饵）都正确显示；截图。
6. 退出再登录：金币、累计渔获、游戏用时（不回退）、已装备鱼饵和 Bob 的离线档案均保留；用 390×844 手机视口登录，验证大厅无横向溢出、仍显示其他渔夫进度。
7. **兼容模式**：在独立浏览器上下文中模拟浏览器拒绝 `requestPointerLock()` → 点击「进入第一视角」后自动进入兼容模式（HUD 直接可见、无阻挡覆盖层、右下显示「兼容模式」并有 toast 说明）→ 在水面普通移动鼠标即可改变 yaw/pitch → 在水面按住左键拖动蓄力并松开 → 服务端收到 CAST；验证即使 Pointer Lock 不可用也能正常开始游戏。
8. **V0.4 岸上移动**：`getSceneState().player` 给出当前站位；按 `W` 后 z 变小（走向水边），按 `D` 后 x 变大（沿栈桥横移），持续按 D 会停在水边（x ≤ 8.16），继续按 W 会被水域边界夹住（z ≥ −2.46）；走到新位置后再甩竿仍能正常钓到鱼。
9. **V0.4 PK**：大厅「创建房间」（2v2，单人 + 3 机器人）→ 6 位房间码 → 点「开始比赛」→ 顶部横幅显示 A/B 队 → 自动进入钓点 → 30 秒后弹出 `PK RESULT` 结算（含机器人行与金币）→ 关闭后大厅显示该场比分。

本次通过结果：Alice 钓到 3 条（含走到新位置后的一竿），购买鲜虾秘饵前后金币 300→210，中等/满幅数据 476‰→1000‰、11.19→18.00 m；Bob 离线档案可见；Pointer Lock 被拒绝时的兼容模式也通过。
截图位于 `docs/screenshots/`（由 smoke 自动重写）：`auth.png`、`lobby.png`、`first-person-entry.png`、`first-person.png`、`look-around.png`、`charging.png`、`charging-recoil.png`、`casting.png`、`fish-hooked.png`、`fight.png`、`full-swing-fight.png`、`catch-cinematic.png`、`catch.png`、`shop.png`、`anglers.png`、`lobby-return.png`、`mobile-auth.png`、`mobile-lobby.png`、`compat-mode.png`、`walking.png`、`pk-room.png`、`pk-match.png`、`pk-result.png`、`pk-history.png`。其中 `first-person-entry.png` 是按 `Esc` 释放鼠标后的「继续垂钓」覆盖层，`charging-recoil.png` 是满幅后回摆、顶部绿区窗口，`fish-hooked.png` 是鱼跃出水面的拉锯画面，`catch-cinematic.png` 是 HUD 让位后的举鱼展示。

> smoke 会在开发库留下两个测试账号和截图。要恢复干净演示环境：停止服务 → 用 `scripts/clean-dev-data.sql` 清理 → 再启动；或者直接保留它们作为“其他渔夫”的现成演示档案。

### 5.3 构建产物检查

```powershell
pnpm --dir frontend build          # tsc --noEmit + Vite 生产构建
mvn -B -ntp clean package          # 前端资源进 JAR，并跑完 23 个后端测试
java -jar target\tide-harbor-0.1.0.jar
```

Vite 构建体积约：JS 646 kB（gzip ~171 kB），CSS 62 kB（gzip ~14 kB）。

Windows EXE 打包检查：

```powershell
.\scripts\build-exe.cmd
Get-Item release\TideHarbor\TideHarbor.exe
Get-FileHash release\TideHarbor-Windows-x64.zip -Algorithm SHA256
```

---

## 6. 协议与素材文档

- [docs/PROTOCOL.md](docs/PROTOCOL.md)：V0.2/V0.3 HTTP + WebSocket 权威协议（线上字段未变；V0.3 只新增客户端调试字段）。
- [docs/ASSET_GUIDE.md](docs/ASSET_GUIDE.md)：场景占位与 `manifest.json` 的 GLB 替换方式（支持 `spot` 与 `fish` 槽位，含鱼模型坐标约定与 17 个 fishId）。
- [GAME_PROPOSAL.md](GAME_PROPOSAL.md)：V0.3 上钩演出版方案、四条体验变更、技术取舍与验收清单。
- 浏览器调试辅助：`window.__tideHarbor` 只读暴露 `getViewAngles()`、`getSceneState()`、`getFishingState()`、`getStruggleProfiles()`（无令牌/密码），供 smoke 验证视角、时机、鱼与镜头；不参与游戏逻辑。

---

## 7. 已知边界与非目标

- **第一人称是桌面鼠标体验**：优先使用 Pointer Lock；浏览器/iframe/WebView 拒绝锁定时会自动切换兼容模式（光标可见，仍使用桌面鼠标移动/拖动，不受影响）。手机/触屏只验证大厅响应式布局与无横向溢出，不是主玩目标。
- **没有多人联机**：没有房间、实时在线、聊天、好友邀请、共享鱼潮、实时广播或排行榜；其他玩家只通过异步名录查看。不要按旧版 README/PROTOCOL 的 `JOIN_ROOM` / `CHAT` / `RoomState` 调用。
- **名录非实时**：拉取式“看一次、拉一次”的快照；不显示在线状态；无搜索/分页/关注；上限 100 位，按累计渔获排序截取；所有字段只读。
- **无音频 / BGM**；画面为 Three.js 程序化低多边形占位场景与第一人称鱼竿/手/浮标，3D 场景的最终 MiniMax/GLB 美术资产仍可后续接入（见 ASSET_GUIDE）；钓场以下的鱼模型、第一人称手/竿替换、鱼跃细节为后续。
- **单一服务实例**：实时钓鱼状态在进程内存；水平扩容/高可用需把会话状态与限流迁到共享存储（当前非目标）。
- 没有付费、广告、账号找回、实名/防沉迷、语音、观战、好友系统；生产前需替换默认数据库凭据、启用 HTTPS/WSS 并做正式的内容安全与隐私评估。
- 本次 Git 任务分支 `feat/wjj/fishing-first-person` 基于本地归档分支 `archive/tide-harbor-v0.1.0`（团队 `develop` 目前只有目录骨架，没有旧游戏代码）；**不直接改动 main/develop**，PR / 合并由审核者处理。
- 初始金币 60、旧版平衡数值保留；`castMinDistanceMeters=5.0 / castMaxDistanceMeters=18.0` 是 V0.2 为第一人称视野调整后的正式默认值。

---

## 8. 视觉一览

| 登录 | 大厅 |
| --- | --- |
| ![登录页](docs/screenshots/auth.png) | ![V0.2 大厅：我的航程、钓具、同海渔友](docs/screenshots/lobby.png) |

| 第一人称（指针已锁定） | 挥竿蓄力与落点标记 |
| --- | --- |
| ![第一人称视角](docs/screenshots/first-person.png) | ![按住左键移动鼠标蓄力](docs/screenshots/charging.png) |

| 渔具工坊 | 手机端大厅（390×844） |
| --- | --- |
| ![装备鲜虾秘饵后的渔具工坊](docs/screenshots/shop.png) | ![手机端无横向溢出](docs/screenshots/mobile-lobby.png) |
