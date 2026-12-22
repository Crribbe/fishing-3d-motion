# ml — 手势分类器（阶段二·ML）

与规则状态机（`gesture/`）并行的第二条动作识别路线：**用录制数据训练分类器**。

- 主方案：**20 维物理可解释特征 + RandomForest**（小样本下最稳；特征重要性可直接写报告）
- 对照：**1D-CNN**（PyTorch，输入 90×6 原始窗口）
- 两者共用同一数据管道、同一事件化逻辑（EMA 平滑 + 迟滞阈值 + 冷却）与同一评估口径（按 session 分组）

## 数据

来自 `server.py --record` 的录制目录：`session-*.csv` + `labels.csv`（手机页打点按钮生成）。

- 窗口：90 样本（1.5 s @ 60 Hz）；步长 6 样本（100 ms）→ 推理 10 Hz
- 通道：`acc_x/y/z`（含重力）+ `rot_alpha/beta/gamma`（不用 accg / orient）
- 标签：`cast` / `lift` / `reel`（`reel_start`→`reel_stop` 之间取窗口）+ `idle`（避开手势窗口）
- 分组：按 session 分组做 GroupKFold，防同一段手势的窗口跨训练/验证泄漏

## 流程

```bash
cd controller/pc-receiver-demo
pip install -r ml/requirements-ml.txt        # numpy + scikit-learn（CNN 另需 torch）

# 0) 没数据时先合成一份自测数据
python -m ml.synth --out recordings_synth

# 1) 训练（默认输出到 ml/models/）
python -m ml.train --recordings recordings --model rf
# CNN 对照（需 PyTorch）
python -m ml.train --recordings recordings --model cnn --out ml/models_cnn

# 2) 评估（窗口级 + 连续录制事件级）
python -m ml.evaluate --recordings recordings --model-dir ml/models --continuous

# 3) 用模型回放一段录制
python -m ml.recognize --csv recordings/<时间戳>/session-1.csv
```

## 文件

| 文件 | 作用 |
| :--- | :--- |
| `features.py` | 20 维特征（训练 / 推理共用同一份实现） |
| `data.py` | CSV + labels → 窗口数据集（60Hz 重采样、按 session 分组） |
| `synth.py` | 合成带标注录制（自测管线用；真机数据到位后不需要） |
| `train.py` | 训练（RF / CNN），产出 `models/`（`rf.joblib` / `cnn.pt` + `meta.json` + `metrics.json`） |
| `evaluate.py` | 窗口级混淆矩阵 + 连续录制事件级指标 |
| `recognize.py` | 在线推理 `MLRecognizer` |
| `model_cnn.py` | 1D-CNN 结构定义 |

模型与合成数据不入库（`.gitignore` 已忽略 `ml/models/`、`recordings_synth/`）。
设计细节见 [docs/hardware/ml-design.md](../../../docs/hardware/ml-design.md)。
