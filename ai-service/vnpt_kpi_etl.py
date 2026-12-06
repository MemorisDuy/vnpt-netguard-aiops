"""Read an Ericsson workbook or CSV, export history and a database snapshot."""

import argparse
import os
from pathlib import Path
import subprocess

import pandas as pd
from pandas.api.types import is_datetime64_any_dtype, is_float_dtype, is_integer_dtype

from vnpt_kpi_rules import A4_FLAGS, evaluate


SHEET = "PMS_4G_MN_Raw_Counter_ERICSSON"
CQI_BAD_MAX = 6
COVERAGE_HOLE_CQI_BAD_RATIO_MIN = 30
COVERAGE_HOLE_TRAFFIC_MAX = 80
CONGESTION_TRAFFIC_MIN = 120
DB_COLUMNS = """
node_name cell_name enodeb_id cell_id province province_code latitude longitude
azimuth_deg beamwidth_deg cqi_avg cqi_bad_ratio coverage_issue
cssr service_drop_all traffic_gb traffic_percent_hour user_dl_avg_thput
user_dl_avg_thput_percent_hour a1_rule_group a4_flags is_anomaly sta_datetime
""".split()


def add_cqi_metrics(history, raw):
    """Attach weighted CQI distribution metrics to each evaluated cell-hour."""
    bins = [f"pmRadioUeRepCqiDistr_{index}" for index in range(16)]
    counts = raw[bins].apply(pd.to_numeric)
    total = counts.sum(axis=1)
    cqi_avg = counts.mul(range(16), axis=1).sum(axis=1).div(total.where(total.ne(0))).fillna(0)
    bad = counts.iloc[:, :CQI_BAD_MAX + 1].sum(axis=1)
    cqi_bad_ratio = (100 * bad.div(total.where(total.ne(0)))).fillna(0)
    metrics = raw[["CELL_NAME", "STA_DATETIME"]].copy()
    metrics["STA_DATETIME"] = pd.to_datetime(metrics["STA_DATETIME"], dayfirst=True)
    metrics["cqi_avg"] = cqi_avg
    metrics["cqi_bad_ratio"] = cqi_bad_ratio
    out = history.merge(metrics.rename(columns={"CELL_NAME": "cell_name", "STA_DATETIME": "sta_datetime"}),
                        on=["cell_name", "sta_datetime"], how="left", validate="one_to_one")
    out["coverage_issue"] = "NONE"
    hole = out.cqi_bad_ratio.ge(COVERAGE_HOLE_CQI_BAD_RATIO_MIN) & out.traffic_percent_hour.lt(COVERAGE_HOLE_TRAFFIC_MAX)
    congestion = out.traffic_percent_hour.ge(CONGESTION_TRAFFIC_MIN) & out.user_dl_avg_thput_percent_hour.lt(100)
    out.loc[hole, "coverage_issue"] = "COVERAGE_HOLE"
    out.loc[~hole & congestion, "coverage_issue"] = "CONGESTION"
    return out


def snapshot(history, coordinates, init_sql=None):
    latest = history.sort_values("sta_datetime").drop_duplicates("cell_name", keep="last").copy()
    for column, default in (("cqi_avg", 0), ("cqi_bad_ratio", 0), ("coverage_issue", "NONE")):
        if column not in latest:
            latest[column] = default
    latest = latest.merge(
        coordinates[["cell_name", "latitude", "longitude", "azimuth_deg", "beamwidth_deg"]],
        on="cell_name", how="left", validate="one_to_one",
    )
    valid = latest.latitude.between(-90, 90) & latest.longitude.between(-180, 180)
    if not valid.all():
        raise ValueError("Missing or invalid coordinates for " + ", ".join(latest.loc[~valid, "cell_name"]))
    # The DB column holds one group. Operational alerts take precedence.
    latest["a1_rule_group"] = "NORMAL"
    latest.loc[~latest.a1_ready, "a1_rule_group"] = "INSUFFICIENT_DATA"
    latest.loc[latest.a1_rule_kt, "a1_rule_group"] = "A1_rule_kt"
    latest.loc[latest.a1_rule_vh, "a1_rule_group"] = "A1_rule_vh"
    latest["a4_flags"] = [
        "{" + ",".join(name for name, active in zip(A4_FLAGS, row) if active) + "}"
        for row in latest[A4_FLAGS].itertuples(index=False, name=None)
    ]
    rows = latest[DB_COLUMNS]
    if init_sql:
        seeds = seed_rows_from_init_sql(init_sql)
        for column in seeds.columns[seeds.isna().all()]:
            dtype = rows[column].dtype
            if is_integer_dtype(dtype):
                seeds[column] = pd.Series(pd.array([pd.NA] * len(seeds), dtype="Int64"), index=seeds.index)
            elif is_float_dtype(dtype):
                seeds[column] = pd.Series(float("nan"), index=seeds.index, dtype=dtype)
            elif is_datetime64_any_dtype(dtype):
                seeds[column] = pd.Series(pd.NaT, index=seeds.index, dtype=dtype)
        rows = pd.concat([rows, seeds], ignore_index=True)
        if rows.cell_name.duplicated().any() or len(rows) != 33:
            raise ValueError("Expected a unique 33-cell handoff after adding the nine init.sql cells")
    return rows


