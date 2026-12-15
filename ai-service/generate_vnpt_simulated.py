"""Generate anonymous, reproducible Ericsson counters and cell coordinates."""

import argparse
import csv
from datetime import datetime, timedelta
from pathlib import Path
from random import Random

from vnpt_kpi_rules import HEADERS


START = datetime(2025, 1, 6)
WEEK = timedelta(weeks=1)
TRAIN_START = START + 12 * WEEK
VALIDATION_START = START + 13 * WEEK
TEST_START = START + 14 * WEEK
HOURS = 15 * 7 * 24 - 1
BEAMWIDTH_DEG = 65
TIME_TO_BREACH_HOURS = 12
HOLIDAY_START = TEST_START + timedelta(days=2, hours=8)
HOLIDAY_END = HOLIDAY_START + timedelta(hours=6)
HOLIDAY_TRAFFIC_MULTIPLIERS = {
    "SIM-08-11-HCM": 1.5,
    "SIM-03-12-SMB": 3.0,
    "SIM-05-12-AGG": 5.0,
}

# Each province has two sites and three sectors per site. The first and second
# Can Tho sites are deliberately close so their joint incidents form a cluster.
SITES = [
    ("Can Tho", "CTO", "SIM-01", "SMA", 10.0450, 105.7460),
    ("Can Tho", "CTO", "SIM-02", "CTO", 10.0540, 105.7510),
    ("Ben Tre", "BTE", "SIM-03", "SMB", 10.2410, 106.3750),
    ("Ben Tre", "BTE", "SIM-04", "BTE", 10.2470, 106.3820),
    ("An Giang", "AGG", "SIM-05", "AGG", 10.3800, 105.4350),
    ("An Giang", "AGG", "SIM-06", "AGG", 10.3860, 105.4420),
    ("Ho Chi Minh City", "HCM", "SIM-07", "HCM", 10.7760, 106.7000),
    ("Ho Chi Minh City", "HCM", "SIM-08", "HCM", 10.7820, 106.7070),
]


def _incident(week, hour_of_week, site, sector):
    """Return whether the cell is in an 8-hour A4 incident (06:00–14:00)."""
    if week < 12:
        return False
    # Keep the established Sunday 15:00–22:00 fixture stable for downstream tests.
    if hour_of_week in range(159, 167):
        return (site, sector) in {(0, 11), (2, 11)}
    day, hour = divmod(hour_of_week, 24)
    # One province-spanning episode and one smaller follow-up per scored split.
    # Each event lasts eight consecutive hours, within the 06:00–22:00 window.
    weekday_event = day == 0 or (day == 1 and site == 0 and sector == 11)
    return weekday_event and 6 <= hour < 14 and sector in (11, 12, 13)


def _apply_recent_scenarios(counters, cell_name, offset):
    """Add deterministic KPI trends to the final 12 hourly samples."""
    first = HOURS - TIME_TO_BREACH_HOURS
    if offset < first:
        return
    index = offset - first
    scenario = {
        "SIM-02-11-CTO": "rapid",
        "SIM-04-11-BTE": "watch",
        "SIM-05-11-AGG": "recovering",
        "SIM-04-12-BTE": "rapid",
        "SIM-06-12-AGG": "rapid",
    }.get(cell_name)
    if scenario is None:
        return

    if scenario == "rapid":
        # CSSR falls from 99.4 to 95.2 in 11 hours, leaving under an hour
        # to the 95% large-traffic threshold at the final sample.
        cssr = 99.4 - (4.2 / 11) * index
        attempts = counters["pmRrcConnEstabAtt"]
        rrc_attempts = attempts - counters["pmRrcConnEstabAttReatt"]
        counters["pmRrcConnEstabSucc"] = round(rrc_attempts * cssr / 100)
        counters["pmS1SigConnEstabAtt"] = attempts
        counters["pmS1SigConnEstabSucc"] = attempts
        counters["pmErabEstabAttInit"] = attempts
        counters["pmErabEstabSuccInit"] = attempts
    elif scenario == "watch":
        # Service drop rises from 3.6% to 4.59%; at 0.09 points per hour,
        # the 5% threshold is roughly 4.6 hours away.
        drop_pct = 3.6 + 0.09 * index
        total_drops = round(1200 * drop_pct / 100)
        counters["pmErabRelAbnormalEnbAct"] = round(total_drops * 2 / 3)
        counters["pmErabRelAbnormalMmeAct"] = total_drops - counters["pmErabRelAbnormalEnbAct"]
    else:
        # Healthy service recovers throughout the window.
        cssr = 97.5 + 0.2 * index
        attempts = counters["pmRrcConnEstabAtt"]
        rrc_attempts = attempts - counters["pmRrcConnEstabAttReatt"]
        counters["pmRrcConnEstabSucc"] = round(rrc_attempts * cssr / 100)
        counters["pmS1SigConnEstabAtt"] = attempts
        counters["pmS1SigConnEstabSucc"] = attempts
        counters["pmErabEstabAttInit"] = attempts
        counters["pmErabEstabSuccInit"] = attempts
        total_drops = round(1200 * (3.0 - 0.12 * index) / 100)
        counters["pmErabRelAbnormalEnbAct"] = round(total_drops * 2 / 3)
        counters["pmErabRelAbnormalMmeAct"] = total_drops - counters["pmErabRelAbnormalEnbAct"]


