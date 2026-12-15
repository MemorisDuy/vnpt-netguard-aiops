# ==============================================================================
# KIỂM THỬ TỰ ĐỘNG CHO 3 MODULE AI GỢP TUẦN 8-9 (SON #9, XAI #2b, WHAT-IF #3)
# Phụ trách: Lương Tâm Như (AI / ML Engineer)
# ==============================================================================
"""Unit & API test cho 3 tính năng AI nâng cao Gộp Tuần 8-9."""

import sys
from pathlib import Path

from fastapi.testclient import TestClient

SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from app import app
from son_optimizer import recommend_son_rebalance
from what_if_simulator import simulate_what_if_surge
from xai_explainer import explain_cell_risk

client = TestClient(app)


def test_son_rebalance_selects_best_idle_neighbor():
    payload = {
        "source_cell": {
            "cell_name": "SIM-08-12-HCM",
            "cssr": 92.4,
            "service_drop_all": 4.8,
            "traffic_gb": 28.0,
            "traffic_percent_hour": 92.0,
        },
        "candidates": [
            {
                "cell_name": "SIM-07-11-HCM",
                "node_name": "SIM-07",
                "cssr": 96.5,
                "service_drop_all": 1.8,
                "traffic_gb": 16.0,
                "traffic_percent_hour": 68.0,
                "distance_m": 950.0,
            },
            {
                "cell_name": "SIM-07-13-HCM",
                "node_name": "SIM-07",
                "cssr": 99.1,
                "service_drop_all": 0.4,
                "traffic_gb": 12.0,
                "traffic_percent_hour": 22.0,
                "distance_m": 1100.0,
            },
        ],
    }
    res = client.post("/predict/son-rebalance", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["recommended_target_cell"] == "SIM-07-13-HCM"
    assert 10.0 <= body["offload_pct"] <= 30.0
    assert body["after"]["source_load_pct"] < body["before"]["source_load_pct"]
    assert body["after"]["source_cssr"] > body["before"]["source_cssr"]
    assert body["after"]["target_load_pct"] <= 75.0


def test_son_rebalance_handles_no_idle_neighbor():
    result = recommend_son_rebalance(
        source_cell={
            "cell_name": "SIM-02-12-CTO",
            "cssr": 93.0,
            "service_drop_all": 4.2,
            "traffic_gb": 20.0,
            "traffic_percent_hour": 89.0,
        },
        candidates=[
            {
                "cell_name": "SIM-01-12-SMA",
                "cssr": 94.0,
                "traffic_gb": 18.0,
                "traffic_percent_hour": 86.0,
                "distance_m": 800.0,
            }
        ],
    )
    assert result["recommended_target_cell"] is None
    assert result["offload_pct"] == 0.0
    assert result["before"] == result["after"]


def test_xai_explain_contributions_sum_to_100():
    payload = {
        "cell_name": "SIM-02-11-CTO",
        "cssr": 91.5,
        "service_drop_all": 6.2,
        "traffic_gb": 22.0,
        "traffic_percent_hour": 88.0,
        "a1_rule_group": "A1_rule_vh",
        "a4_flags": ["A4_erelabnormal"],
    }
    res = client.post("/predict/xai-explain", json=payload)
    assert res.status_code == 200
    body = res.json()
    assert body["cell_name"] == "SIM-02-11-CTO"
    assert 0 <= body["ai_risk_score"] <= 100
    assert len(body["contributions"]) == 4
    total_pct = round(sum(abs(c["impact_pct"]) for c in body["contributions"]), 1)
    assert total_pct == 100.0
    assert any(c["direction"] == "risk_up" for c in body["contributions"])


def test_xai_explain_healthy_cell():
    res = explain_cell_risk(
        {
            "cell_name": "SIM-05-11-AGG",
            "cssr": 99.4,
            "service_drop_all": 0.4,
            "traffic_percent_hour": 30.0,
            "a1_rule_group": "NORMAL",
            "a4_flags": [],
        }
    )
    assert round(sum(abs(c["impact_pct"]) for c in res["contributions"]), 1) == 100.0
    assert "ổn định" in res["summary_vn"].lower()


def test_what_if_surge_increases_degraded_cells():
    base = simulate_what_if_surge(multiplier=1.0, province="ALL")
    surge3 = client.post("/predict/what-if", json={"multiplier": 3.0, "province": "ALL"})
    assert surge3.status_code == 200
    body = surge3.json()
    assert body["multiplier"] == 3.0
    assert body["summary"]["total_cells"] == base["summary"]["total_cells"]
    assert body["summary"]["total_cells"] > 0
    assert body["summary"]["high_risk_count"] >= base["summary"]["high_risk_count"]


def test_what_if_rejects_invalid_multiplier():
    res = client.post("/predict/what-if", json={"multiplier": 25.0, "province": "ALL"})
    assert res.status_code == 422
