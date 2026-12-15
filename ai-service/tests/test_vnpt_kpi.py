from pathlib import Path
from math import asin, cos, radians, sin, sqrt
import sys

import pandas as pd
import pytest

SERVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE))

from generate_vnpt_simulated import (
    HOLIDAY_END,
    HOLIDAY_START,
    HOLIDAY_TRAFFIC_MULTIPLIERS,
    TRAIN_START,
    VALIDATION_START,
    TEST_START,
    generate,
)
from vnpt_kpi_etl import DB_COLUMNS, add_cqi_metrics, seed_rows_from_init_sql, snapshot
from vnpt_kpi_rules import A4_FLAGS, HEADERS, a1_flags, consecutive, evaluate, weekly_mean
from time_to_breach import estimate_time_to_breach


@pytest.fixture(scope="module")
def raw():
    return pd.read_csv(SERVICE / "data/vnpt_cell_simulated.csv")


@pytest.fixture(scope="module")
def history(raw):
    return evaluate(raw)


@pytest.mark.parametrize(
    "metric,traffic,cssr,drop,traffic_pct,thput_pct,expected",
    [
        ("cssr", 6, 94.99, 0, 100, 100, True),
        ("cssr", 6, 95, 0, 100, 100, False),
        ("service_drop_all", 6, 99, 5, 100, 100, False),
        ("service_drop_all", .5, 99, 15, 100, 100, True),
        ("traffic_down", 8, 99, 0, 9.99, 100, True),
        ("traffic_down", 8, 99, 0, 10, 100, False),
        ("traffic_up", 4, 99, 0, 450, 100, False),
        ("traffic_up", 4, 99, 0, 450.01, 100, True),
        ("user_dl_avg_thput", 11, 99, 0, 100, 30, False),
        ("user_dl_avg_thput", 11, 99, 0, 100, 29.99, True),
    ],
)
def test_a1_thresholds(metric, traffic, cssr, drop, traffic_pct, thput_pct, expected):
    inputs = (pd.Series([x]) for x in (traffic, cssr, drop, traffic_pct, thput_pct))
    assert bool(a1_flags(*inputs).loc[0, f"anomaly_{metric}"]) == expected


def test_weekly_baseline_ignores_current_and_requires_every_sample():
    hours = pd.date_range("2025-01-01 10:00", periods=13, freq="7D")
    frame = pd.DataFrame({"CELL_NAME": "A", "STA_DATETIME": hours, "value": range(1, 14)})
    assert weekly_mean(frame, "value", 12).iloc[-1] == 6.5
    assert pd.isna(weekly_mean(frame.drop(index=4), "value", 12).iloc[-1])


def test_streak_resets_at_gap_or_ineligible_hour():
    hours = pd.date_range("2025-01-01 06:00", periods=17, freq="h").delete(7)
    frame = pd.DataFrame({"CELL_NAME": "A", "STA_DATETIME": hours})
    eligible = pd.Series(True, index=frame.index)
    eligible.iloc[2] = False
    assert list(frame.loc[consecutive(frame, eligible, 6), "STA_DATETIME"].dt.hour) == [19, 20, 21, 22]


def test_raw_formulas(raw, history):
    assert raw.columns.tolist() == HEADERS
    assert len(HEADERS) == 62
    timestamp = TRAIN_START + pd.Timedelta(hours=159)
    cell = "SIM-01-11-SMA"
    result = history.loc[history.cell_name.eq(cell) & history.sta_datetime.eq(timestamp)].iloc[0]
    sample = raw.loc[
        raw.CELL_NAME.eq(cell) & raw.STA_DATETIME.eq(timestamp.strftime("%d/%m/%Y %H:%M:%S"))
    ].iloc[0]
    assert result.cssr == pytest.approx(100 * (27995 / 29995) * (26000 / 28000) * (24000 / 26000))
    assert result.service_drop_all == pytest.approx(100 * 270 / 1200)
    assert result.traffic_gb == pytest.approx((sample.pmPdcpVolDlDrb + sample.pmPdcpVolUlDrb) / 8e6)
    assert result.user_dl_avg_thput == pytest.approx(40, abs=.001)
    expected_weights = {
        "rrcfailure": 100 * 2000**2 / 29995,
        "s1signallingfailure": 100 * 2000**2 / 28000,
        "erabfailure": 100 * 2000**2 / 26000,
        "hoprepfailure": 100 * 180**2 / 250,
        "hoexefailure": 100 * 120**2 / 250,
        "erabrelabnormal": 100 * 180**2 / 1200,
    }
    for name, expected in expected_weights.items():
        assert result[f"{name}weight"] == pytest.approx(expected)


