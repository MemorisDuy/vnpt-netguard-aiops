"""
KIỂM THỬ CHỨC NĂNG DỰ BÁO TIME-TO-BREACH

Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
Phụ trách phát triển: Lương Tâm Như (AI / ML Engineer)
Phạm vi: Kiểm thử ước lượng thời gian KPI CSSR và Service Drop chạm ngưỡng cảnh báo,
bao gồm kiểm thử hàm xử lý và API POST /predict/time-to-breach.
"""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Đưa thư mục ai-service vào Python path để import module.
AI_SERVICE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AI_SERVICE_DIR))

from app import app
from time_to_breach import estimate_time_to_breach

client = TestClient(app)


def make_history(cssr_values, drop_values):
    """Tạo dữ liệu KPI theo từng giờ để kiểm thử."""
    from datetime import datetime, timedelta, timezone

    start = datetime(2026, 4, 1, tzinfo=timezone.utc)

    return [
        {
            "sta_datetime": (start + timedelta(hours=i)).isoformat(),
            "cssr": cssr,
            "service_drop_all": drop,
        }
        for i, (cssr, drop) in enumerate(
            zip(cssr_values, drop_values)
        )
    ]


def test_cssr_declining_predicts_time_to_breach():
    """CSSR giảm dần và dự kiến chạm ngưỡng 95%."""
    history = make_history(
        cssr_values=[100 - 0.3 * i for i in range(12)],
        drop_values=[1.0] * 12,
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["kpi"] == "cssr"
    assert result["hours_to_breach"] == pytest.approx(5.67, abs=0.02)
    assert result["breach_at"] is not None
    assert 0 <= result["confidence"] <= 1


def test_stable_kpis_return_no_breach_prediction():
    """KPI ổn định, không có xu hướng chạm ngưỡng."""
    history = make_history(
        cssr_values=[98.0] * 12,
        drop_values=[1.0] * 12,
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["hours_to_breach"] is None
    assert result["kpi"] is None
    assert result["breach_at"] is None
    assert result["confidence"] == 0.0


def test_service_drop_increasing_predicts_time_to_breach():
    """Service Drop tăng dần và dự kiến chạm ngưỡng 5%."""
    history = make_history(
        cssr_values=[99.0] * 12,
        drop_values=[1.0 + 0.3 * i for i in range(12)],
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["kpi"] == "service_drop_all"
    assert result["hours_to_breach"] == pytest.approx(2.33, abs=0.02)
    assert result["breach_at"] is not None
    assert 0 <= result["confidence"] <= 1


def test_insufficient_history_returns_no_prediction():
    """Không đủ 3 mốc dữ liệu thì không dự báo."""
    history = make_history(
        cssr_values=[99.0, 98.0],
        drop_values=[1.0, 1.5],
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["hours_to_breach"] is None
    assert result["kpi"] is None


def test_time_to_breach_api_returns_prediction():
    history = make_history(
        cssr_values=[100 - 0.3 * i for i in range(12)],
        drop_values=[1.0] * 12,
    )

    response = client.post(
        "/predict/time-to-breach",
        json={
            "traffic_gb": 2.0,
            "history_12h": history,
        },
    )

    assert response.status_code == 200

    result = response.json()
    assert result["status"] == "success"
    assert result["kpi"] == "cssr"
    assert result["hours_to_breach"] is not None
    assert result["breach_at"] is not None


def test_time_to_breach_api_returns_null_for_stable_kpis():
    history = make_history(
        cssr_values=[98.0] * 12,
        drop_values=[1.0] * 12,
    )

    response = client.post(
        "/predict/time-to-breach",
        json={
            "traffic_gb": 2.0,
            "history_12h": history,
        },
    )

    assert response.status_code == 200

    result = response.json()
    assert result["status"] == "success"
    assert result["hours_to_breach"] is None
    assert result["kpi"] is None
