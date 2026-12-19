# ==============================================================================
# MODULE: ĐỀ XUẤT SAN TẢI SON BEFORE VS AFTER (#9 - GỢP TUẦN 8-9)
# Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
# Phụ trách: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================
"""Bộ tối ưu san tải SON cho các Cell LTE đang bị nghẽn lưu lượng."""

from __future__ import annotations

from typing import Any


def _to_float(value: Any, default: float = 0.0) -> float:
    """Chuyển đổi giá trị đầu vào sang float an toàn, tránh lỗi NaN/None."""
    try:
        num = float(value)
        return num if num == num else default
    except (TypeError, ValueError):
        return default


def recommend_son_rebalance(
    source_cell: dict,
    candidates: list[dict] | None = None,
) -> dict:
    """Chọn Cell hàng xóm rảnh tải tối ưu nhất và tính KPI Before vs After."""
    src_name = str(source_cell.get("cell_name") or "").strip()
    src_cssr = _to_float(source_cell.get("cssr"), 95.0)
    src_drop = _to_float(source_cell.get("service_drop_all"), 3.0)
    src_traffic_gb = max(0.1, _to_float(source_cell.get("traffic_gb"), 12.0))
    src_load = max(0.0, _to_float(source_cell.get("traffic_percent_hour"), 85.0))

    # Lọc các Cell hàng xóm đạt ngưỡng rảnh tải (< 75%) và CSSR ổn định (>= 95%)
    valid_candidates = []
    for cand in candidates or []:
        cand_name = str(cand.get("cell_name") or "").strip()
        if not cand_name or cand_name.upper() == src_name.upper():
            continue
        cand_load = max(0.0, _to_float(cand.get("traffic_percent_hour"), 100.0))
        cand_cssr = _to_float(cand.get("cssr"), 98.0)
        cand_dist = max(1.0, _to_float(cand.get("distance_m"), 1500.0))
        if cand_load >= 75.0 or cand_cssr < 95.0:
            continue
        score = (100.0 - cand_load) * 0.6 + cand_cssr * 0.25 - (cand_dist / 3000.0) * 15.0
        valid_candidates.append((score, cand))

    if not valid_candidates:
        before_state = {
            "source_load_pct": round(src_load, 2),
            "target_load_pct": 0.0,
            "source_cssr": round(src_cssr, 2),
            "source_drop": round(src_drop, 2),
        }
        return {
            "recommended_target_cell": None,
            "offload_pct": 0.0,
            "transfer_gb": 0.0,
            "reason_vn": (
                "Không tìm thấy Cell hàng xóm rảnh tải phù hợp "
                "(yêu cầu tải < 75% và CSSR >= 95%)."
            ),
            "before": before_state,
            "after": dict(before_state),
        }

    valid_candidates.sort(key=lambda item: item[0], reverse=True)
    best = valid_candidates[0][1]
    tgt_name = str(best.get("cell_name")).strip()
    tgt_load = max(0.0, _to_float(best.get("traffic_percent_hour"), 30.0))
    tgt_traffic_gb = max(0.5, _to_float(best.get("traffic_gb"), 8.0))
    tgt_dist = _to_float(best.get("distance_m"), 1200.0)

    # Tính tỷ lệ san tải (10%-30%) sao cho Cell đích sau khi nhận tải không vượt 75%
    max_safe_target_gain_gb = max(0.5, tgt_traffic_gb * max(0.05, (75.0 - tgt_load) / max(1.0, tgt_load)))
    max_safe_offload_pct = (max_safe_target_gain_gb / src_traffic_gb) * 100.0
    desired_offload_pct = min(30.0, max(10.0, (src_load - 65.0) * 0.6))
    offload_pct = round(max(10.0, min(30.0, desired_offload_pct, max_safe_offload_pct)), 1)

    transfer_gb = round(src_traffic_gb * (offload_pct / 100.0), 2)
    src_load_after = round(max(10.0, src_load * (1.0 - offload_pct / 100.0)), 2)
    tgt_load_after = round(
        min(75.0, tgt_load * (1.0 + transfer_gb / tgt_traffic_gb)),
        2,
    )
    src_cssr_after = round(min(99.9, src_cssr + (offload_pct / 100.0) * 12.0), 2)
    src_drop_after = round(max(0.2, src_drop * (1.0 - offload_pct / 120.0)), 2)

    return {
        "recommended_target_cell": tgt_name,
        "offload_pct": offload_pct,
        "transfer_gb": transfer_gb,
        "reason_vn": (
            f"Đề xuất chuyển {offload_pct}% lưu lượng ({transfer_gb} GB) từ {src_name} "
            f"sang hàng xóm rảnh tải {tgt_name} (cách {round(tgt_dist)} m, tải {round(tgt_load, 1)}%)."
        ),
        "before": {
            "source_load_pct": round(src_load, 2),
            "target_load_pct": round(tgt_load, 2),
            "source_cssr": round(src_cssr, 2),
            "source_drop": round(src_drop, 2),
        },
        "after": {
            "source_load_pct": src_load_after,
            "target_load_pct": tgt_load_after,
            "source_cssr": src_cssr_after,
            "source_drop": src_drop_after,
        },
    }
