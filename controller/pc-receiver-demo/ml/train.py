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


# CNN 训练期数据增强（与 RF 的 SHIFT_AUG 对等；在标准化后的张量上做）
AUG_SHIFT_SAMPLES = 12      # ±12 样本 = ±200 ms 的时间平移（零填充）
AUG_SCALE_AMP = 0.15        # 陀螺仪三通道随机幅度缩放 U(1±0.15)
AUG_NOISE_STD = 0.03        # 高斯噪声 σ（标准化空间）


def _augment_batch(xb, generator):
    """训练批增强：时间平移 + 陀螺仪幅度缩放 + 高斯噪声。xb: (B, C, L) 已标准化。"""
    import torch

    b = xb.shape[0]
    out = xb.clone()
    if AUG_SHIFT_SAMPLES > 0:
        shifts = torch.randint(-AUG_SHIFT_SAMPLES, AUG_SHIFT_SAMPLES + 1, (b,), generator=generator)
        for i in range(b):
            s = int(shifts[i])
            if s > 0:
                out[i, :, s:] = xb[i, :, :-s]
                out[i, :, :s] = 0
            elif s < 0:
                out[i, :, :s] = xb[i, :, -s:]
                out[i, :, s:] = 0
    if AUG_SCALE_AMP > 0:
        scale = 1.0 + (torch.rand((b, 1, 1), generator=generator) * 2 - 1) * AUG_SCALE_AMP
        out[:, 3:, :] = out[:, 3:, :] * scale
    if AUG_NOISE_STD > 0:
        out = out + torch.randn(out.shape, generator=generator) * AUG_NOISE_STD
    return out


