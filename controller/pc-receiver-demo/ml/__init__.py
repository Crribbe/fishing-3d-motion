"""阶段二·ML：手势分类器（从录制数据训练，与规则状态机互为对照 / 兜底）。

模块：
- features.py   20 维物理可解释特征（RF 与在线推理共用同一份实现）
- data.py       录制 CSV + labels.csv → (窗口, 标签) 数据集；60Hz 重采样；按 session 分组
- model_cnn.py  1D-CNN 对照模型（PyTorch，可选依赖）
- train.py      训练入口：python -m ml.train --model rf|cnn
- evaluate.py   评估：窗口级混淆矩阵 + 连续录制的事件级指标
- recognize.py  在线推理：环形缓冲 + 10Hz 推理 + EMA / 迟滞 / 冷却
- synth.py      合成带标签录制数据（没有真机数据时自测整条管线）
"""
