# ==============================================================================
# MODULE: GIẢ LẬP ĐỘT BIẾN LƯU LƯỢNG LỄ TẾT / SỰ KIỆN (#3 - GỢP TUẦN 8-9)
# Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
# Phụ trách: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================
"""Mô phỏng tác động khi lưu lượng tăng đột biến (x1.5, x3, x5) trên các Cell LTE."""

from __future__ import annotations

from pathlib import Path
from typing import Any
import pandas as pd

DEFAULT_SNAPSHOT_PATH = Path(__file__).resolve().parent / "data" / "vnpt_cell_snapshot_cqi_v2.csv"


def _to_float(value: Any, default: float = 0.0) -> float:
    try:
        num = float(value)
        return num if num == num else default
    except (TypeError, ValueError):
        return default


def _load_default_cells(province: str = "ALL") -> list[dict]:
    if not DEFAULT_SNAPSHOT_PATH.exists():
        return []
    df = pd.read_csv(DEFAULT_SNAPSHOT_PATH)
    prov = str(province or "ALL").strip().upper()
    if prov != "ALL":
        if "province_code" in df.columns:
            df = df[df["province_code"].astype(str).str.upper() == prov]
        else:
            df = df[df["cell_name"].astype(str).str.upper().str.endswith(f"-{prov}")]
    return df.to_dict("records")


def simulate_what_if_surge(
    multiplier: float,
    province: str = "ALL",
    cells: list[dict] | None = None,
) -> dict:
    """Giả lập mức suy giảm CSSR và số Cell quá tải mới theo hệ số nhân lưu lượng."""
    mult = max(1.0, min(10.0, _to_float(multiplier, 1.5)))
    prov = str(province or "ALL").strip().upper()
    source_cells = cells if cells is not None else _load_default_cells(prov)

    impacted_cells = []
    high_risk_count = 0
    medium_risk_count = 0
    newly_degraded_count = 0

    for row in source_cells:
        cell_name = str(row.get("cell_name") or "").strip()
        if not cell_name:
            continue
        prov_code = str(row.get("province_code") or cell_name.split("-")[-1]).upper()
        if prov != "ALL" and prov_code != prov:
            continue

        cssr_before = round(max(0.0, min(100.0, _to_float(row.get("cssr"), 98.0))), 2)
        load_before = round(max(0.0, _to_float(row.get("traffic_percent_hour"), 45.0)), 2)
        was_degraded = bool(row.get("is_anomaly")) or cssr_before < 95.0 or load_before >= 120.0

        load_after = round(min(250.0, load_before * mult), 2)
        overload_ratio = max(0.0, (load_after - 80.0) / 100.0)
        cssr_after = round(max(65.0, cssr_before - overload_ratio * 9.5), 2)

        if cssr_after < 95.0 or load_after >= 120.0:
            risk_after = "HIGH"
            high_risk_count += 1
        elif cssr_after < 97.5 or load_after >= 80.0:
            risk_after = "MEDIUM"
            medium_risk_count += 1
        else:
            risk_after = "LOW"

        is_degraded_after = cssr_after < 95.0 or load_after >= 120.0
        if not was_degraded and is_degraded_after:
            newly_degraded_count += 1

        impacted_cells.append(
            {
                "cell_name": cell_name,
                "province_code": prov_code,
                "cssr_before": cssr_before,
                "cssr_after": cssr_after,
                "load_before_pct": load_before,
                "load_after_pct": load_after,
                "risk_after": risk_after,
            }
        )

    impacted_cells.sort(key=lambda item: (-item["load_after_pct"], item["cssr_after"]))

    return {
        "multiplier": round(mult, 2),
        "summary": {
            "total_cells": len(impacted_cells),
            "newly_degraded_count": newly_degraded_count,
            "high_risk_count": high_risk_count,
            "medium_risk_count": medium_risk_count,
        },
        "impacted_cells": impacted_cells,
    }