def generate(raw_path, coordinates_path=None):
    rng = Random(462)
    cells = []
    for site, (province, province_code, node, suffix, lat, lon) in enumerate(SITES):
        for sector in range(11, 14):
            name = f"{node}-{sector}-{suffix}"
            cells.append((province, province_code, node, name, 910000 + site, sector, site, lat, lon))

    with raw_path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(HEADERS)
        for offset in range(HOURS):
            hour = START + timedelta(hours=offset)
            week, hour_of_week = divmod(offset, 168)
            for index, (province, province_code, node, name, enodeb, sector, site, _, _) in enumerate(cells):
                attempts = 1200 + hour.hour * 10 + rng.randrange(26)
                volume = 320_000_000 if sector == 12 else 54_000_000
                if sector == 13:
                    volume = 7_000_000
                volume += rng.randrange(100_000)
                speed = 40
                failures = 0
                drop = 0
                coverage_hole = week >= 12 and (site, sector) in {(0, 11), (2, 11)}
                congestion = week >= 12 and site in (1, 3, 5, 7) and sector == 12
                son_idle_neighbor = week >= 12 and site in (0, 2, 4, 6) and sector in (11, 13)
                if son_idle_neighbor:
                    idle_volume = 12_000_000 if sector == 11 else 1_000_000
                    volume = idle_volume + rng.randrange(100_000)
                if coverage_hole:
                    volume = 4_000_000 + rng.randrange(100_000)
                if congestion:
                    volume = 500_000_000 + rng.randrange(100_000)
                    speed = 12
                incident = _incident(week, hour_of_week, site, sector)
                if incident:
                    attempts = 30_000
                    failures = 2_000
                    drop = 180
                if sector == 12 and incident:
                    volume = 26_000_000
                if sector == 13 and incident:
                    volume = 110_000_000
                if site == 0 and sector == 12 and incident:
                    speed = 4
                    volume = 90_000_000
                holiday_multiplier = (
                    HOLIDAY_TRAFFIC_MULTIPLIERS.get(name, 1.0)
                    if HOLIDAY_START <= hour < HOLIDAY_END else 1.0
                )
                if holiday_multiplier != 1.0:
                    volume = round(volume * holiday_multiplier)
                    attempts = round(attempts * holiday_multiplier)
                dl = volume * 9 // 10
                last_tti = dl // 10
                counters = {
                    "pmUeThpVolUl": volume - dl,
                    "pmRrcConnEstabSucc": attempts - 5 - failures,
                    "pmRrcConnEstabAttReatt": 5,
                    "pmErabRelAbnormalEnbAct": drop,
                    "pmRrcConnEstabAtt": attempts,
                    "pmErabRelAbnormalMmeAct": drop // 2,
                    "pmS1SigConnEstabSucc": attempts - 2 * failures,
                    "pmS1SigConnEstabAtt": attempts - failures,
                    "pmErabEstabSuccInit": attempts - 3 * failures,
                    "pmErabRelAbnormalEnb": drop,
                    "pmErabEstabAttInit": attempts - 2 * failures,
                    "pmPdcpVolUlDrb": volume - dl,
                    "pmErabRelNormalEnb": 1150,
                    "pmErabRelMme": 50,
                    "pmHoPrepSuccLteIntraF": 250 - drop,
                    "pmHoPrepAttLteIntraF": 250,
                    "pmHoExeSuccLteIntraF": 250 - 2 * drop // 3,
                    "pmHoExeAttLteIntraF": 250,
                    "pmPdcpVolDlDrb": dl,
                    "pmUeThpTimeUl": (volume - dl) // 10,
                    "pmPdcpVolDlDrbLastTTI": last_tti,
                    "pmUeThpTimeDl": (dl - last_tti) // speed,
                }
                _apply_recent_scenarios(counters, name, offset)
                cqi_counts = [0] * 16
                cqi_profile = (0, 1, 2, 3, 4, 5, 6, 7) if coverage_hole else (10, 11, 12, 13, 14, 15)
                for _ in range(100):
                    cqi_counts[rng.choice(cqi_profile)] += 1
                counters.update({f"pmRadioUeRepCqiDistr_{cqi}": count for cqi, count in enumerate(cqi_counts)})
                writer.writerow([
                    "ERICSSON", province, province_code, node, name, enodeb, sector,
                    hour.strftime("%d/%m/%Y %H:%M:%S"),
                    *(counters[column] if column in counters else rng.randrange(30, 250)
                      for column in HEADERS[8:]),
                ])
    if coordinates_path:
        with coordinates_path.open("w", newline="", encoding="utf-8") as file:
            writer = csv.writer(file, lineterminator="\n")
            writer.writerow(["cell_name", "latitude", "longitude", "azimuth_deg", "beamwidth_deg"])
            for _, _, _, name, _, sector, site, lat, lon in cells:
                azimuth = ((site * 47 + (sector - 11) * 120) % 360)
                # Two 1–2.5 km site pairs have reciprocal sector-11 bearings.
                if (site, sector) in {(0, 11), (1, 11)}:
                    azimuth = 45 if site == 0 else 225
                elif (site, sector) in {(2, 13), (3, 13)}:
                    azimuth = 90 if site == 2 else 270
                writer.writerow([name, f"{lat:.6f}", f"{lon:.6f}", azimuth, BEAMWIDTH_DEG])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("--coordinates", type=Path)
    args = parser.parse_args()
    generate(args.raw, args.coordinates)
