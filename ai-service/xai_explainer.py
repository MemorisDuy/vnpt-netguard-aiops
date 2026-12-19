# ==============================================================================
# MODULE: GIẢI THÍCH QUYẾT ĐỊNH AI - EXPLAINABLE AI (#2b - GỢP TUẦN 8-9)
# Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
# Phụ trách: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================
"""Tính tỷ trọng % đóng góp từng KPI vào điểm rủi ro AI của một Cell LTE."""

from __future__ import annotations

from typing import Any


def _to_float(value: Any, default: float = 0.0) -> float:
    """Chuyển đổi giá trị đầu vào sang float an toàn, tránh lỗi NaN/None."""
    try:
        num = float(value)
        return num if num == num else default
    except (TypeError, ValueError):
        return default


def explain_cell_risk(cell: dict) -> dict:
    """Tính % đóng góp chuẩn hóa (tổng = 100%) giải thích nguyên nhân rủi ro AI."""
    cell_name = str(cell.get("cell_name") or "UNKNOWN").strip()
    cssr = max(0.0, min(100.0, _to_float(cell.get("cssr"), 98.0)))
    drop = max(0.0, min(100.0, _to_float(cell.get("service_drop_all"), 1.0)))
    load = max(0.0, _to_float(cell.get("traffic_percent_hour"), 45.0))
    a1_group = str(cell.get("a1_rule_group") or "NORMAL").strip()
    a4_flags = cell.get("a4_flags") or []
    a4_count = len(a4_flags) if isinstance(a4_flags, list) else (1 if str(a4_flags).strip() else 0)

    # Tính độ lớn tác động thô và hướng ảnh hưởng (kéo rủi ro tăng hoặc giảm)
    cssr_gap = max(0.0, 98.5 - cssr)
    cssr_mag = max(1.0, cssr_gap * 5.0 if cssr < 97.0 else (cssr - 96.0) * 1.8)
    cssr_dir = "risk_up" if cssr < 97.0 else "risk_down"

    drop_mag = max(1.0, drop * 4.2 if drop > 2.5 else (3.0 - drop) * 1.5)
    drop_dir = "risk_up" if drop > 2.5 else "risk_down"

    load_mag = max(1.0, (load - 65.0) * 0.7 if load >= 70.0 else (75.0 - load) * 0.3)
    load_dir = "risk_up" if load >= 70.0 else "risk_down"

    rule_active = a4_count > 0 or a1_group in {"A1_rule_vh", "A1_rule_kt"}
    rule_mag = max(1.0, (a4_count * 6.0 + (8.0 if a1_group != "NORMAL" else 0.0)) if rule_active else 2.5)
    rule_dir = "risk_up" if rule_active else "risk_down"

    raw_items = [
        ("cssr", "Tỷ lệ kết nối thành công (CSSR)", round(cssr, 2), cssr_mag, cssr_dir),
        ("service_drop_all", "Tỷ lệ rớt kết nối (Service Drop)", round(drop, 2), drop_mag, drop_dir),
        ("traffic_percent_hour", "Tải lưu lượng giờ cao điểm (%)", round(load, 2), load_mag, load_dir),
        ("a4_rule_signals", "Cờ bất thường Tầng 1 / Tầng 2 (A1/A4)", a4_count, rule_mag, rule_dir),
    ]

    total_mag = sum(item[3] for item in raw_items) or 1.0
    contributions = []
    for feat, label_vn, val, mag, direction in raw_items:
        pct = round((mag / total_mag) * 100.0, 1)
        contributions.append(
            {
                "feature": feat,
                "label_vn": label_vn,
                "value": val,
                "impact_pct": pct,
                "direction": direction,
            }
        )

    # Cân chỉnh phần làm tròn lên yếu tố lớn nhất để tổng |impact_pct| luôn bằng 100.0%
    diff = round(100.0 - sum(c["impact_pct"] for c in contributions), 1)
    if diff != 0.0 and contributions:
        max_idx = max(range(len(contributions)), key=lambda i: contributions[i]["impact_pct"])
        contributions[max_idx]["impact_pct"] = round(contributions[max_idx]["impact_pct"] + diff, 1)

    contributions.sort(key=lambda c: c["impact_pct"], reverse=True)

    provided_score = cell.get("ai_risk_score")
    if provided_score is not None:
        ai_risk_score = round(max(0.0, min(100.0, _to_float(provided_score, 50.0))), 1)
    else:
        raw_score = 15.0 + cssr_gap * 6.0 + drop * 5.0 + max(0.0, load - 65.0) * 0.4 + (15.0 if rule_active else 0.0)
        ai_risk_score = round(max(5.0, min(99.0, raw_score)), 1)

    up_drivers = [c for c in contributions if c["direction"] == "risk_up"]
    if up_drivers:
        top = up_drivers[0]
        summary_vn = (
            f"Cell {cell_name} có điểm rủi ro {ai_risk_score}/100; "
            f"yếu tố kéo rủi ro cao nhất là {top['label_vn']} ({top['impact_pct']}%)."
        )
    else:
        summary_vn = (
            f"Cell {cell_name} vận hành ổn định (điểm rủi ro {ai_risk_score}/100), "
            "các KPI chính đều nằm trong vùng an toàn."
        )

    return {
        "cell_name": cell_name,
        "ai_risk_score": ai_risk_score,
        "summary_vn": summary_vn,
        "contributions": contributions,
    }
