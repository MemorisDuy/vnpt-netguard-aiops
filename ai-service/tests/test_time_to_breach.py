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


def test_forecast_t_plus_1h_and_t_plus_3h():
    """Kiểm tra dự báo CSSR và Service Drop tại T+1h, T+3h."""
    history = make_history(
        cssr_values=[100 - 0.3 * i for i in range(12)],
        drop_values=[1.0 + 0.1 * i for i in range(12)],
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["t_plus_1h"]["cssr"] == pytest.approx(96.4)
    assert result["t_plus_3h"]["cssr"] == pytest.approx(95.8)

    assert result["t_plus_1h"]["service_drop_all"] == pytest.approx(2.2)
    assert result["t_plus_3h"]["service_drop_all"] == pytest.approx(2.4)


def test_severity_critical():
    """Thời gian chạm ngưỡng không quá 2 giờ."""
    history = make_history(
        cssr_values=[98.75 - 0.3 * i for i in range(12)],
        drop_values=[1.0] * 12,
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["hours_to_breach"] == pytest.approx(1.5)
    assert result["severity"] == "CRITICAL"


def test_severity_warning():
    """Thời gian chạm ngưỡng trên 2 đến 6 giờ."""
    history = make_history(
        cssr_values=[98.3 - 0.2 * i for i in range(12)],
        drop_values=[1.0] * 12,
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["hours_to_breach"] == pytest.approx(5.5)
    assert result["severity"] == "WARNING"


def test_severity_safe():
    """Không có xu hướng KPI chạm ngưỡng."""
    history = make_history(
        cssr_values=[98.0] * 12,
        drop_values=[1.0] * 12,
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["severity"] == "SAFE"


def test_short_history_returns_forecast_without_error():
    """Lịch sử ít hơn 12 điểm vẫn xử lý an toàn."""
    history = make_history(
        cssr_values=[100.0, 99.0, 98.0],
        drop_values=[1.0, 1.5, 2.0],
    )

    result = estimate_time_to_breach(history, traffic_gb=2.0)

    assert result["t_plus_1h"]["cssr"] == pytest.approx(97.0)
    assert result["t_plus_3h"]["cssr"] == pytest.approx(95.0)
    assert result["severity"] in ("CRITICAL", "WARNING", "SAFE")


def test_time_to_breach_api_returns_v2_forecast():
    """API trả đầy đủ forecast và severity của phiên bản v2."""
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
    assert "t_plus_1h" in result
    assert "t_plus_3h" in result
    assert "severity" in result

    assert result["t_plus_1h"]["cssr"] is not None
    assert result["t_plus_3h"]["cssr"] is not None

    assert result["severity"] in [
        "CRITICAL",
        "WARNING",
        "SAFE",
    ]