def train_cnn(windows: np.ndarray, y: np.ndarray, groups: np.ndarray,
              out_dir: Path, seed: int = 42, epochs: int = 80, patience: int = 20,
              augment: bool = True) -> dict:
    """1D-CNN 训练。

    - **按 session 的 GroupKFold**（与 RF 同口径）：每折只用训练折统计量做标准化
      （避免全量 mean/std 带来的泄漏），训练折内做增强 + 验证折早停，汇总 OOF 预测给
      `window_level_cv`；若某折验证集含训练折里没有的类别（例如每类只录在一个 session），
      跳过交叉验证并明确提示——此时退化为全量训练固定 epoch，无诚实泛化指标。
    - 最终模型用全量数据（全量 mean/std）+ 交叉验证得到的最佳 epoch 均值训练。
    """
    try:
        import torch
        import torch.nn as nn
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("CNN 需要 PyTorch：在 venv 里执行 pip install torch（CPU 版即可）；或先用 --model rf") from exc

    from sklearn.metrics import f1_score
    from sklearn.model_selection import GroupKFold

    from .model_cnn import build_cnn

    torch.manual_seed(seed)
    np.random.seed(seed)
    torch.set_num_threads(1)

    class_order = list(CLASSES)
    idx_of = {c: i for i, c in enumerate(class_order)}
    y = np.asarray(y)
    y_idx = np.array([idx_of[c] for c in y], dtype=np.int64)
    batch_size = 64

    def make_tensors(tr_mask: np.ndarray, va_mask: np.ndarray | None):
        """用训练折的 mean/std 把窗口标准化并转成 (n, 6, 90) 张量。"""
        mean, std = channel_stats(windows[tr_mask])
        xn = ((windows - mean) / std).astype(np.float32)
        xn = np.ascontiguousarray(np.transpose(xn, (0, 2, 1)))      # (n, 6, 90)
        xtr = torch.from_numpy(xn[tr_mask])
        ytr = torch.from_numpy(y_idx[tr_mask])
        if va_mask is None or not np.any(va_mask):
            return xtr, ytr, None, None, mean, std
        return xtr, ytr, torch.from_numpy(xn[va_mask]), torch.from_numpy(y_idx[va_mask]), mean, std

    def class_weights(y_tr: np.ndarray):
        counts = np.bincount(y_tr, minlength=len(class_order)).astype(np.float32)
        return torch.tensor(counts.sum() / (len(counts) * np.maximum(counts, 1)), dtype=torch.float32)

    def fit_model(xtr, ytr, xva, yva, seed_fold: int, epochs_limit: int):
        """训练一个 CNN。有验证集时按验证 macro-F1 早停并回滚最佳权重。"""
        model = build_cnn(N_CHANNELS, len(class_order))
        opt = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-4)
        criterion = nn.CrossEntropyLoss(weight=class_weights(ytr.numpy()))
        gen = torch.Generator().manual_seed(seed_fold)
        best_state, best_f1, best_epoch, bad = None, -1.0, 0, 0
        last_loss = float("nan")
        epoch = 0
        for epoch in range(1, epochs_limit + 1):
            model.train()
            perm = torch.randperm(len(ytr), generator=gen)
            for i in range(0, len(ytr), batch_size):
                bidx = perm[i:i + batch_size]
                xb = xtr[bidx]
                yb = ytr[bidx]
                if augment:
                    xb = _augment_batch(xb, gen)
                opt.zero_grad()
                loss = criterion(model(xb), yb)
                loss.backward()
                opt.step()
                last_loss = float(loss.item())
            if xva is not None:
                model.eval()
                with torch.inference_mode():
                    pred = model(xva).argmax(dim=1).numpy()
                f1 = float(f1_score(yva.numpy(), pred, average="macro",
                                    labels=list(range(len(class_order))), zero_division=0))
                if f1 > best_f1:
                    best_f1, best_epoch, bad = f1, epoch, 0
                    best_state = {k: v.clone() for k, v in model.state_dict().items()}
                else:
                    bad += 1
                    if bad >= patience:
                        break
            if epoch % 10 == 0 or epoch == 1:
                print(f"  epoch {epoch:>3}  loss={last_loss:.4f}"
                      + (f"  val_macroF1={best_f1:.3f}" if xva is not None else ""))
        if best_state is not None:
            model.load_state_dict(best_state)
        info = {"best_f1": round(best_f1, 4) if xva is not None else None,
                "best_epoch": best_epoch if xva is not None else epoch,
                "epochs_run": epoch}
        return model, info

    # ---------------- 交叉验证（按 session 分组，与 RF 同口径） ----------------
    uniq = sorted(set(groups))
    n_splits = min(5, len(uniq))
    folds = list(GroupKFold(n_splits=n_splits).split(windows, y, groups)) if n_splits >= 2 else []
    # 若某折验证集出现训练折没有的类别，该折无法评估（每类只录在一个 session 时必然发生）
    cv_valid = bool(folds) and all(not (set(y[va]) - set(y[tr])) for tr, va in folds)

    metrics: dict = {
        "model": "cnn", "n_windows": int(len(y)),
        "augment": bool(augment),
    }
    final_epochs = epochs
    if cv_valid:
        y_true_all: list[str] = []
        y_pred_all: list[str] = []
        best_epochs: list[int] = []
        for k, (tr, va) in enumerate(folds):
            xtr, ytr, xva, yva, _, _ = make_tensors(tr, va)
            model_k, info_k = fit_model(xtr, ytr, xva, yva, seed + k, epochs)
            model_k.eval()
            with torch.inference_mode():
                pred = model_k(xva).argmax(dim=1).numpy()
            y_true_all.extend(class_order[i] for i in y_idx[va])
            y_pred_all.extend(class_order[i] for i in pred)
            best_epochs.append(max(1, int(info_k["best_epoch"])))
        metrics["window_level_cv"] = _window_report(y_true_all, y_pred_all)
        metrics["cv_folds"] = len(folds)
        _print_report(metrics["window_level_cv"], f"CNN · {len(folds)} 折 GroupKFold（按 session 分组）")
        # 最终模型用各折最佳 epoch 的均值训练
        final_epochs = max(1, int(round(float(np.mean(best_epochs)))))
    else:
        metrics["window_level_cv"] = None
        if folds:
            metrics["cv_skipped"] = "some classes appear in only one session"
            print("⚠ GroupKFold 跳过：有类别只出现在单个 session 中（验证折里的类别在训练折里没有样本）。")
            print("  → 跨 session 泛化评估要等下次录制时把多种动作混在同一个 session 里再做。")
        else:
            metrics["cv_skipped"] = "fewer than 2 session groups"
            print("（只有 1 个 session 组，跳过交叉验证）")

    # ---------------- 最终模型（全量数据） ----------------
    full_mask = np.ones(len(y), dtype=bool)
    xtr, ytr, _, _, mean, std = make_tensors(full_mask, None)
    model, info = fit_model(xtr, ytr, None, None, seed, final_epochs)
    metrics["epochs_final"] = final_epochs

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
        "augment": {"shift_samples": AUG_SHIFT_SAMPLES, "scale_amp": AUG_SCALE_AMP,
                    "noise_std": AUG_NOISE_STD} if augment else None,
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    (out_dir / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"已保存 CNN 模型 → {out_dir / 'cnn.pt'}")
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(description="训练手势分类器（RF 主模型 / CNN 对照）")
    parser.add_argument("--recordings", required=True, help="录制数据根目录（含各个时间戳子目录）")
    parser.add_argument("--model", choices=["rf", "cnn"], default="rf", help="模型类型（默认 rf）")
    parser.add_argument("--labels-file", default="labels.csv",
                        help="标签文件名（默认 labels.csv；对齐后的标签用 labels.aligned.csv）")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="模型输出目录（默认 ml/models/）")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=80, help="CNN 最大训练轮数（默认 80）")
    parser.add_argument("--patience", type=int, default=20, help="CNN 早停耐心（默认 20）")
    parser.add_argument("--no-augment", action="store_true", help="关闭 CNN 训练期数据增强（消融用）")
    args = parser.parse_args()

    windows, y, groups = build_dataset(Path(args.recordings), args.labels_file)
    print(f"数据集: {len(windows)} 个窗口 | 分组: {sorted(set(groups))}")
    print("类别分布:", dict(Counter(y.tolist())))

    if args.model == "rf":
        train_rf(windows, y, groups, Path(args.out), seed=args.seed)
    else:
        train_cnn(windows, y, groups, Path(args.out), seed=args.seed,
                  epochs=args.epochs, patience=args.patience, augment=not args.no_augment)


if __name__ == "__main__":
    main()
