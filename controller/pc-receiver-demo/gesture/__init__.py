"""阶段二：PC 端姿态解算 + 钓鱼动作识别（纯标准库，无第三方依赖）。

模块分工：
- config.py    全部阈值集中于此，可被 gesture/config.json 覆盖（调参不改代码）
- filters.py   one-pole IIR / 向量 EMA / dt 钳制
- attitude.py  互补滤波姿态解算（单位向量形式），输出竿仰角 / 滚动 / 质量
- detectors.py 抛竿 / 提竿 / 收线三个阈值状态机（纯函数类，线上与回放共用）
- events.py    pose / event 消息装配
- pipeline.py  把以上串成一条管线（每台手机一个实例）
- recorder.py  CSV 录制
- replay.py / evaluate.py / sweep.py  离线回放、对齐评估、参数网格扫描
"""
