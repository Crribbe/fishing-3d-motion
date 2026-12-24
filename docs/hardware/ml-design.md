# 手势识别 ML 方案设计（阶段二·ML）

> 负责人：xyh ｜ 模块：`controller/pc-receiver-demo/ml/`
> 关联：[hardware-link-design.md](./hardware-link-design.md) · [protocol.md](./protocol.md) · [录制指南.md](./录制指南.md) · 规则基线：`controller/pc-receiver-demo/gesture/`

## 1. 目标

在规则状态机（阈值 + 迟滞）之外，用**录制数据训练**一个手势分类器，从 60 Hz 的 IMU 流中区分 4 类：
`idle` / `cast`（抛竿）/ `lift`（提竿）/ `reel`（收线）。两条路线互为对照：规则基线用于弱标注与低置信度兜底，ML 作为主识别器。

## 2. 方案对比与选型

| 方案 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- |
| **手工特征 + RF/GBDT** | 小样本效率最高（N<200/类时通常优于端到端深度模型）；训练 <1s；推理 µs 级；**特征重要性可解释** | 需特征工程 | **主方案：RandomForest** |
| **1D-CNN（原始窗口）** | 端到端、可展示卷积核；CPU 推理 ~200µs | N<50/类易过拟合 | **对照方案**（同一接口，按验证 F1 择优） |
| LSTM/GRU/TCN | 长时序建模强 | 参数多；手势 0.5–2s 是短程模式，1.5s 窗口内 1D-CNN 感受野已覆盖 | 不采用（报告里写"考虑并排除"） |
| 特征 + 浅层 MLP | 教材式案例 | 此数据量下很少胜过 GBDT | 可选加分项 |

## 3. 输入管道

- **重采样**：按 `pc_t_ms` 线性插值重采样到 60 Hz（浏览器 interval 抖动）。
- **窗口**：W = 90 样本（1.5 s）——覆盖抛竿 1.2–1.5 s 的后摆+前摆、提竿 0.5–0.8 s 冲击、收线多个周期。
- **步长**：hop = 6 样本（100 ms）→ 推理 10 Hz。
- **通道（6）**：`acc_x/y/z`（含重力）+ `rot_alpha/beta/gamma`（°/s）。**不用 `accg`**（Android 常为 null）、**不用 `orient`**（航向角 alpha 无判别力）。
- **归一化**：CNN 输入使用训练集 6 通道均值/标准差（随模型存 `meta.json`）；RF 的特征是原始物理量纲（可解释）。
- **null 处理**：缺 acc 或 rot 的样本丢弃该帧（不进入窗口）。

## 4. 20 维特征（`ml/features.py`）

| # | 特征 | 物理含义 |
| :---: | :--- | :--- |
| 1–3 | acc_x/y/z 均值 | 平均倾斜（重力在机体系分量） |
| 4–5 | \|acc\| 均值 / 标准差 | 重力约 1g 检验 / 摆动能量 |
| 6–8 | rot_alpha/beta/gamma 标准差 | 各轴角运动能量 |
| 9–11 | rot_alpha/beta/gamma 峰值 \|max\| | 角速度峰值 |
| 12 | rot_beta 过零次数 | 抛竿"后摆+前摆"双相结构 |
| 13 | rot_gamma 过零次数 | 收线交替频率 |
| 14–15 | \|rot\| 均值 / 90 分位 | 整体运动水平（idle 判别） |
| 16 | argmax\|rot_beta\| 位置 / W | 峰值时序（提竿靠前、抛竿中后段） |
| 17 | 前半/后半 \|rot\| 标准差之比 | 能量时序不对称 |
| 18 | corr(\|acc\|, \|rot\|) | 加速度与旋转耦合度 |
| 19 | rot_gamma 峰峰值 | 收线交替幅度 |
| 20 | acc_y 极差 | 沿竿轴的冲击 / 摆动 |

## 5. 事件化（在线推理 `ml/recognize.py`）

1. 环形缓冲 90×6；每 6 个新样本推理一次（10 Hz）；
2. 概率 **EMA（α=0.5）** 平滑；
3. 非 idle 类概率 ≥ `p_trigger`（0.80）→ 发事件；概率回落到 `p_release`（0.50）以下才重新武装（迟滞）；
4. 冷却：cast / lift 1500 ms，reel 2500 ms；
5. 输出：`{name, t(pc_t), confidence, detail:{detector:"ml"}}`；
6. 延迟目标：中位 ≤200 ms、p95 ≤300 ms（相对动作结束时刻）。

## 6. 训练与评估

