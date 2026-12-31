# fishing-3d-motion

网络互联版 3D 体感钓鱼模拟游戏（Fishing Simulator）

## 项目简介

本项目是一个支持体感外设与键盘的 3D 钓鱼模拟游戏：玩家通过手机体感手柄（Wi-Fi / 蓝牙连接电脑）或键盘完成抛竿、提竿、溜鱼、收线等动作，并接入 Java 后端实现登录、注册、积分与联机功能。

核心组成：

- **体感外设手柄**：手机（Android 原生 App / 网页）+ Wi-Fi / 蓝牙，空间姿态数据采集与动作运算
- **3D 游戏客户端**：钓鱼玩法与场景，兼容键盘操作
- **用户端后端**：Java + Netty，登录、注册、积分、联机通信
- **游戏管理端**：Java Web 运营后台
- **数据库**：建库脚本、ER 图与初始化数据
- **素材与推广**：图片 / 音频 / 音乐 / 3D 模型，发行推广方案与实施记录
- **全套文档**：需求分析、概要设计、详细设计、测试报告、运营测算

## 游戏原型：潮汐渔港 V1.0

本分支新增了可运行的第一人称 Web 3D 钓鱼游戏原型 **「潮汐渔港」V1.0**（岸上自由走动选点 + 满幅回收的时机甩竿 + 3D 鱼与上钩动画 + 稀有度镜头挣扎 + **Netty 房间码 PK 1v1/2v2** + 异步渔夫名录 + **管理端 / 运营端 / 沙箱支付** + Windows 免安装 EXE）。上面的团队目录结构保持不变，游戏原型位于仓库根目录的 `src/`、`frontend/`、`pom.xml`、`scripts/`、`packaging/` 等路径。

最快的跑法（需要 JDK 21、Maven、MySQL 8；构建前端还需要 Node 20+ 与 pnpm）：

```powershell
.\scripts\setup-db.cmd    # 建 fishing_game / fishing_game_test 与 fishing_app 账号（Flyway 自动建表）
.\scripts\build.cmd       # pnpm 构建前端 + mvn package
.\scripts\run.cmd         # 然后浏览器打开 http://localhost:8080
```

- 运行、操作、数值与 Windows EXE 说明：[GAME_GUIDE.md](./GAME_GUIDE.md)
- 产品方案与验收记录：[GAME_PROPOSAL.md](./GAME_PROPOSAL.md)
- HTTP / WebSocket 协议：[docs/PROTOCOL.md](./docs/PROTOCOL.md)
- Netty PK 协议：[docs/PROTOCOL-PK.md](./docs/PROTOCOL-PK.md)
- 管理端 `/admin.html`（改金币/封禁/道具）、运营端 `/ops.html`（在线数、Netty 帧、房间、订单、日志）：需 ADMIN 角色，启动时设置 `FISHING_ADMIN_USERNAME=你的用户名` 自动提升
- 3D 素材交接与接入：[docs/ASSET_GUIDE.md](./docs/ASSET_GUIDE.md)

## 团队成员与分工

| 成员 | 职责 | 主要负责目录 |
| :--- | :--- | :--- |
| **wjj** | 游戏脚本、双 AI 交叉验证、核心开发 | `docs/scripts/`、`docs/dev/`、`client/`、`server-netty/`、`admin-web/` |
| **hfy** | 素材搜集与整理（图片 / 音效 / 音乐 / 3D 模型 / 推广素材） | `assets/`、`marketing/` |
| **xyh** | 技术研究与外设攻坚（仓库管理员） | `controller/`、`docs/hardware/` |
| **pbl** | 全套项目文档与测试报告 | `docs/requirements/`、`docs/design/`、`docs/testing/`、`docs/operations/` |

## 仓库结构