def test_a4_peak_and_per_province_streaks(history):
    hours = pd.date_range(TRAIN_START + pd.Timedelta(hours=159), periods=8, freq="h")
    end = history[history.sta_datetime.eq(hours[-1])]
    for flag in A4_FLAGS:
        assert set(end.loc[end[flag], "cell_name"]) == {"SIM-01-11-SMA", "SIM-03-11-SMB"}
        hits = history.loc[history[flag] & history.sta_datetime.isin(hours), "sta_datetime"]
        assert hits.min() == hours[7 if flag == "A4_rrcincrease" else 5]
    assert not history.loc[~history.sta_datetime.dt.hour.between(6, 22), A4_FLAGS].any().any()


def test_all_splits_have_all_five_anomalies(history):
    flags = [name for name in history if name.startswith("anomaly_")]
    assert not history.loc[history.sta_datetime.lt(TRAIN_START), "a1_ready"].any()
    for start in (TRAIN_START, VALIDATION_START, TEST_START):
        rows = history.loc[history.sta_datetime.ge(start) & history.sta_datetime.lt(start + pd.Timedelta(days=7))]
        assert rows.a1_ready.all()
        assert rows[flags].any().all()


def test_database_snapshot(tmp_path, history):
    coordinates = tmp_path / "coordinates.csv"
    generate(tmp_path / "raw.csv", coordinates)
    latest = snapshot(history, pd.read_csv(coordinates))
    assert latest.columns.tolist() == DB_COLUMNS
    assert latest.cell_name.is_unique
    assert set(latest.sta_datetime) == {history.sta_datetime.max()}
    assert latest.a4_flags.str.contains("A4_rrcincrease", regex=False).sum() == 2
    init_sql = SERVICE.parents[0] / "database" / "init.sql"
    combined = snapshot(history, pd.read_csv(coordinates), init_sql)
    assert len(combined) == 33
    assert combined.cell_name.is_unique
    seeded = seed_rows_from_init_sql(init_sql)
    assert seeded.azimuth_deg.isna().all()
    assert seeded.cqi_bad_ratio.isna().all()
    assert seeded.loc[seeded.cell_name.eq("4G-CTH013M11-BTE"), "coverage_issue"].iloc[0] == "CONGESTION"
    with pytest.raises(ValueError, match="coordinates"):
        snapshot(history, pd.read_csv(coordinates).iloc[1:])


def test_cqi_weighted_average_bad_ratio_and_zero_denominator():
    columns = [f"pmRadioUeRepCqiDistr_{i}" for i in range(16)]
    row = {column: 0 for column in columns}
    row.update({"pmRadioUeRepCqiDistr_2": 2, "pmRadioUeRepCqiDistr_8": 2})
    raw = pd.DataFrame([{**row, "CELL_NAME": "A", "STA_DATETIME": "2025-01-01 01:00:00"},
                        {**{column: 0 for column in columns}, "CELL_NAME": "B", "STA_DATETIME": "2025-01-01 01:00:00"}])
    history = pd.DataFrame({"cell_name": ["A", "B"], "sta_datetime": pd.to_datetime(["2025-01-01 01:00:00"] * 2),
                            "traffic_percent_hour": [50, 50], "user_dl_avg_thput_percent_hour": [100, 100]})
    result = add_cqi_metrics(history, raw).set_index("cell_name")
    assert result.loc["A", "cqi_avg"] == pytest.approx(5)
    assert result.loc["A", "cqi_bad_ratio"] == pytest.approx(50)
    assert result.loc["A", "coverage_issue"] == "COVERAGE_HOLE"
    assert result.loc["B", "cqi_avg"] == 0
    assert result.loc["B", "cqi_bad_ratio"] == 0
    assert result.loc["B", "coverage_issue"] == "NONE"