- **RF**：`StandardScaler` + `RandomForestClassifier(n_estimators=300, max_depth=8, class_weight="balanced_subsample")`；5 折 **GroupKFold（按 session 分组）**。
- **CNN**：`Conv1d(6→32,k9)+BN+ReLU→Pool` → `Conv1d(32→64,k7)+BN+ReLU→Pool` → `Conv1d(64→64,k5)+BN+ReLU` → 全局 max∥avg → Dropout(0.4) → Linear(128→64) → Dropout(0.3) → Linear(64→4)；AdamW lr=1e-3 wd=1e-4；batch 64；≤80 epoch，验证 macro-F1 早停（patience 20）；最后一个 session 作验证集。
- **防泄漏**：同一段手势的所有窗口只能在同一折（按 session 分组，严禁按窗口随机划分）。
- **指标**：窗口级 per-class precision/recall/F1 + 混淆矩阵；连续录制上的事件级 TP/FN/FP 与触发延迟。
- **数据量目标（录制指南）**：每类每轮 ≥30 次，分 2–3 轮；负向语料 ≥5 分钟（走路/换姿/点击/垂手）。

## 7. 规则基线如何帮助 ML

1. **弱标注提速**：规则状态机先跑录制 → 候选段，标注时一键确认或修正（效率提高 5–10×）。
2. **运行时仲裁**：ML 高置信（≥0.80）用 ML；低置信回退规则；冲突抑制并记日志。
3. **兜底**：模型文件缺失 / 加载失败 → 自动纯规则运行，服务不崩。

## 8. 文件布局

```text
controller/pc-receiver-demo/ml/
├── features.py     20 维特征（训练/推理共用）
├── data.py         CSV+labels → 窗口数据集（60Hz 重采样、按 session 分组）
├── synth.py        合成带标注录制（自测用）
├── train.py        训练入口（--model rf|cnn）
├── evaluate.py     窗口级 + 事件级评估
├── recognize.py    在线推理 MLRecognizer
├── model_cnn.py    1D-CNN 定义
├── requirements-ml.txt
└── models/         （gitignore）训练产物：rf.joblib / cnn.pt + meta.json + metrics.json
```

## 9. 当前状态

- ✅ 代码实现完成（`ml/` 全套：features / data / synth / train / evaluate / recognize / fast_rf / model_cnn）
- ✅ 合成数据端到端自测通过：窗口级 4 类 F1 = 1.00；连续回放 TP 14–15/15、中位延迟 ~100 ms
- ✅ 已接入 `server.py --ml-model <目录>`：ML 主识别（事件 detail.detector = "ml"），加载/推理失败自动回退规则状态机；真实 WebSocket 回放验证通过
- ⏳ 待真机录制数据：`python server.py --record` 录制后 → `python -m ml.train --recordings recordings --model rf`
- ⏳ CNN 对照路径代码就绪，需安装 PyTorch 后运行 `--model cnn`（本机未装 torch，未实测）

### 实现备注（与设计稿的差异）

1. **训练窗口改为尾随窗口**（窗口以打点时刻为结尾向前取 90 样本），与在线推理的环形缓冲同构；若按设计稿用"以打点为中心"的窗口，在线要晚 ~0.75 s 才会匹配训练分布。
2. `ml/fast_rf.py`：本机 sklearn 1.10 的 `predict_proba(单样本)` 走 joblib 逐树调度实测 60–300 ms/次；改为 numpy 层序遍历树数组后 0.6 ms/次，结果与 sklearn 逐位一致。
3. 合成数据里动作间隔按录制指南取 2.5–4 s（避开冷却期）。

### 2026-12-24 管线修复（Review 后）

1. **打点时序偏差 + 对齐脚本**（`ml/align_labels.py`）：实测老录制（2026-12-22_10-15-58）的人工作答
   比真实动作晚 **中位 1.0–1.2 s**（cast −997 ms、lift −1178 ms）——训练用的尾随窗口整体错位，
   在线事件也晚 ~1.2 s。新增 `align_labels`：对 `cast` / `lift`，在标签前 2 s 内找「离标签最近的一段
   显著 |rot| 能量段」的峰值时刻作为新标签（`reel_start`/`reel_stop` 区间标记不动），写
   `labels.aligned.csv`；训练/评估加 `--labels-file labels.aligned.csv` 读取。
   `docs/hardware/录制指南.md` 同步改为「**动作触发瞬间按打点按钮**」。
2. **数据卫生**（`ml/data.py`）：`build_dataset` 跳过所在目录没有任何有效打点的 session
   （试录/联调录制不再被整段当成 idle 负样本）；同一目录内有打点数据的负向 session 仍照常作为 idle。
3. **CNN 训练口径修正**（`ml/train.py`）：
   - 原「字典序最后一个 session 当验证集」改为与 RF 同口径的**按 session GroupKFold**；
     每折只用训练折数据算标准化 mean/std（消除全量统计量泄漏）；验证折 macro-F1 早停并回滚最佳权重；
     汇总 OOF 预测给 `window_level_cv`；CV 不可用（类别只出现在单个 session）时明确跳过并提示；
   - 训练期数据增强（仅训练折；`--no-augment` 可关）：时间平移 ±12 样本（±200 ms，零填充）、
     陀螺仪三通道幅度缩放 U(1±0.15)、高斯噪声 σ=0.03（标准化空间）；
   - 最终模型用全量数据 + 全量 mean/std，epoch 数 = 各折最佳 epoch 均值；`meta.json` 增记 `augment`。
