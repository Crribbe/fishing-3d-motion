# 3D 体感钓鱼模拟游戏 — Git 版本控制规范（AI 开发规范说明）

> 本文档面向所有参与本项目的 **AI 编程助手**（如 Claude Code、WorkBuddy、Cursor、Copilot 等）及团队成员，作为代码托管、分支协作、提交规范与安全边界的**强制执行标准**。AI 在执行任何 Git 操作前必须严格遵守本规范。

---

## 一、项目背景与团队分工边界

- **项目名称**：网络互联版 3D 体感游戏 —— **钓鱼模拟（Fishing Simulator）**
- **核心模块**：外设体感手柄（必须项）+ 键盘兼容、3D 游戏客户端、Java/Netty 用户端后端、Java Web 管理端、数据库、美术音频素材、全套工程与运营文档。

### 成员职责与目录所有权（Module Ownership）

AI 在修改文件时，**默认仅允许改动当前任务所属负责人的目录范围**；如需跨目录修改，必须提前说明原因并在 PR 中 @对应负责人审核。

| 成员 | Git 标识 | 核心职责 | 主要负责目录 |
| :--- | :--- | :--- | :--- |
| **wjj** | `wjj` | 编写游戏脚本 -> 至少两个 AI 交叉验证 -> 产出开发文档 -> 人工审核后进入开发 | `docs/scripts/`、`docs/dev/`、`client/`、`server-netty/`、`admin-web/` |
| **hfy** | `hfy` | 使用 WorkBuddy 搜集与整理素材（图片、音效、音乐、3D 模型、宣传素材） | `assets/`、`marketing/` |
| **xyh** | `xyh` | 技术研究与外设攻坚（手机 / ESP32 / Arduino + Wi-Fi + 蓝牙连接电脑、空间数据采集、姿态/动作运算及 Demo） | `controller/`、`docs/hardware/` |
| **pbl** | `pbl` | 全套项目文档与测试报告（需求分析、概要设计、详细设计、测试报告、运营测算文档） | `docs/requirements/`、`docs/design/`、`docs/testing/`、`docs/operations/` |

---

