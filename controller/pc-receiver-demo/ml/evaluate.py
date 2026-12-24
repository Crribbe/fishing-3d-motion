"""评估：窗口级分类报告 + 连续录制上的事件级指标。

用法::

    python -m ml.evaluate --recordings recordings_synth --model-dir ml/models
    python -m ml.evaluate --recordings recordings_synth --model-dir ml/models --continuous
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

from .features import CLASSES, extract_features_batch
from .train import _window_report

DEFAULT_MODEL_DIR = Path(__file__).resolve().parent / "models"


def load_predict_proba(model_dir: Path):
    """返回 (predict_proba(windows) -> (proba, class_order), meta)。"""
    model_dir = Path(model_dir)
    meta = json.loads((model_dir / "meta.json").read_text(encoding="utf-8"))
    class_order = list(meta.get("class_order") or CLASSES)

    if meta["model"] == "rf":
        import joblib
        pipe = joblib.load(model_dir / "rf.joblib")

        def predict(windows):
            return pipe.predict_proba(extract_features_batch(windows)), class_order

        return predict, meta

    import torch
    from .model_cnn import build_cnn

    mean = np.asarray(meta["norm_mean"], dtype=np.float32)
    std = np.asarray(meta["norm_std"], dtype=np.float32)
    ckpt = torch.load(model_dir / "cnn.pt", map_location="cpu")
    net = build_cnn(6, len(class_order))
    net.load_state_dict(ckpt["state_dict"])
    net.eval()

    def predict(windows):
        x = ((windows - mean) / std).astype(np.float32)
        x = np.transpose(x, (0, 2, 1))
        with torch.inference_mode():
            return torch.softmax(net(torch.from_numpy(x)), dim=1).numpy(), class_order

    return predict, meta


def evaluate_windows(recordings: Path, model_dir: Path, labels_name: str = "labels.csv") -> dict:
    """窗口级：在所有 session 上跑模型 → per-class P/R/F1 + 混淆矩阵。"""
    from .data import build_dataset
    windows, y, groups = build_dataset(Path(recordings), labels_name)
    predict, _ = load_predict_proba(Path(model_dir))
    proba, class_order = predict(windows)
    pred = [class_order[i] for i in proba.argmax(axis=1)]
    return _window_report(list(y), pred)


def _match_window_ms(gesture: str) -> float:
    return 400.0 if gesture in ("cast", "lift") else 1500.0


def evaluate_continuous(recordings: Path, model_dir: Path, labels_name: str = "labels.csv") -> dict:
    """事件级：把 MLRecognizer 当在线系统跑一遍连续录制，与打点对齐。"""
    from .data import discover_sessions, load_session
    from .recognize import MLRecognizer, run_session

    rec = MLRecognizer(model_dir)
    results: dict[str, dict] = {}
    for name, csv_path, labels_path in discover_sessions(Path(recordings), labels_name):
        session = load_session(name, csv_path, labels_path)
        if not session.labels:
            continue
        events = run_session(rec, session)
        # reel 的 tick 只是动画提示，不参与事件匹配（与规则检测器一致：tick 不算独立事件）
        events = [e for e in events
                  if not (e["name"] == "reel" and (e.get("detail") or {}).get("phase") == "tick")]
        labels = [l for l in session.labels
                  if l["gesture"] in ("cast", "lift", "reel_start", "reel_stop")]
        used: set[int] = set()
        delays: list[float] = []
        fn_labels: list[dict] = []
        for lab in labels:
            target = lab["gesture"]
            win = _match_window_ms(target)
            best = None
            for i, ev in enumerate(events):
                if i in used:
                    continue
                if ev["name"] == "reel":
                    phase = (ev.get("detail") or {}).get("phase")
                    key = "reel_stop" if phase == "stop" else "reel_start"
                else:
                    key = ev["name"]
                if key != target:
                    continue
                d = ev["t"] - lab["t"]
                if abs(d) <= win and (best is None or abs(d) < abs(best[0])):
                    best = (d, i)
            if best is not None:
                delays.append(best[0])
                used.add(best[1])
            else:
                fn_labels.append(lab)
        results[name] = {
            "labels": len(labels),
            "tp": len(delays),
            "fn": len(fn_labels),
            "fp": len(events) - len(used),
            "median_delay_ms": round(float(np.median(delays)), 1) if delays else None,
            "delays_ms": [round(float(d), 1) for d in delays],
        }
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="评估 ML 手势模型")
    parser.add_argument("--recordings", required=True)
    parser.add_argument("--model-dir", default=str(DEFAULT_MODEL_DIR))
    parser.add_argument("--labels-file", default="labels.csv",
                        help="标签文件名（默认 labels.csv；对齐后的标签用 labels.aligned.csv）")
    parser.add_argument("--continuous", action="store_true", help="同时做连续录制的事件级评估")
    args = parser.parse_args()

    report = evaluate_windows(Path(args.recordings), Path(args.model_dir), args.labels_file)
    print("== 窗口级评估（注意：若模型就是用这批数据训练的，这是训练集内指标）==")
    for c, m in report["per_class"].items():
        print(f"  {c:<5} P={m['precision']:.2f} R={m['recall']:.2f} F1={m['f1']:.2f}  n={m['support']}")
    print("  混淆矩阵 (行=真实, 列=预测):", report["labels"])
    for row in report["confusion_matrix"]:
        print("   ", row)

    if args.continuous:
        print("\n== 事件级评估（连续录制回放）==")
        results = evaluate_continuous(Path(args.recordings), Path(args.model_dir), args.labels_file)
        for name, r in results.items():
            print(f"  {name}: TP={r['tp']} FN={r['fn']} FP={r['fp']} "
                  f"中位延迟={r['median_delay_ms']} ms")
        print(json.dumps(results, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