def test_congestion_classification_and_simulated_coverage_cases(tmp_path):
    from vnpt_kpi_etl import add_cqi_metrics

    columns = [f"pmRadioUeRepCqiDistr_{i}" for i in range(16)]
    raw = pd.DataFrame([{**{column: (1 if i == 12 else 0) for i, column in enumerate(columns)},
                         "CELL_NAME": name, "STA_DATETIME": "2025-01-01 01:00:00"} for name in ["A", "B"]])
    history = pd.DataFrame({"cell_name": ["A", "B"], "sta_datetime": pd.to_datetime(["2025-01-01 01:00:00"] * 2),
                            "traffic_percent_hour": [120, 150], "user_dl_avg_thput_percent_hour": [100, 99]})
    result = add_cqi_metrics(history, raw)
    assert result.coverage_issue.tolist() == ["NONE", "CONGESTION"]
    generate(tmp_path / "raw.csv", tmp_path / "coordinates.csv")
    coordinates = pd.read_csv(tmp_path / "coordinates.csv")
    assert len(coordinates) == 24
    assert coordinates.beamwidth_deg.eq(65).all()
    generated = pd.read_csv(tmp_path / "raw.csv")
    enriched = add_cqi_metrics(evaluate(generated), generated)
    latest = enriched[enriched.sta_datetime.ge(TEST_START)]
    assert latest.loc[latest.coverage_issue.eq("COVERAGE_HOLE"), "cell_name"].nunique() >= 2
    assert latest.loc[latest.coverage_issue.eq("CONGESTION"), "cell_name"].nunique() >= 2


def test_recent_time_to_breach_scenarios_are_continuous_and_distinct(tmp_path):
    raw_path = tmp_path / "timeseries.csv"
    coordinates_path = tmp_path / "coordinates.csv"
    generate(raw_path, coordinates_path)
    generated = pd.read_csv(raw_path)
    history = evaluate(generated)
    expected = {
        "SIM-02-11-CTO": ("CRITICAL", 0, 2),
        "SIM-04-11-BTE": ("WARNING", 2, 6),
        "SIM-05-11-AGG": ("SAFE", 12, float("inf")),
    }
    recent_rows = {}
    for cell, (severity, low, high) in expected.items():
        series = history.loc[history.cell_name.eq(cell)].tail(12).sort_values("sta_datetime")
        assert len(series) == 12
        assert series.sta_datetime.diff().dropna().eq(pd.Timedelta(hours=1)).all()
        recent_rows[cell] = series
        result = estimate_time_to_breach(series.to_dict("records"), traffic_gb=6.0)
        assert result["severity"] == severity
        if severity == "SAFE":
            assert result["hours_to_breach"] is None or result["hours_to_breach"] > low
            assert series.cssr.iloc[-1] > series.cssr.iloc[0]
        else:
            assert low <= result["hours_to_breach"] < high
    assert recent_rows["SIM-04-11-BTE"].service_drop_all.is_monotonic_increasing


def test_son_idle_neighbors_exist_in_all_four_provinces(tmp_path):
    raw_path = tmp_path / "son.csv"
    coordinates_path = tmp_path / "son_coordinates.csv"
    generate(raw_path, coordinates_path)
    raw = pd.read_csv(raw_path)
    history = add_cqi_metrics(evaluate(raw), raw)
    latest = history.loc[history.sta_datetime.eq(history.sta_datetime.max())].set_index("cell_name")
    coordinates = pd.read_csv(coordinates_path).set_index("cell_name")
    pairs = [
        ("Can Tho", "SIM-02-12-CTO", "SIM-01-13-SMA"),
        ("Ben Tre", "SIM-04-12-BTE", "SIM-03-13-SMB"),
        ("An Giang", "SIM-06-12-AGG", "SIM-05-13-AGG"),
        ("Ho Chi Minh City", "SIM-08-12-HCM", "SIM-07-13-HCM"),
    ]

    for province, congested_name, idle_name in pairs:
        congested = latest.loc[congested_name]
        idle = latest.loc[idle_name]
        assert congested.province == province
        assert congested.traffic_percent_hour >= 85 or congested.coverage_issue == "CONGESTION"
        assert idle.province == province
        assert idle.traffic_percent_hour < 45
        assert idle.cssr >= 97
        lat1, lon1 = map(radians, coordinates.loc[congested_name, ["latitude", "longitude"]])
        lat2, lon2 = map(radians, coordinates.loc[idle_name, ["latitude", "longitude"]])
        dlat, dlon = lat2 - lat1, lon2 - lon1
        value = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
        assert 6371 * 2 * asin(sqrt(value)) <= 3


def test_three_critical_cells_are_available_for_noc_alerts(tmp_path):
    raw_path = tmp_path / "critical.csv"
    generate(raw_path)
    history = evaluate(pd.read_csv(raw_path))
    critical_cells = ("SIM-02-11-CTO", "SIM-04-12-BTE", "SIM-06-12-AGG")

    for cell_name in critical_cells:
        series = history.loc[history.cell_name.eq(cell_name)].tail(12)
        result = estimate_time_to_breach(
            series.to_dict("records"), traffic_gb=float(series.traffic_gb.iloc[-1])
        )
        assert result["severity"] == "CRITICAL"
        assert result["hours_to_breach"] <= 2


def test_holiday_traffic_surge_factors_and_xai_features_are_complete(tmp_path):
    raw_path = tmp_path / "holiday.csv"
    generate(raw_path)
    raw = pd.read_csv(raw_path)
    history = evaluate(raw)
    raw["STA_DATETIME"] = pd.to_datetime(raw.STA_DATETIME, dayfirst=True)
    scored_raw = raw.loc[raw.STA_DATETIME.ge(TEST_START)]
    scored_history = history.loc[history.sta_datetime.ge(TEST_START)]

    kpi_features = (
        "cssr", "service_drop_all", "traffic_gb", "traffic_percent_hour",
        "user_dl_avg_thput", "user_dl_avg_thput_percent_hour",
    )
    counter_features = (
        "pmRrcConnEstabSucc", "pmRrcConnEstabAttReatt", "pmRrcConnEstabAtt",
        "pmS1SigConnEstabSucc", "pmS1SigConnEstabAtt",
        "pmErabEstabSuccInit", "pmErabEstabAttInit",
        "pmErabRelAbnormalEnbAct", "pmErabRelAbnormalMmeAct",
        "pmErabRelNormalEnb", "pmErabRelMme",
        "pmHoPrepSuccLteIntraF", "pmHoPrepAttLteIntraF",
        "pmHoExeSuccLteIntraF", "pmHoExeAttLteIntraF",
        "pmPdcpVolDlDrb", "pmPdcpVolUlDrb", "pmPdcpVolDlDrbLastTTI",
        "pmUeThpTimeDl", "pmUeThpTimeUl",
    )
    assert scored_raw[list(counter_features)].notna().all().all()
    assert scored_history[list(kpi_features)].notna().all().all()

    for cell_name, multiplier in HOLIDAY_TRAFFIC_MULTIPLIERS.items():
        rows = history.loc[
            history.cell_name.eq(cell_name)
            & history.sta_datetime.ge(HOLIDAY_START)
            & history.sta_datetime.lt(HOLIDAY_END)
        ]
        assert len(rows) == 6
        assert rows.traffic_percent_hour.min() >= multiplier * 90


def test_domino_station_pairs_have_opposing_sectors_and_congestion(tmp_path):
    raw_path = tmp_path / "domino.csv"
    coordinates_path = tmp_path / "domino_coordinates.csv"
    generate(raw_path, coordinates_path)
    coordinates = pd.read_csv(coordinates_path).set_index("cell_name")

    def distance_km(left, right):
        lat1, lon1 = map(radians, coordinates.loc[left, ["latitude", "longitude"]])
        lat2, lon2 = map(radians, coordinates.loc[right, ["latitude", "longitude"]])
        dlat, dlon = lat2 - lat1, lon2 - lon1
        value = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
        return 6371 * 2 * asin(sqrt(value))

    for left, right in [
        ("SIM-01-11-SMA", "SIM-02-11-CTO"),
        ("SIM-03-13-SMB", "SIM-04-13-BTE"),
    ]:
        distance = distance_km(left, right)
        assert 1 <= distance <= 2.5
        angle_delta = abs(coordinates.loc[left, "azimuth_deg"] - coordinates.loc[right, "azimuth_deg"])
        assert abs(angle_delta - 180) <= 20

    raw = pd.read_csv(raw_path)
    evaluated = add_cqi_metrics(evaluate(raw), raw)
    recent = evaluated.loc[evaluated.sta_datetime.eq(evaluated.sta_datetime.max())]
    congested = recent.loc[recent.coverage_issue.eq("CONGESTION"), "cell_name"]
    assert "SIM-02-12-CTO" in set(congested)
