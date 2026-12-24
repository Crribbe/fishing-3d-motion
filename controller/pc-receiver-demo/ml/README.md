# ml — 手势分类器（阶段二·ML）

与规则状态机（`gesture/`）并行的第二条动作识别路线：**用录制数据训练分类器**。

- 主方案：**20 维物理可解释特征 + RandomForest**（小样本下最稳；特征重要性可直接写报告）
- 对照：**1D-CNN**（PyTorch，输入 90×6 原始窗口）
- 两者共用同一数据管道、同一事件化逻辑（EMA 平滑 + 迟滞阈值 + 冷却）与同一评估口径（按 session 分组）

## 数据

来自 `server.py --record` 的录制目录：`session-*.csv` + `labels.csv`（手机页/Android App 打点按钮生成）。

- 窗口：90 样本（1.5 s @ 60 Hz）；步长 6 样本（100 ms）→ 推理 10 Hz
- 通道：`acc_x/y/z`（含重力）+ `rot_alpha/beta/gamma`（不用 accg / orient）
- 标签：`cast` / `lift` / `reel`（`reel_start`→`reel_stop` 之间取窗口）+ `idle`（避开手势窗口）
- 分组：按 session 分组做 GroupKFold，防同一段手势的窗口跨训练/验证泄漏
- **打点对齐**（`ml.align_labels`）：人工打点常比真实动作晚 1s 左右（实测中位 ~1.0–1.2 s）。
  `align_labels` 把 `cast` / `lift` 标签移到其前面最近的角速度能量峰，生成 `labels.aligned.csv`；
  训练/评估时用 `--labels-file labels.aligned.csv` 读取。新录制请按录制指南在**动作触发瞬间**打点。
- **无打点的录制目录会被跳过**（`data.build_dataset`）：避免试录/联调录制被整段当成 idle 负样本；
  同目录内没打点的 session（负向语料）照常作为 idle 收进来。
- ⚠️ 通道口径：Chrome 网页版的 `rotationRate` 是 Euler 角速率（alpha 主导），Android 原生 App 是机体陀螺仪
  （β=俯仰、γ=滚转）。**不同端的录制不要混在一个训练集里**；新一轮录制以 Android App 为准。

## 流程

```bash
cd controller/pc-receiver-demo
pip install -r ml/requirements-ml.txt        # numpy + scikit-learn
# CNN 另需 PyTorch（CPU 版即可）：
#   pip install torch --index-url https://download.pytorch.org/whl/cpu

# 0) 没数据时先合成一份自测数据
python -m ml.synth --out recordings_synth

# 0.5)（可选）把滞后的打点对齐到动作能量峰 → labels.aligned.csv
python -m ml.align_labels --recordings recordings            # 先看报告：中位偏移是否接近 0
python -m ml.align_labels --recordings recordings --write    # 写 labels.aligned.csv

# 1) 训练（默认输出到 ml/models/）；对齐后的标签加 --labels-file labels.aligned.csv
python -m ml.train --recordings recordings --model rf
python -m ml.train --recordings recordings --labels-file labels.aligned.csv --model rf
# CNN 对照（需 PyTorch；--out 分开存，别覆盖 RF 的 ml/models）
python -m ml.train --recordings recordings --labels-file labels.aligned.csv --model cnn --out ml/models_cnn
python -m ml.train --recordings recordings --model cnn --out ml/models_cnn --no-augment  # 消融：关增强

# 2) 评估（窗口级 + 连续录制事件级）
python -m ml.evaluate --recordings recordings --model-dir ml/models --continuous
python -m ml.evaluate --recordings recordings --model-dir ml/models_cnn --labels-file labels.aligned.csv --continuous

# 3) 用模型回放一段录制
python -m ml.recognize --csv recordings/<时间戳>/session-1.csv
```

### CNN 训练口径（与 RF 对齐）

- **按 session 的 GroupKFold**：每折只用训练折数据算标准化 mean/std（不泄漏验证集），
  验证折上按 macro-F1 早停并回滚最佳权重，汇总 OOF 预测得到 `metrics.json → window_level_cv`；
  若某折验证集出现训练折没有的类（每类只录在一个 session 时必然发生）→ 跳过 CV 并提示（只训练无 CV）。
- **训练期数据增强**（仅训练折，`--no-augment` 可关）：时间平移 ±12 样本（±200 ms，零填充）、
  陀螺仪三通道幅度缩放 U(1±0.15)、高斯噪声 σ=0.03（标准化空间）。
- 最终模型用全量数据（全量 mean/std）训练，epoch 数取各折最佳 epoch 均值；`meta.json` 存
  `norm_mean / norm_std / class_order`，`recognize.py` / `evaluate.py` 读同一份。

## 文件

| 文件 | 作用 |
| :--- | :--- |
| `features.py` | 20 维特征（训练 / 推理共用同一份实现） |
| `data.py` | CSV + labels → 窗口数据集（60Hz 重采样、按 session 分组、跳无标签目录） |
| `align_labels.py` | 把滞后的打点标签对齐到动作能量峰 → `labels.aligned.csv` |
| `synth.py` | 合成带标注录制（自测管线用；真机数据到位后不需要） |
| `train.py` | 训练（RF / CNN），产出 `models/`（`rf.joblib` / `cnn.pt` + `meta.json` + `metrics.json`） |
| `evaluate.py` | 窗口级混淆矩阵 + 连续录制事件级指标 |
| `recognize.py` | 在线推理 `MLRecognizer` |
| `fast_rf.py` | 把 sklearn RF 拍平成 numpy 数组做单样本快速推理（~0.6 ms） |
| `model_cnn.py` | 1D-CNN 结构定义 |

模型与合成数据不入库（`.gitignore` 已忽略 `ml/models/`、`recordings_synth/`）。
设计细节见 [docs/hardware/ml-design.md](../../../docs/hardware/ml-design.md)。