4. `ml/fast_rf.py`：层序遍历次数改为 实际树深 + 1（原写死 64）；`predict_proba` 增加单样本 1D 断言。
5. 标签对齐的正则化实验：把 `SHIFT_AUG` 从 `(0,6,12,18)` 扩到 `(-6..30)` 会让 RF 在旧数据上连续回放
   召回下降（cast 10→8/14、lift 14→8/17）→ 保持原值，不在 14 个旧样本上过拟合调参。
   对齐标签后旧数据 RF 连续回放为 cast 10/14、lift 14/17（旧标签下是 13/14、17/17——旧标签模型实际
   在动作后 1.2 s 才触发，靠的是动作后的"尾巴"），说明还需要**用 App 重新录制足够量的混合 session 数据**。
6. **事件检测语义修正 —— idle 只看窗口尾部**（`ml/data.py`）：原 idle 负样本排除「窗口任何位置与动作重叠」，
   导致相邻动作间隔（1.5–2.5 s）< 窗口长（1.5 s）时概率一直 ≈1.0，迟滞 `p_release=0.5` 永远不释放
   （CNN 旧语义连续回放 lift 只触发 1/17）。改为：窗口尾部 `IDLE_TAIL_SAMPLES=27`（0.45 s）不含动作即算 idle
   （窗口前半段含刚做完的动作也算 idle，教模型「动作过后要回落」）；动作点前 0.1 s（6 样本）不取 idle。
7. **CNN 位置感知**（`ml/model_cnn.py`）：全局 max∥avg 池化是平移不变的，分不清「动作刚发生」与「动作 1 s 前发生过」。
   结构改为：全局池化（128）∥ 最后 4 个时间步特征展平（256）→ 384 → MLP(→64→4)（约 70k 参数）。
8. **2026-12-24 Android App 新数据集**：3 段混合 session（各 ~3–3.4 分钟，KB2000，每段都含
   cast 12–13 / lift 12 / reel_start·stop 5–6 组 / 负向），打点同样晚 ~1.0–1.15 s → 对齐后使用。
   每段都含全部 4 类 → **GroupKFold（3 折，按 session）首次可用**，得到诚实的跨 session 指标。
9. **RF vs 1D-CNN 对比**（App 数据 + 对齐标签）：

   | 模型 | CV 窗口级 F1（idle/cast/lift/reel） | 连续回放事件级（3 段，共 107 个打点） |
   | :--- | :--- | :--- |
   | RF（20 维特征） | 0.93 / 0.67 / 0.68 / 0.93 | TP 27/35、28/36、32/36；FP 1/8/0；中位延迟 ~213–248 ms |
   | **1D-CNN** | **0.94 / 0.78 / 0.75 / 0.96** | **TP 35/35、36/36、36/36**；FP 1/11/0；中位延迟 48/68/95 ms |

   - 标签对齐的效果（RF，同数据）：cast 的 CV F1 **0.48 → 0.67**；未对齐标签下事件要晚 ~1.1 s 才触发。
   - 连续回放用的是「全量数据训练的最终模型」，属于样本内事件级表现；**诚实指标是 GroupKFold 的 OOF F1**，
     CNN 在 cast/lift 上领先 RF 0.07–0.11。
   - session-2 后段 11 个 FP 是未打点的动作/抖动（时间集中在录制末尾 170–201 s，不属于 36 个打点），待回看。
10. **ML 事件补齐游戏字段**（`ml/recognize.py`）：
    - `cast.detail.power_permille`：近 0.75 s 的 `|rot_beta|` 原始峰值 → 120..1000
      （`ML_POWER_SPEED_LO=400 / HI=780`，按 App 真机数据 511–808 °/s 标定）；
    - `reel` 概率回落到 `p_release` 以下时发 `phase:"stop"`（与规则检测器的 start/stop 对齐，游戏可做 REEL_START/STOP）；
    - 规则 cast 力度阈值同步改 `cast_power_speed_lo=150 / hi=600`（规则 peak_back_dps：中位 360，p75 491，max 686）。
    - `ml/evaluate.py` 事件匹配支持 `reel_stop` 并忽略 tick。
11. **结论**：App 数据 + 对齐标签下，1D-CNN 在诚实 GroupKFold CV 和连续回放均优于 RF →
    **主检测器切 CNN**（`python server.py --ml-model ml/models_app_cnn`），RF 保留为对照/兜底
    （`ml/models_app_rf`）。训练产物（`ml/models_app_cnn/`、`ml/models_app_rf/`）不入库，本地训练生成。
