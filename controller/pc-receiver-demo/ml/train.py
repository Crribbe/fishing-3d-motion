"""训练入口：从录制数据训练手势分类器。

用法::

    python -m ml.synth --out recordings_synth          # 没有真机数据时先生成合成数据自测
    python -m ml.train --recordings recordings_synth --model rf
    python -m ml.train --recordings recordings --model cnn   # 需已装 PyTorch

产出（默认 ml/models/）：
    rf.joblib / cnn.pt   模型
    meta.json            类别顺序、窗口/步长、特征名等
    metrics.json         交叉验证 / 验证集指标
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np

from .data import channel_stats, build_dataset
from .features import (WINDOW, HOP, N_CHANNELS, CLASSES, FEATURE_NAMES,
                       extract_features_batch)

DEFAULT_OUT = Path(__file__).resolve().parent / "models"


def _window_report(y_true, y_pred) -> dict:
    """窗口级分类报告：per-class precision/recall/f1 + 混淆矩阵。"""
    from sklearn.metrics import precision_recall_fscore_support, confusion_matrix

    labels = list(CLASSES)
    p, r, f, s = precision_recall_fscore_support(
        y_true, y_pred, labels=labels, average=None, zero_division=0)
    cm = confusion_matrix(y_true, y_pred, labels=labels)
    metrics = {}
    for i, c in enumerate(labels):
        metrics[c] = {
            "precision": round(float(p[i]), 3),
            "recall": round(float(r[i]), 3),
            "f1": round(float(f[i]), 3),
            "support": int(s[i]),
        }
    return {"per_class": metrics, "confusion_matrix": cm.tolist(), "labels": labels}


def _print_report(report: dict, title: str) -> None:
    print(f"\n== {title} ==")
    for c, m in report["per_class"].items():
        print(f"  {c:<5} P={m['precision']:.2f} R={m['recall']:.2f} F1={m['f1']:.2f}  n={m['support']}")
    print("  混淆矩阵 (行=真实, 列=预测):", report["labels"])
    for row in report["confusion_matrix"]:
        print("   ", row)


def train_rf(windows: np.ndarray, y: np.ndarray, groups: np.ndarray,
             out_dir: Path, seed: int = 42) -> dict:
    from sklearn.ensemble import RandomForestClassifier
    from sklearn.model_selection import GroupKFold
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    import joblib

    x = extract_features_batch(windows)
    y = np.asarray(y)
    metrics: dict = {"model": "rf", "n_windows": int(len(y))}

    uniq = sorted(set(groups))
    n_splits = min(5, len(uniq))
    if n_splits >= 2:
        gkf = GroupKFold(n_splits=n_splits)
        folds = list(gkf.split(x, y, groups))
        # 检查 GroupKFold 是否可用：若某个验证折里出现了训练折里完全没有的类别，
        # 该折无法评估（例如"每个动作只录在一个 session 里"的数据组织方式）
        cv_valid = all(not (set(y[va]) - set(y[tr])) for tr, va in folds)
        if cv_valid:
            y_true_all: list = []
            y_pred_all: list = []
            for tr, va in folds:
                pipe = make_pipeline(
                    StandardScaler(),
                    RandomForestClassifier(n_estimators=300, max_depth=8,
                                           class_weight="balanced_subsample",
                                           random_state=seed),
                )
                pipe.fit(x[tr], y[tr])
                y_true_all.extend(list(y[va]))
                y_pred_all.extend(list(pipe.predict(x[va])))
            metrics["window_level_cv"] = _window_report(y_true_all, y_pred_all)
            _print_report(metrics["window_level_cv"], f"RF · {n_splits} 折 GroupKFold（按 session 分组）")
        else:
            metrics["window_level_cv"] = None
            metrics["cv_skipped"] = "some classes appear in only one session"
            print("⚠ GroupKFold 跳过：有类别只出现在单个 session 中（验证折里的类别在训练折里没有样本）。")
            print("  → 跨 session 泛化评估要等下次录制时把多种动作混在同一个 session 里再做。")
            print("  → 现在只能报告训练集内（回放）指标，见 ml.evaluate --continuous。")
    else:
        metrics["window_level_cv"] = None
        print("（只有 1 个 session 组，跳过交叉验证）")

    final = make_pipeline(
        StandardScaler(),
        RandomForestClassifier(n_estimators=300, max_depth=8,
                               class_weight="balanced_subsample",
                               random_state=seed),
    )
    final.fit(x, y)
    out_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(final, out_dir / "rf.joblib")

    rf = final.named_steps["randomforestclassifier"]
    metrics["feature_importance"] = (
        {name: round(float(v), 5) for name, v in zip(FEATURE_NAMES, rf.feature_importances_)}
    )
    meta = {
        "model": "rf",
        "classes": list(CLASSES),
        "class_order": list(final.classes_),          # 概率列顺序（sklearn 按字母排序）
        "window": WINDOW,
        "hop": HOP,
        "n_channels": N_CHANNELS,
        "feature_names": list(FEATURE_NAMES),
        "n_windows": int(len(y)),
        "groups": uniq,
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    (out_dir / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"已保存 RF 模型 → {out_dir / 'rf.joblib'}")
    return metrics


def train_cnn(windows: np.ndarray, y: np.ndarray, groups: np.ndarray,
              out_dir: Path, seed: int = 42, epochs: int = 80, patience: int = 20) -> dict:
    try:
        import torch
        import torch.nn as nn
        from torch.utils.data import DataLoader, TensorDataset
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("CNN 需要 PyTorch：在 venv 里执行 pip install torch（CPU 版即可）；或先用 --model rf") from exc

    from .model_cnn import build_cnn

    torch.manual_seed(seed)
    np.random.seed(seed)
    torch.set_num_threads(1)

    class_order = list(CLASSES)
    idx_of = {c: i for i, c in enumerate(class_order)}
    y_idx = np.array([idx_of[c] for c in y], dtype=np.int64)

    mean, std = channel_stats(windows)
    x_np = ((windows - mean) / std).astype(np.float32)
    x_np = np.transpose(x_np, (0, 2, 1))                    # (n, 6, 90)

    uniq = sorted(set(groups))
    if len(uniq) >= 2:
        val_mask = groups == uniq[-1]                       # 最后一个 session 作验证集
        tr_mask = ~val_mask
    else:                                                   # 只有一组：全量训练，无验证
        val_mask = np.zeros(len(y), dtype=bool)
        tr_mask = ~val_mask
    has_val = bool(val_mask.any())

    counts = np.bincount(y_idx[tr_mask], minlength=len(class_order)).astype(np.float32)
    weights = torch.tensor(counts.sum() / (len(counts) * np.maximum(counts, 1)), dtype=torch.float32)
    criterion = nn.CrossEntropyLoss(weight=weights)

    model = build_cnn(N_CHANNELS, len(class_order))
    opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
    loader = DataLoader(
        TensorDataset(torch.from_numpy(x_np[tr_mask]), torch.from_numpy(y_idx[tr_mask])),
        batch_size=64, shuffle=True,
    )
    val_x = torch.from_numpy(x_np[val_mask]) if has_val else None
    val_y = y_idx[val_mask]

    from sklearn.metrics import f1_score
    best_f1 = -1.0
    best_state = None
    bad = 0
    for epoch in range(1, epochs + 1):
        model.train()
        for xb, yb in loader:
            opt.zero_grad()
            loss = criterion(model(xb), yb)
            loss.backward()
            opt.step()
        if has_val:
            model.eval()
            with torch.inference_mode():
                pred = model(val_x).argmax(dim=1).numpy()
            f1 = float(f1_score(val_y, pred, average="macro", labels=list(range(len(class_order))), zero_division=0))
            if f1 > best_f1:
                best_f1 = f1
                best_state = {k: v.clone() for k, v in model.state_dict().items()}
                bad = 0
            else:
                bad += 1
                if bad >= patience:
                    break
        if epoch % 10 == 0 or epoch == 1:
            print(f"  epoch {epoch:>3}  loss={loss.item():.4f}" + (f"  val_macroF1={best_f1:.3f}" if has_val else ""))

    if best_state is not None:
        model.load_state_dict(best_state)

    metrics: dict = {"model": "cnn", "n_windows": int(len(y)), "epochs_run": epoch}
    if has_val:
        model.eval()
        with torch.inference_mode():
            pred = model(val_x).argmax(dim=1).numpy()
        y_true_names = [class_order[i] for i in val_y]
        y_pred_names = [class_order[i] for i in pred]
        metrics["window_level_holdout"] = _window_report(y_true_names, y_pred_names)
        _print_report(metrics["window_level_holdout"], "CNN · 留出 session 验证")
    else:
        metrics["window_level_holdout"] = None

    out_dir.mkdir(parents=True, exist_ok=True)
    torch.save({"state_dict": model.state_dict(), "class_order": class_order}, out_dir / "cnn.pt")
    meta = {
        "model": "cnn",
        "classes": list(CLASSES),
        "class_order": class_order,
        "window": WINDOW,
        "hop": HOP,
        "n_channels": N_CHANNELS,
        "norm_mean": [round(float(v), 6) for v in mean],
        "norm_std": [round(float(v), 6) for v in std],
        "n_windows": int(len(y)),
        "groups": uniq,
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    (out_dir / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"已保存 CNN 模型 → {out_dir / 'cnn.pt'}")
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(description="训练手势分类器（RF 主模型 / CNN 对照）")
    parser.add_argument("--recordings", required=True, help="录制数据根目录（含各个时间戳子目录）")
    parser.add_argument("--model", choices=["rf", "cnn"], default="rf", help="模型类型（默认 rf）")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="模型输出目录（默认 ml/models/）")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    windows, y, groups = build_dataset(Path(args.recordings))
    print(f"数据集: {len(windows)} 个窗口 | 分组: {sorted(set(groups))}")
    print("类别分布:", dict(Counter(y.tolist())))

    if args.model == "rf":
        train_rf(windows, y, groups, Path(args.out), seed=args.seed)
    else:
        train_cnn(windows, y, groups, Path(args.out), seed=args.seed)


if __name__ == "__main__":
    main()