```text
fishing-3d-motion/
├── docs/
│   ├── scripts/          # [wjj] 游戏脚本、动作脚本、双 AI 交叉验证记录
│   ├── dev/              # [wjj] 开发文档、架构设计、数据库设计
│   ├── hardware/         # [xyh] 外设联接方案、空间数据采集与运算文档
│   ├── requirements/     # [pbl] 需求分析文档
│   ├── design/           # [pbl] 概要设计、详细设计文档
│   ├── testing/          # [pbl] 测试报告、测试用例
│   └── operations/       # [pbl] 发行推广方案、预算、运营支出与利润测算
├── controller/           # [xyh] 外设相关代码（手机端 / PC 接收 Demo）
│   ├── mobile/
│   └── pc-receiver-demo/
├── client/               # [wjj] 3D 钓鱼游戏客户端（体感外设 + 键盘）
├── server-netty/         # [wjj] Java + Netty 用户端后端（登录、注册、积分、联机）
├── admin-web/            # [wjj] Java Web 游戏管理端（运营后台）
├── database/             # 数据库建表 SQL、ER 图、迁移脚本与初始化数据
├── assets/               # [hfy] 游戏素材（图片、音频、音乐、3D 模型，受 Git LFS 管控）
├── marketing/            # [hfy/pbl] 模拟发行推广实施记录（海报、短视频链接、路演 PPT 等）
├── .github/              # PR 模板等 GitHub 配置
├── .gitattributes        # Git LFS 配置
├── .gitignore            # 忽略规则
├── 项目目标.md            # 项目目标与任务要求
└── GIT_WORKFLOW_AI.md    # Git 版本控制规范（成员与 AI 必读）
```

## 协作流程（必读）

完整规范见 [GIT_WORKFLOW_AI.md](./GIT_WORKFLOW_AI.md)，要点：

1. **`main`**：稳定发布 / 演示分支，受分支保护，**禁止直接推送**，仅接受来自 `develop` 或紧急 `hotfix/*` 的合并，并在里程碑打标签。
2. **`develop`**：开发集成分支（默认分支），所有任务分支通过 PR 合入。
3. **任务分支**：从最新 `develop` 切出，命名为 `<type>/<owner>/<module>-<short-description>`，例如 `exp/xyh/phone-ble-imu-demo`。
4. **提交信息**：遵循 Conventional Commits，如 `feat(controller): 实现手机蓝牙传输 IMU 数据 Demo`。
5. **PR**：目标分支选 `develop`，由 `xyh` 审核后使用 **Squash and merge** 合并；PR 模板会自动出现。
6. **只改自己负责的目录**，跨目录修改需提前说明。
7. **禁止提交敏感信息**（Wi-Fi 密码、数据库密码、Token、`.env` 等）和编译产物（`target/`、`.pio/`、`build/` 等）。
8. **大文件素材走 Git LFS**：[.gitattributes](./.gitattributes) 中声明的扩展名（图片 / 音频 / 视频 / 3D 模型 / pptx 等）统一由 Git LFS 托管，单文件 > 5MB 的素材必须走 LFS，**所有成员**使用前都需执行一次 `git lfs install`；超过 100MB 的文件不入库，改为在 [assets/README.md](./assets/README.md) 或 [marketing/README.md](./marketing/README.md) 的大文件登记表记录云端链接与校验信息。

## 快速开始

```bash
# 1. 安装 Git LFS（所有成员首次使用执行一次，否则素材会被检出为指针文件）
git lfs install

# 2. 克隆仓库（默认分支即 develop）
git clone https://github.com/Crribbe/fishing-3d-motion.git
cd fishing-3d-motion

# 3. 同步最新 develop 并切出自己的任务分支
git checkout develop
git pull origin develop
git checkout -b docs/pbl/requirement-spec
```

首次 `git clone` / `git push` 时，Windows 会弹出 GitHub 登录窗口，选择 `Sign in with your browser` 授权即可。

## 相关文档

- [项目目标.md](./项目目标.md) — 项目目标与任务要求
- [GIT_WORKFLOW_AI.md](./GIT_WORKFLOW_AI.md) — Git 版本控制规范（AI 与成员强制执行）
- [assets/README.md](./assets/README.md) — 素材规范与外部大文件登记表
- [marketing/README.md](./marketing/README.md) — 推广实施记录与外部大文件登记表
