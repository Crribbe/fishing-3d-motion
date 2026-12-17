"""参数网格扫描：对 ★★★ 阈值做笛卡尔扫描，按「全召回 + 零 FP 中延迟最小」排序输出。

用法::

    python -m gesture.sweep recordings/<session>/session-1.csv --labels recordings/<session>/labels.csv \\
        --param cast_a_back_min=10,15,20,25,30,40 \\
        --param lift_t_on=120,150,180,200,250 \\
        --param reel_t_on=100,150,200,250 \\
        --param reel_a_half_min=10,15,20,30,40
"""
from __future__ import annotations

import argparse
import itertools
from pathlib import Path

from .config import CONFIG, load_config
from .evaluate import evaluate


def main() -> None:
    parser = argparse.ArgumentParser(description="阈值网格扫描（按召回/误报/延迟排序）")
    parser.add_argument("session_csv")
    parser.add_argument("--labels", required=True)
    parser.add_argument("--param", action="append", default=[],
                        help="参数=值1,值2,...（可多次指定）")
    parser.add_argument("--max-combos", type=int, default=500)
    args = parser.parse_args()

    dims: dict[str, list[float]] = {}
    for spec in args.param:
        name, _, values = spec.partition("=")
        dims[name] = [float(v) for v in values.split(",")]
    if not dims:
        print("请用 --param 指定至少一个扫描维度")
        return

    keys = list(dims)
    combos = list(itertools.product(*[dims[k] for k in keys]))
    print(f"共 {len(combos)} 组参数")
    if len(combos) > args.max_combos:
        print(f"超过 --max-combos={args.max_combos}，请缩小网格")
        return

    base = load_config()
    results = []
    for combo in combos:
        cfg = dict(base)
        cfg.update(dict(zip(keys, combo)))
        res = evaluate(Path(args.session_csv), Path(args.labels), cfg)
        recall = res["tp"] / res["labels"] if res["labels"] else 0.0
        delay = res["median_delay_ms"] if res["median_delay_ms"] is not None else 99999.0
        results.append((combo, recall, res["fp"], delay))

    # 排序：召回降序 → FP 升序 → 延迟升序
    results.sort(key=lambda r: (-r[1], r[2], r[3]))
    print(f"\n{'参数':<44} {'召回':>6} {'FP':>4} {'中位延迟ms':>10}")
    for combo, recall, fp, delay in results:
        label = " ".join(f"{k}={v:g}" for k, v in zip(keys, combo))
        print(f"{label:<44} {recall:>6.3f} {fp:>4} {delay:>10.1f}")


if __name__ == "__main__":
    main()
