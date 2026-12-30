# 提交包整理说明（按附录 E 目录模板）

> 对照《项目验收与评分文件》附录 E 整理。按要求 **04 文档 / 05 PPT / 06 运营推广 / 07 用户反馈 / 08 演示视频** 本轮不处理，本文只覆盖 **01 源码、02 数据库、03 发布包、09 AI 记录、10 分工互评、11 加分材料**。

## 0. 命名与结构

```
组号_项目名_提交包_YYYYMMDD.zip
└── 组号-项目名-学生名1-学生名2-学生名3/
    ├── 01源码/
    ├── 02数据库/
    ├── 03发布包/
    ├── 09AI记录/
    ├── 10分工互评/
    └── 11加分材料/
```

仓库路径统一以 `E:\game_demo\` 为根。**不要**打入包的目录：`target/`、`node_modules/`、`logs/`、`release/backup/`、`游戏素材/`、`.tmp/`、`dist/`。

---

## 1. 01源码/

| 内容 | 仓库来源 | 说明 | 状态 |
| --- | --- | --- | --- |
| 游戏后端 | `src/`、`pom.xml` | Spring Boot 主工程（含 Netty PK 层） | ✅ |
| 游戏前端 | `frontend/`（排除 `node_modules/`、`dist/`） | Vite + Three.js 客户端，含 `pkSocket.ts` | ✅ |
| 体感手柄接收端 | `controller/pc-receiver-demo/`（排除 `.venv/`、`ml/models_*/`） | Python FastAPI，8443 | ✅ |
| 安卓手柄/体感 App | `controller/mobile/` 或 `release/TideHarbor-v1.0.0-debug.apk` 对应源码 | 如仓库未含源码，放 APK + 构建说明 | ⚠️ 需确认源码位置 |
| Netty 服务说明 | `server-netty/README.md` | 代码在 `src/main/java/.../netty/` | ✅ |
| 构建/启动脚本 | `scripts/build.cmd`、`scripts/run.cmd`、`scripts/setup-db.cmd`、`controller/start-demo.cmd` | 一键构建与演示 | ✅ |
| Windows 打包 | `packaging/windows/` | EXE 构建脚本 | ✅ |
| 构建说明 | `README.md`、`GAME_GUIDE.md` | 环境要求（JDK21/Maven/MySQL8/Node20+） | ✅ |
| 空目录 | `admin-web/`、`client/`、`database/` | 只有 `.gitkeep`，建议删除或各放一份 README 说明 | ⚠️ 清理 |

**打包建议**：保留 `src/main`、`src/test`、`frontend/src`、`frontend/public`、`frontend/package.json`、`frontend/vite.config.*`、`controller/*.py`、`controller/*.cmd`、`pom.xml`、`scripts/`、`packaging/`、根目录 `*.md`。

---

## 2. 02数据库/

| 内容 | 仓库来源 | 说明 | 状态 |
| --- | --- | --- | --- |
| 建库建表脚本 | `src/main/resources/db/migration/V1__init.sql` ~ `V4__shop_orders.sql` | Flyway 迁移，V3 管理端字段、V4 订单表 | ✅ |
| 一键建库脚本 | `scripts/setup-db.ps1`、`scripts/setup-db.cmd` | 创建 `fishing_game` / `fishing_game_test` 与账号 | ✅ |
| 完整结构与数据导出 | 需执行 `mysqldump` | 建议导出 schema + 演示数据各一份 | ⚠️ 待导出 |
| 测试数据清理 | `scripts/clean-dev-data.sql` | 清空开发期数据 | ✅ |

**导出命令（在提交前执行一次）**：

```powershell
mysqldump -uroot --databases fishing_game --no-data > 02数据库\schema.sql
mysqldump -uroot --databases fishing_game --skip-triggers > 02数据库\data.sql
Copy-Item src\main\resources\db\migration\*.sql 02数据库\ -Force
```

> 字段完整性：`users`、`items`、`catches`、`play_sessions`、`auth_sessions`、`pk_match`、`pk_participant`、`shop_skus`、`orders`、`order_events` 均已包含。

---

## 3. 03发布包/

| 内容 | 仓库来源 | 说明 | 状态 |
| --- | --- | --- | --- |
| 可执行 jar | `target/tide-harbor-0.1.0.jar` | 含前端静态资源，`java -jar` 直接运行 | ✅ |
| Windows 免安装包 | `release/TideHarbor-Windows-x64.zip` + `.sha256` | 79 MB，双击 EXE 启动 | ✅ |
| 安卓 App | `release/TideHarbor-v1.0.0-debug.apk` | 体感手柄 + 游戏 WebView | ✅ |
| 一键演示脚本 | `controller/start-demo.cmd` | 同时起 8443 + 8080 并打开带 `?controller=` 的页面 | ✅ |
| 部署/端口说明 | 需补一页 `部署说明.txt` | 端口 8080 / 8443 / 9001、MySQL、管理员提升 | ⚠️ 待补 |

**部署说明最小内容**（可直接写进 `部署说明.txt`）：

```
1. 环境：JDK 21、MySQL 8（库 fishing_game，账号 fishing_app）
2. 启动：java -jar tide-harbor-0.1.0.jar
3. 端口：8080 游戏 / 8443 体感接收端（python server.py --no-ssl）/ 9001 Netty PK
4. 管理员：环境变量 FISHING_ADMIN_USERNAME=<用户名>，或 SQL UPDATE users SET role='ADMIN'
5. 备份：mysqldump fishing_game > backup.sql；日志在 logs/tide-harbor.log（保留 7 天）
```

---

## 4. 09AI记录/

| 内容 | 仓库来源 | 说明 | 状态 |
| --- | --- | --- | --- |
| AI 开发规范 | `GIT_WORKFLOW_AI.md` | 分支、提交、AI 红线 | ✅ |
| AI 使用记录表 | `docs/AI_USAGE_LOG.md` | 已按「工具/任务/prompt 摘要/生成内容/采用或修改/测试结论」整理成本轮记录 | ✅ 新增 |
| 人工审查结论 | 同上文件「审查与验证」列 | 每条记录附构建/测试/smoke 结论 | ✅ |

---

## 5. 10分工互评/

| 内容 | 仓库来源 | 说明 | 状态 |
| --- | --- | --- | --- |
| 团队分工表 | `README.md` → 「团队成员与分工」 | wjj / hfy / xyh / pbl 四人及负责目录 | ✅ 可复用 |
| 互评表 | 需按附录 A 填写 | 每人角色、交付物、代码/文档/运营证据、互评分（0.8–1.2） | ⚠️ 待填 |
| 提交证据 | `git log`、PR 列表 | 代码贡献可用提交记录佐证 | ✅ |

**互评表模板**（复制到 Excel/Word）：

| 姓名 | 学号 | 角色 | 主要职责 | 交付物 | 代码/文档/运营证据 | 组内互评 |
| --- | --- | --- | --- | --- | --- | --- |
| wjj |  | 核心开发 | 钓鱼玩法、Netty PK、管理端/运营端、支付 | `src/`、`frontend/`、PR #21/#22 | commit `feat(game)` 系列 |  |
| hfy |  | 素材与推广 | 图片/音效/3D 素材整理 | `assets/`、`frontend/public/assets/` | `docs/ASSET_USAGE.md` |  |
| xyh |  | 外设攻坚 | 安卓体感 App、PC 接收端 | `controller/`、`docs/hardware/` | APK + `docs/protocol.md` |  |
| pbl |  | 文档测试 | 需求/设计/测试/运维文档 | `docs/` | 待补 |  |

---

## 6. 11加分材料/

| 内容 | 现状 |
| --- | --- |
| 上线 URL | ❌ 未部署公网服务器 |
| 注册用户统计 | ❌ 仅本地库 |
| 玩家使用记录 | ❌ |
| 后台截图 / 日志 | ✅ 可用 `docs/screenshots/admin.png`、`ops.png`、`logs/tide-harbor.log` 作为「有运营后台」的佐证，但不构成上线证据 |

**结论**：本轮不申请 +10 加分；若后续部署，补齐「URL + 注册统计 + 玩家记录 + 后台截图」四件套即可。

---

## 7. 一键打包脚本（PowerShell，可选）

```powershell
$name = "XX组_潮汐渔港_提交包_$(Get-Date -Format yyyyMMdd)"
$root = "E:\game_demo"
$dst  = "E:\submission\$name"
New-Item -ItemType Directory -Force "$dst\01源码","$dst\02数据库","$dst\03发布包","$dst\09AI记录","$dst\10分工互评","$dst\11加分材料" | Out-Null

# 01 源码
robocopy "$root\src" "$dst\01源码\src" /E /XD target | Out-Null
robocopy "$root\frontend" "$dst\01源码\frontend" /E /XD node_modules dist | Out-Null
robocopy "$root\controller" "$dst\01源码\controller" /E /XD .venv __pycache__ | Out-Null
Copy-Item "$root\pom.xml","$root\README.md","$root\GAME_GUIDE.md","$root\GIT_WORKFLOW_AI.md" "$dst\01源码\"
robocopy "$root\scripts" "$dst\01源码\scripts" /E | Out-Null
robocopy "$root\packaging" "$dst\01源码\packaging" /E | Out-Null
robocopy "$root\server-netty" "$dst\01源码\server-netty" /E | Out-Null

# 02 数据库
Copy-Item "$root\src\main\resources\db\migration\*.sql" "$dst\02数据库\"
Copy-Item "$root\scripts\setup-db.ps1","$root\scripts\clean-dev-data.sql" "$dst\02数据库\"

# 03 发布包
Copy-Item "$root\target\tide-harbor-0.1.0.jar","$root\release\TideHarbor-Windows-x64.zip",
          "$root\release\TideHarbor-v1.0.0-debug.apk","$root\controller\start-demo.cmd" "$dst\03发布包\"

# 09 / 10
Copy-Item "$root\GIT_WORKFLOW_AI.md","$root\docs\AI_USAGE_LOG.md" "$dst\09AI记录\"

Compress-Archive -Path $dst -DestinationPath "E:\submission\$name.zip"
```

---

## 8. 提交前检查清单

- [ ] 01 源码能 `mvn -DskipTests package` 通过，`frontend` 能 `pnpm build`
- [ ] 01 不包含 `node_modules/`、`target/`、`.venv/`、`游戏素材/`
- [ ] 02 数据库脚本可在空库导入，表与 V4 一致
- [ ] 03 jar 能启动、EXE 能双击运行、APK 能安装
- [ ] 03 附 `部署说明.txt`（端口/账号/管理员/备份）
- [ ] 09 每条 AI 记录都有「采用/修改 + 测试结论」
- [ ] 10 四人互评已签字（纸质或电子）
- [ ] 11 若未上线，明确写「不申请加分」，避免评委追问
