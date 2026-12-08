
"""
Ước lượng thời gian KPI chạm ngưỡng cảnh báo bằng hồi quy tuyến tính.
Phụ trách phát triển: Lương Tâm Như (AI / ML Engineer)
"""

from datetime import timedelta

import numpy as np
import pandas as pd


def get_breach_thresholds(traffic_gb: float) -> dict:
    """Lấy ngưỡng CSSR và Service Drop theo luật A1 đang dùng trong app.py."""
    if traffic_gb < 0:
        raise ValueError("traffic_gb không được âm.")

    if traffic_gb >= 1:
        return {"cssr": 95.0, "service_drop_all": 5.0}

    if traffic_gb >= 0.1:
        return {"cssr": 90.0, "service_drop_all": 10.0}

    return {"cssr": 75.0, "service_drop_all": 20.0}


def _estimate_kpi_trend(
    frame: pd.DataFrame,
    kpi: str,
    threshold: float,
    direction: str,
) -> dict | None:
    """Ước lượng thời gian KPI chạm ngưỡng theo xu hướng 12 giờ."""

    data = frame[["sta_datetime", kpi]].dropna().copy()

    if len(data) < 3:
        return None

    # Quy đổi thời gian thành số giờ tính từ mốc đầu tiên.
    start_time = data["sta_datetime"].iloc[0]
    hours = (
        data["sta_datetime"] - start_time
    ).dt.total_seconds().to_numpy() / 3600

    values = data[kpi].to_numpy(dtype=float)

    if len(np.unique(hours)) < 3:
        return None

    # Tính đường xu hướng bằng hồi quy tuyến tính.
    slope, intercept = np.polyfit(hours, values, 1)

    predicted = intercept + slope * hours
    residual_sum = np.sum((values - predicted) ** 2)
    total_sum = np.sum((values - values.mean()) ** 2)

    # R² thể hiện mức độ phù hợp của đường xu hướng.
    if total_sum == 0:
        confidence = 1.0 if residual_sum < 1e-9 else 0.0
    else:
        confidence = float(
            np.clip(1 - residual_sum / total_sum, 0.0, 1.0)
        )

    current_value = float(values[-1])
    latest_time = data["sta_datetime"].iloc[-1]

    # Nếu KPI đã vượt ngưỡng thì thời gian đến ngưỡng được tính là 0,
    # kể cả khi KPI đang có xu hướng hồi phục.
    already_breached = (
        current_value < threshold
        if direction == "down"
        else current_value > threshold
    )

    if already_breached:
        return {
            "hours_to_breach": 0.0,
            "kpi": kpi,
            "breach_at": latest_time.isoformat(),
            "confidence": round(confidence, 4),
        }

    # Bỏ qua độ dốc quá nhỏ do sai số tính toán của hồi quy.
    # CSSR chỉ dự báo khi đang giảm; Service Drop chỉ dự báo khi đang tăng.
    slope_epsilon = 1e-9

    if direction == "down" and slope >= -slope_epsilon:
        return None

    if direction == "up" and slope <= slope_epsilon:
        return None

    # Ước lượng số giờ còn lại trước khi KPI chạm ngưỡng.
    hours_to_breach = (threshold - current_value) / slope

    if not np.isfinite(hours_to_breach) or hours_to_breach <= 0:
        return None

    try:
        breach_time = latest_time + timedelta(
            hours=float(hours_to_breach)
        )
    except OverflowError:
        return None

    return {
        "hours_to_breach": round(float(hours_to_breach), 2),
        "kpi": kpi,
        "breach_at": breach_time.isoformat(),
        "confidence": round(confidence, 4),
    }


def estimate_time_to_breach(
    history: list[dict],
    traffic_gb: float,
) -> dict:
    """
    Ước lượng KPI nào sẽ chạm ngưỡng trước.

    Trả về hours_to_breach = None nếu không có xu hướng vi phạm.
    """

    if not history:
        return {
            "hours_to_breach": None,
            "kpi": None,
            "breach_at": None,
            "confidence": 0.0,
        }

    frame = pd.DataFrame(history)

    required_columns = {
        "sta_datetime",
        "cssr",
        "service_drop_all",
    }

    if not required_columns.issubset(frame.columns):
        raise ValueError(
            "history cần có sta_datetime, cssr, service_drop_all."
        )

    frame["sta_datetime"] = pd.to_datetime(
        frame["sta_datetime"],
        utc=True,
        errors="coerce",
    )

    for column in ("cssr", "service_drop_all"):
        frame[column] = pd.to_numeric(frame[column], errors="coerce")

    frame = frame.dropna(
        subset=["sta_datetime", "cssr", "service_drop_all"]
    )

    if len(frame) < 3:
        return {
            "hours_to_breach": None,
            "kpi": None,
            "breach_at": None,
            "confidence": 0.0,
        }

    # Sắp xếp thời gian, gộp các bản ghi trùng timestamp.
    frame = (
        frame.groupby("sta_datetime", as_index=False)[
            ["cssr", "service_drop_all"]
        ]
        .mean()
        .sort_values("sta_datetime")
    )

    latest_time = frame["sta_datetime"].iloc[-1]
    frame = frame[
        frame["sta_datetime"] >= latest_time - pd.Timedelta(hours=12)
    ].reset_index(drop=True)

    if len(frame) < 3:
        return {
            "hours_to_breach": None,
            "kpi": None,
            "breach_at": None,
            "confidence": 0.0,
        }

    thresholds = get_breach_thresholds(traffic_gb)

    candidates = []

    cssr_result = _estimate_kpi_trend(
        frame,
        "cssr",
        thresholds["cssr"],
        "down",
    )

    drop_result = _estimate_kpi_trend(
        frame,
        "service_drop_all",
        thresholds["service_drop_all"],
        "up",
    )

    if cssr_result is not None:
        candidates.append(cssr_result)

    if drop_result is not None:
        candidates.append(drop_result)

    if not candidates:
        return {
            "hours_to_breach": None,
            "kpi": None,
            "breach_at": None,
            "confidence": 0.0,
        }

    # Chọn KPI dự kiến chạm ngưỡng sớm nhất.
    return min(
        candidates,
        key=lambda item: item["hours_to_breach"],
    )
