"""CSV 录制：把线上吃到的原始消息与算法输出落盘，供 replay / evaluate / sweep 离线使用。

每次启动 server --record 建一个目录 recordings/<YYYY-MM-DD_HH-MM-SS>/，
每台手机连接写一对文件：session-<n>.csv + meta-<n>.json。
"""
from __future__ import annotations

import csv
import json
from datetime import datetime
from pathlib import Path

COLUMNS = [
    "pc_t_ms", "type", "seq", "phone_t_ms",
    "acc_x", "acc_y", "acc_z", "accg_x", "accg_y", "accg_z",
    "rot_alpha", "rot_beta", "rot_gamma", "interval_ms",
    "ori_alpha", "ori_beta", "ori_gamma",
    "rod_tilt", "rod_dir", "roll_rate", "roll_deg", "quality",
    "event_name", "event_confidence", "detail_json",
]


def _num(v) -> str:
    if isinstance(v, (int, float)):
        return str(v)
    return ""


class SessionRecorder:
    """一个手机连接对应一个 SessionRecorder。"""

    def __init__(self, out_dir: Path, session_index: int, config: dict) -> None:
        self.csv_path = out_dir / f"session-{session_index}.csv"
        self.meta_path = out_dir / f"meta-{session_index}.json"
        self.config = config
        self.rows = 0
        self.meta: dict = {"device": None, "ua": None, "row_counts": {}, "config": config}
        self._file = open(self.csv_path, "w", newline="", encoding="utf-8")
        self._writer = csv.writer(self._file)
        self._writer.writerow(COLUMNS)

    def set_hello(self, device: str | None, ua: str | None) -> None:
        self.meta["device"] = device
        self.meta["ua"] = ua

    def write(self, pc_t_ms: float, message: dict) -> None:
        """motion / orient / pose / event 都走这一个入口（type 列区分）。"""
        mtype = message.get("type")
        row = [f"{pc_t_ms:.3f}", mtype, _num(message.get("seq")), _num(message.get("t")) if mtype in ("motion", "orient") else ""]
        acc = message.get("acc") or {}
        accg = message.get("accg") or {}
        rot = message.get("rot") or {}
        ori = (message if mtype == "orient" else {})
        row += [_num(acc.get("x")), _num(acc.get("y")), _num(acc.get("z")),
                _num(accg.get("x")), _num(accg.get("y")), _num(accg.get("z"))]
        row += [_num(rot.get("alpha")), _num(rot.get("beta")), _num(rot.get("gamma")),
                _num(message.get("interval"))]
        row += [_num(ori.get("alpha")), _num(ori.get("beta")), _num(ori.get("gamma"))]
        if mtype == "pose":
            row += [_num(message.get("rod_tilt")), _num(message.get("rod_dir")),
                    _num(message.get("roll_rate")), _num(message.get("roll_deg")),
                    str(message.get("quality") or "")]
        else:
            row += ["", "", "", "", ""]
        if mtype == "event":
            detail = message.get("detail") or {}
            row += [str(message.get("name") or ""), _num(message.get("confidence")),
                    json.dumps(detail, ensure_ascii=False)]
        else:
            row += ["", "", ""]
        self._writer.writerow(row)
        self.rows += 1
        self.meta["row_counts"][mtype] = self.meta["row_counts"].get(mtype, 0) + 1
        if self.rows % 300 == 0:
            self._file.flush()

    def close(self) -> None:
        self._file.close()
        self.meta["rows"] = self.rows
        self.meta_path.write_text(json.dumps(self.meta, ensure_ascii=False, indent=1), encoding="utf-8")


def new_session_dir(base: Path) -> Path:
    stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    out_dir = base / stamp
    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir
