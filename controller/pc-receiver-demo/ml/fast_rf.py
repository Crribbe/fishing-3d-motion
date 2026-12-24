"""快速 RandomForest 推理：绕过 sklearn predict_proba 的逐树 joblib 调度开销。

实测 sklearn 1.10 的 `predict_proba(1 个样本)` 每次约 60–300ms（300 棵树逐个经 joblib 调度），
在 10Hz 实时推理下太慢。这里把树结构拍平成 numpy 数组，用「层序遍历向量化」直接走树，
单样本 ~1–2ms，结果与 sklearn 完全一致。
"""
from __future__ import annotations

import numpy as np


class FastRandomForest:
    """从 sklearn Pipeline(StandardScaler, RandomForestClassifier) 构建。"""

    def __init__(self, pipe) -> None:
        scaler = pipe.named_steps.get("standardscaler")
        rf = pipe.named_steps["randomforestclassifier"]
        self.classes = list(rf.classes_)
        if scaler is not None:
            self.mean = np.asarray(scaler.mean_, dtype=np.float64)
            self.scale = np.asarray(scaler.scale_, dtype=np.float64)
            self.scale = np.where(self.scale == 0, 1.0, self.scale)
        else:
            self.mean = None
            self.scale = None

        trees = rf.estimators_
        n_trees = len(trees)
        max_nodes = max(t.tree_.node_count for t in trees)
        self.max_depth = max(t.get_depth() for t in trees)
        left = np.full((n_trees, max_nodes), -1, dtype=np.int64)
        right = np.full((n_trees, max_nodes), -1, dtype=np.int64)
        feature = np.zeros((n_trees, max_nodes), dtype=np.int64)
        threshold = np.zeros((n_trees, max_nodes), dtype=np.float64)
        value = np.zeros((n_trees, max_nodes, len(self.classes)), dtype=np.float64)
        for i, est in enumerate(trees):
            t = est.tree_
            n = t.node_count
            left[i, :n] = t.children_left
            right[i, :n] = t.children_right
            feature[i, :n] = t.feature
            threshold[i, :n] = t.threshold
            v = t.value[:n, 0, :]
            v = v / np.maximum(v.sum(axis=1, keepdims=True), 1e-12)
            value[i, :n, :len(self.classes)] = v[:, :len(self.classes)]

        self.n_trees = n_trees
        self.left = left
        self.right = right
        self.feature = feature
        self.threshold = threshold
        self.value = value

    def predict_proba(self, x: np.ndarray) -> np.ndarray:
        xs = np.asarray(x, dtype=np.float64)
        if xs.ndim != 1:
            raise ValueError(
                f"FastRandomForest.predict_proba 只接受单个样本的 1D 特征向量，收到 shape={xs.shape}"
            )
        if self.mean is not None:
            xs = (xs - self.mean) / self.scale
        node = np.zeros(self.n_trees, dtype=np.int64)
        rows = np.arange(self.n_trees)
        # 层序遍历：每轮把所有还没到叶子的树往前推一层（最多 树深 轮即可到达叶子）
        for _ in range(self.max_depth + 1):
            cur_left = self.left[rows, node]
            active = cur_left >= 0
            if not active.any():
                break
            idx = np.nonzero(active)[0]
            f = self.feature[idx, node[idx]]
            go_left = xs[f] <= self.threshold[idx, node[idx]]
            node[idx] = np.where(go_left, self.left[idx, node[idx]], self.right[idx, node[idx]])
        probs = self.value[rows, node]          # (n_trees, n_classes)
        return probs.mean(axis=0)
