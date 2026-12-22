"""1D-CNN 对照模型（PyTorch 可选依赖；未安装 torch 时调用 build_cnn 会报 ImportError）。

输入 (batch, 6, 90)：6 通道 = acc_xyz + rot_alpha/beta/gamma（已按训练集均值/标准差标准化）。
结构（约 45k 参数）::

    Conv1d(6→32, k=9, pad=4) + BN + ReLU → MaxPool(2)
    Conv1d(32→64, k=7, pad=3) + BN + ReLU → MaxPool(2)
    Conv1d(64→64, k=5, pad=2) + BN + ReLU
    → 全局最大池化 ∥ 全局平均池化（128）
    → Dropout(0.4) → Linear(128→64) + ReLU → Dropout(0.3) → Linear(64→n_classes)

来源：docs/hardware/ml-design.md。
"""
from __future__ import annotations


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
                nn.Linear(128, 64),
                nn.ReLU(inplace=True),
                nn.Dropout(0.3),
                nn.Linear(64, n_classes),
            )

        def forward(self, x):
            h = self.features(x)                              # (B, 64, W')
            h = torch.cat([h.max(dim=2).values, h.mean(dim=2)], dim=1)   # (B, 128)
            return self.head(h)

    return GestureCNN()