## 二、推荐仓库目录结构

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
├── controller/           # [xyh] 外设相关代码（ESP32 / Arduino / 手机端 / PC 接收 Demo / 滤波与姿态运算）
│   ├── esp32/
│   ├── arduino/
│   ├── mobile/
│   └── pc-receiver-demo/
├── client/               # [wjj] 3D 钓鱼游戏客户端（支持体感外设 + 键盘操作）
├── server-netty/         # [wjj] Java + Netty 用户端后端（登录、注册、积分、联机通信）
├── admin-web/            # [wjj] Java Web 游戏管理端（运营后台）
├── database/             # 数据库建表 SQL、ER 图、迁移脚本与初始化数据
├── assets/               # [hfy] 游戏素材（图片、音频、音乐、3D 模型，受 Git LFS 管控）
├── marketing/            # [hfy/pbl] 模拟发行推广实施记录（海报、短视频链接、路演 PPT 等）
├── .gitignore
├── .gitattributes        # Git LFS 配置
└── GIT_WORKFLOW_AI.md    # 本规范文件
```

---

## 三、分支管理规范（Branching Model）

采用精简版 **Git Flow**，适合 4 人并行开发与硬件预研：

### 1. 长期分支（受保护，禁止 AI 直接提交）

- **`main`**：稳定发布/演示分支。仅接受来自 `develop` 或紧急 `hotfix/*` 的合并，**保证随时可运行、可路演演示**。
- **`develop`**：开发集成分支。所有功能、文档、素材、外设 Demo 均通过 PR 合并到此分支进行联调。

### 2. 工作分支命名规范

所有开发任务必须从最新的 `develop` 切出独立分支，命名格式统一为：

```text
<type>/<owner>/<module>-<short-description>
```

- **`<type>`**：
  - `feat`：新功能开发
  - `fix`：Bug 修复
  - `exp`：技术预研 / 硬件 Demo 验证（特别适用于 `xyh` 的手柄连接与空间数据测试）
  - `docs`：文档编写与更新
  - `assets`：美术/音频等素材新增或替换
  - `refactor`：代码重构（不改变外部行为）
  - `test`：测试脚本或测试报告补充
- **`<owner>`**：成员缩写（`wjj` / `hfy` / `xyh` / `pbl`）
- **`<module>-<short-description>`**：全小写英文 + 短横线 `-`，简明扼要

**合规分支示例**：
- `feat/wjj/fishing-action-script`
- `feat/wjj/netty-user-login`
- `assets/hfy/water-and-reel-sfx`
- `exp/xyh/esp32-ble-imu-demo`
- `feat/xyh/cast-motion-algorithm`
- `docs/pbl/detailed-design-v1`

---

## 四、Commit 提交信息规范（Conventional Commits）

AI 生成的所有 commit message **必须严格遵循**以下格式，禁止出现 `update`、`fix`、`modify files`、`ai commit` 等无意义描述：

```text
<type>(<scope>): <简明中文或英文摘要，不超过 50 字>

[可选正文：说明改动原因、核心思路、影响范围或测试方式]

[可选脚注：如 AI 交叉验证标记、关联 Issue 等]
```

### 1. 允许的 `type`
- `feat`：新增功能或 Demo
- `fix`：修复缺陷
- `docs`：文档变更（脚本、需求、概要/详细设计、测试报告等）
- `assets`：新增或更新图片、音频、模型等素材
- `refactor`：代码重构
- `perf`：性能优化（如传感器采样率、滤波算法、Netty 吞吐优化）
- `test`：补充或更新测试
- `build` / `chore`：构建脚本、依赖、配置文件、`.gitignore` 变更

### 2. 本项目专属 `scope`
- `script`（游戏脚本与动作脚本）
- `controller`（外设手柄：手机 / ESP32 / Arduino / 空间数据采集与运算）
- `client`（3D 钓鱼客户端 / 键盘适配）
- `netty`（Java Netty 用户端后端）
- `admin`（Java Web 管理端）
- `db`（数据库）
- `assets`（素材资源）
- `docs`（项目全套文档）
- `ops`（发行、推广、运营测算）

### 3. 提交示例

```text
feat(controller): 实现 ESP32 通过蓝牙向 PC 传输 IMU 六轴数据 Demo

- 接入 MPU6050 传感器，采样频率设为 100Hz
- 增加 PC 端 Python/Java 串口及 BLE 接收显示脚本
- 初步验证甩竿加速度峰值检测逻辑

Verified-By: xyh
```

```text
docs(script): 完成钓鱼模拟核心动作脚本初稿

- 定义抛竿、等鱼、提竿、溜鱼、收线五个状态机阶段
- 已通过 Claude + Gemini 双 AI 交叉验证

AI-CrossCheck: passed
Reviewed-By: wjj
```

### 4. 原子化提交原则
- **一次 commit 只做一件事**：不要把硬件代码、素材文件和文档混在同一个 commit 中。
- 每次提交前，AI 必须先运行 `git status` 和 `git diff --cached` 确认暂存区没有无关文件。

---

## 五、AI 专属安全红线（严禁执行的操作）

AI 在本项目中**绝对禁止**执行以下操作（除非用户本人明确、逐条下达书面指令）：

1. **禁止直接向 `main` 或 `develop` 分支 `commit` 或 `push`**。
2. **禁止使用 `git push --force` / `-f`** 覆盖任何远程分支历史。
3. **禁止使用 `git reset --hard`、`git clean -fd`、`git checkout -- .`** 销毁未提交或未确认的本地改动。
4. **禁止使用 `--no-verify`** 跳过 Git hooks 或代码/格式检查。
5. **禁止擅自删除远程分支或他人创建的本地分支**。
6. **禁止在合并冲突时直接用 `ours` / `theirs` 盲目覆盖他人代码**：遇到冲突必须暂停，向用户列出冲突文件与差异，由对应模块负责人确认后再解决。
7. **禁止提交任何敏感信息与私钥**：包括 Wi-Fi 账号密码（ESP32/Arduino 代码中）、数据库密码、API Key、Token、`.env` 文件等；必须改为提交模板文件（如 `wifi_config.example.h`、`application-example.yml`）。

---

## 六、大文件与素材管控规范（针对 `hfy` 与构建产物）

由于 3D 游戏包含大量音视频、贴图、模型以及硬件/Java 编译产物，AI 必须严格检查文件体积与忽略规则：

1. **禁止直接提交编译产物与临时文件**：
   - Java / Maven / Gradle：`target/`、`build/`、`*.class`、`*.jar`（非必要依赖）
   - 硬件开发（ESP32 / Arduino）：`.pio/`、`build/`、`*.elf`、`*.bin`（除非发布版固件）
   - 系统与 IDE：`.DS_Store`、`Thumbs.db`、`.idea/`、`.vscode/`、`*.log`
2. **大体积素材管理（Git LFS）**：
   - 单文件超过 **5 MB** 的素材（如 `.wav`、`.mp3`、`.fbx`、`.glb`、`.png`、`.mp4`、`.psd`、`.pptx`）必须配置 **Git LFS**（在 `.gitattributes` 中声明），禁止直接以普通 blob 提交导致仓库膨胀。
   - 超过 **100 MB** 的视频或原始工程包不入 Git 仓库，仅在 `assets/README.md` 或 `marketing/README.md` 中记录网盘/云端链接与校验信息。
3. **素材命名规范**：素材文件名统一使用 **小写英文 + 下划线**（如 `bgm_lake_ambient.ogg`、`sfx_reel_spin.wav`），避免中文路径或空格在跨平台构建中引发异常。

---

## 七、PR（Pull Request）与审核合并流程

结合本项目“**双 AI 交叉验证 + 人工审核**”的开发机制，所有分支合并到 `develop` 必须走 PR 流程：

### 1. AI 发起 PR 前的自检清单
- [ ] 已拉取最新 `develop` 并完成变基/合并，无冲突
- [ ] 修改范围仅限于当前任务对应目录，未误改其他成员文件
- [ ] 无敏感配置、无编译产物、无未托管的超大素材文件
- [ ] 代码/脚本可正常编译或运行（若是文档，格式与目录层级清晰）
- [ ] 涉及游戏脚本或核心架构设计时，已完成**至少两个 AI 交叉验证**并附验证结论

### 2. PR 标题与描述模板

```markdown
## 变更类型
- [ ] 新功能 (feat) / 技术预研 (exp)
- [ ] Bug 修复 (fix)
- [ ] 文档更新 (docs)
- [ ] 素材更新 (assets)

## 负责人与关联模块
- 负责人：@xyh
- 关联模块：controller（外设手柄空间数据采集）

## 变更说明
- 简述本次做了什么、解决了什么问题

## AI 交叉验证 / 测试记录
- 验证方式（如：本地实测 ESP32 蓝牙连接 PC 延迟 < 20ms / 双 AI 交叉核对开发文档）
- 截图或日志摘要

## 审核人
- @wjj（架构/脚本把关） / @pbl（文档一致性把关）
```

### 3. 合并策略
- 合并至 `develop`：推荐使用 **Squash and Merge**（保持 `develop` 历史整洁，一个 PR 对应一条清晰记录）。
- 合并至 `main`：仅在里程碑节点（如当天作业检查、阶段联调通过、路演前），由 `wjj` 牵头确认全员模块通过测试后，使用 **Merge Commit** 并打版本标签（如 `v0.1.0-demo`、`v1.0.0-release`）。

---

## 八、AI 执行 Git 操作的标准工作流（速查）

每次 AI 接手一个新任务时，按以下固定步骤执行：

```bash
# 1. 检查当前状态，确保工作区干净
git status

# 2. 同步最新的 develop 分支
git fetch origin
git checkout develop
git pull origin develop

# 3. 按规范创建任务分支（示例：xyh 做 ESP32 空间数据采集）
git checkout -b exp/xyh/esp32-imu-capture

# 4. 完成开发/文档编写后，检查改动范围
git status
git diff

# 5. 仅暂存本次任务相关文件（避免盲目 git add .）
git add controller/esp32/ docs/hardware/

# 6. 按 Conventional Commits 规范提交
git commit -m "feat(controller): 新增 ESP32 空间姿态采集与串口输出 Demo"

# 7. 推送当前任务分支并等待人工审核 / 提 PR
git push -u origin exp/xyh/esp32-imu-capture
```