def seed_rows_from_init_sql(sql_path):
    """Read the nine catalog seed cells from init.sql without inventing CQI or azimuth."""
    text = Path(sql_path).read_text(encoding="utf-8")
    start = text.index("-- 5. Nạp 9 Cell mẫu")
    end = text.index("-- 6. ĐỒNG BỘ 24 CELL MÔ PHỎNG", start)
    values = []
    for line in text[start:end].splitlines():
        line = line.strip()
        if not line.startswith("('"):
            continue
        body = line[1:].rstrip(",")[:-1]
        fields, current = [], []
        quoted = False
        bracket_depth = 0
        index = 0
        while index < len(body):
            char = body[index]
            if char == "'":
                if quoted and index + 1 < len(body) and body[index + 1] == "'":
                    current.extend((char, char))
                    index += 2
                    continue
                quoted = not quoted
            elif not quoted and char == "[":
                bracket_depth += 1
            elif not quoted and char == "]":
                bracket_depth -= 1
            if char == "," and not quoted and bracket_depth == 0:
                fields.append("".join(current).strip())
                current = []
            else:
                current.append(char)
            index += 1
        fields.append("".join(current).strip())
        if len(fields) != 17:
            raise ValueError("Unexpected network_cells seed row in database/init.sql")
        values.append(fields)
    if len(values) != 9:
        raise ValueError(f"Expected 9 VNPT seed cells in database/init.sql, found {len(values)}")

    rows = []
    for item in values:
        node, cell, enodeb, cell_id, province, province_code, lat, lon, cssr, drop, traffic, traffic_pct, thput, thput_pct, group, flags, anomaly = item
        traffic_pct, thput_pct = float(traffic_pct), float(thput_pct)
        issue = "CONGESTION" if traffic_pct >= CONGESTION_TRAFFIC_MIN and thput_pct < 100 else "NONE"
        flag_values = flags.removeprefix("ARRAY[").removesuffix("]").split(",")
        flag_values = [flag.strip().strip("'") for flag in flag_values if flag.strip()]
        rows.append({
            "node_name": node.strip("'"), "cell_name": cell.strip("'"),
            "enodeb_id": int(enodeb), "cell_id": int(cell_id),
            "province": province.strip("'"), "province_code": province_code.strip("'"),
            "latitude": float(lat), "longitude": float(lon), "azimuth_deg": pd.NA,
            "beamwidth_deg": pd.NA, "cqi_avg": pd.NA, "cqi_bad_ratio": pd.NA,
            "coverage_issue": issue, "cssr": float(cssr), "service_drop_all": float(drop),
            "traffic_gb": float(traffic), "traffic_percent_hour": traffic_pct,
            "user_dl_avg_thput": float(thput), "user_dl_avg_thput_percent_hour": thput_pct,
            "a1_rule_group": group.strip("'"), "a4_flags": "{" + ",".join(flag_values) + "}",
            "is_anomaly": anomaly.upper() == "TRUE", "sta_datetime": pd.NaT,
        })
    return pd.DataFrame(rows, columns=DB_COLUMNS)


def load_snapshot(rows):
    """Use psql connection settings from the environment."""
    columns = ", ".join(DB_COLUMNS)
    updates = ", ".join(f"{name} = EXCLUDED.{name}" for name in DB_COLUMNS if name != "cell_name")
    sql = (
        "BEGIN;\n"
        "CREATE TEMP TABLE vnpt_import AS SELECT * FROM network_cells WITH NO DATA;\n"
        f"COPY vnpt_import ({columns}) FROM STDIN WITH (FORMAT csv, HEADER true);\n"
        + rows.to_csv(index=False, lineterminator="\n")
        + "\\.\n"
        + f"INSERT INTO network_cells ({columns}) SELECT {columns} FROM vnpt_import\n"
        + f"ON CONFLICT (cell_name) DO UPDATE SET {updates}\n"
        + "WHERE EXCLUDED.sta_datetime >= network_cells.sta_datetime "
        + "OR network_cells.sta_datetime IS NULL;\nCOMMIT;\n"
    )
    subprocess.run(
        ["psql", "-X", "-w", "-v", "ON_ERROR_STOP=1"],
        input=sql.encode("utf-8"), env={**os.environ, "PGCLIENTENCODING": "UTF8"},
        check=True,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("--history", type=Path, required=True)
    parser.add_argument("--coordinates", type=Path)
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--init-sql", type=Path, help="Append the nine catalog cells defined in database/init.sql")
    parser.add_argument("--load", action="store_true", help="Upsert the snapshot with psql")
    args = parser.parse_args()
    if bool(args.coordinates) != bool(args.snapshot) or (args.load and not args.snapshot):
        parser.error("--coordinates and --snapshot are required together and for --load")
    if args.init_sql and not args.snapshot:
        parser.error("--init-sql requires --coordinates and --snapshot")

    raw = (
        pd.read_excel(args.raw, sheet_name=SHEET)
        if args.raw.suffix.lower() == ".xlsx"
        else pd.read_csv(args.raw)
    )
    history = add_cqi_metrics(evaluate(raw), raw)
    rows = snapshot(history, pd.read_csv(args.coordinates), args.init_sql) if args.snapshot else None
    history.to_csv(args.history, index=False)
    if rows is not None:
        rows.to_csv(args.snapshot, index=False)
        if args.load:
            load_snapshot(rows)


if __name__ == "__main__":
    main()
