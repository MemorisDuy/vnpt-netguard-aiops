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

# Each province has two sites and three sectors per site. The first and second
# Can Tho sites are deliberately close so their joint incidents form a cluster.
SITES = [
    ("Can Tho", "CTO", "SIM-01", "SMA", 10.0450, 105.7460),
    ("Can Tho", "CTO", "SIM-02", "CTO", 10.0530, 105.7500),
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
                congestion = week >= 12 and (site, sector) in {(1, 12), (3, 12)}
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
                writer.writerow([name, f"{lat:.6f}", f"{lon:.6f}", ((site * 47 + (sector - 11) * 120) % 360), BEAMWIDTH_DEG])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("--coordinates", type=Path)
    args = parser.parse_args()
    generate(args.raw, args.coordinates)
