"""1D-CNN 对照模型（PyTorch 可选依赖；未安装 torch 时调用 build_cnn 会报 ImportError）。

输入 (batch, 6, 90)：6 通道 = acc_xyz + rot_alpha/beta/gamma（已按训练集均值/标准差标准化）。
结构（约 70k 参数）::

    Conv1d(6→32, k=9, pad=4) + BN + ReLU → MaxPool(2)       # 90 → 45
    Conv1d(32→64, k=7, pad=3) + BN + ReLU → MaxPool(2)      # 45 → 22
    Conv1d(64→64, k=5, pad=2) + BN + ReLU
    → 全局最大池化 ∥ 全局平均池化（128） ∥ 最后 4 个时间步展平（256）
    → 拼接（384） → Dropout(0.4) → Linear(384→64) + ReLU → Dropout(0.3) → Linear(64→n_classes)

为什么拼「最后 4 个时间步」：训练语义是「窗口结尾这一刻是否刚发生动作」。
只有全局 max/avg 池化时网络是平移不变的——分不清「动作刚发生（窗口尾部）」和
「动作在 1 秒前发生过（窗口前半段）」，连续动作时概率一直高、迟滞不释放
（实测连续回放 lift 只触发 1/17）。尾部特征让网络能感知动作相对窗口结尾的位置。

来源：docs/hardware/ml-design.md。
"""
from __future__ import annotations

TAIL_STEPS = 4


def build_cnn(n_channels: int = 6, n_classes: int = 4):
    """构建 1D-CNN。需要已安装 torch。"""
    import torch
    import torch.nn as nn

    class GestureCNN(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.features = nn.Sequential(
                nn.Conv1d(n_channels, 32, kernel_size=9, padding=4),
                nn.BatchNorm1d(32),
                nn.ReLU(inplace=True),
                nn.MaxPool1d(2),
                nn.Conv1d(32, 64, kernel_size=7, padding=3),
                nn.BatchNorm1d(64),
                nn.ReLU(inplace=True),
                nn.MaxPool1d(2),
                nn.Conv1d(64, 64, kernel_size=5, padding=2),
                nn.BatchNorm1d(64),
                nn.ReLU(inplace=True),
            )
            self.head = nn.Sequential(
                nn.Dropout(0.4),
                nn.Linear(64 + 64 + 64 * TAIL_STEPS, 64),
                nn.ReLU(inplace=True),
                nn.Dropout(0.3),
                nn.Linear(64, n_classes),
            )

        def forward(self, x):
            h = self.features(x)                              # (B, 64, 22)
            pooled = torch.cat([h.max(dim=2).values, h.mean(dim=2)], dim=1)   # (B, 128)
            tail = h[:, :, -TAIL_STEPS:].flatten(1)                            # (B, 256)
            return self.head(torch.cat([pooled, tail], dim=1))

    return GestureCNN()
