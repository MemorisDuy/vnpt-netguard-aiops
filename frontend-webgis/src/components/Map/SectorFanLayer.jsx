// ==============================================================================
// COMPONENT: SECTOR FAN LAYER - TUẦN 6, TÍNH NĂNG #6
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer)
// API và chuyển đổi GeoJSON: Ngọc Lân
// ==============================================================================
import { useEffect, useState } from "react";
import { Polygon, Tooltip, Popup } from "react-leaflet";
import { getSectors, extractSectorPolygonsForMap } from "../../services/api";

const SECTOR_COLORS = {
  high: "#ff3b5c", medium: "#ffb020", low: "#00e5a0",
  hole: "#a855f7", congestion: "#ea580c", unknown: "#94a3b8",
};

// Dùng tên Cell để đồng bộ bộ lọc với bản đồ hiện tại.
function sectorCellKey(cell) {
  return String(cell.cell_name ?? "").trim().toUpperCase();
}

function getStyle(sector, simulation, isSelected) {
  const simRisk = String(simulation?.risk_after ?? "").toUpperCase();
  const group = String(sector.a1_rule_group ?? "").toUpperCase();
  const risk = String(sector.risk_level ?? "").toUpperCase();
  const issue = String(sector.coverage_issue ?? "").toUpperCase();
  // Ưu tiên màu giả lập What-If (nếu đang bật), sau đó theo nhóm A1; màu viền theo nguyên nhân phủ sóng.
  const fillColor = simRisk === "HIGH" ? SECTOR_COLORS.high
    : simRisk === "MEDIUM" ? SECTOR_COLORS.medium
    : simRisk === "LOW" ? SECTOR_COLORS.low
    : group === "A1_RULE_VH" ? SECTOR_COLORS.high
    : group === "A1_RULE_KT" ? SECTOR_COLORS.medium
    : group === "NORMAL" ? SECTOR_COLORS.low
    : group === "INSUFFICIENT_DATA" ? SECTOR_COLORS.unknown
    : risk === "HIGH" ? SECTOR_COLORS.high
    : risk === "MEDIUM" ? SECTOR_COLORS.medium
    : risk === "LOW" ? SECTOR_COLORS.low : SECTOR_COLORS.unknown;

  const borderColor = isSelected
    ? "#ffffff"
    : simRisk
      ? fillColor
      : issue === "COVERAGE_HOLE"
        ? SECTOR_COLORS.hole
        : issue === "CONGESTION"
          ? SECTOR_COLORS.congestion
          : fillColor;

  return {
    className: "sector-fan",
    fillColor,
    fillOpacity: isSelected ? 0.78 : 0.56,
    color: borderColor,
    weight: isSelected ? 3.5 : ["COVERAGE_HOLE", "CONGESTION"].includes(issue) ? 2.5 : 1.8,
    dashArray: !isSelected && issue === "COVERAGE_HOLE" ? "6 4" : undefined,
  };
}

function getZoomVisualScale(zoom) {
  if (zoom <= 8) return 16;
  if (zoom === 9) return 10.5;
  if (zoom === 10) return 6.2;
  if (zoom === 11) return 3.5;
  if (zoom === 12) return 2.0;
  if (zoom === 13) return 1.3;
  return 1.0;
}

function scalePolygonFromApex(positions, scale) {
  if (!Array.isArray(positions) || positions.length < 4 || scale === 1.0) {
    return positions;
  }
  const [apexLat, apexLng] = positions[0];
  const lastIdx = positions.length - 1;
  return positions.map(([lat, lng], idx) => {
    if (idx === 0 || idx === lastIdx) return [lat, lng];
    return [
      apexLat + (lat - apexLat) * scale,
      apexLng + (lng - apexLng) * scale,
    ];
  });
}

function issueLabel(value, ruleGroup = "") {
  if (value === "COVERAGE_HOLE") return "Lõm sóng vật lý";
  if (value === "CONGESTION") return "Nghẽn tải";
  if (value === "NONE") {
    if (ruleGroup === "A1_RULE_VH") return "Suy giảm Vận hành (A1) · Không lõm sóng";
    if (ruleGroup === "A1_RULE_KT") return "Suy giảm Kỹ thuật (A1) · Không lõm sóng";
    return "Hoạt động ổn định";
  }
  return "Chưa xác định";
}

function validPolygon(sector) {
  return Array.isArray(sector.positions) && sector.positions.length >= 4 &&
    sector.positions.every(([lat, lng]) => Number.isFinite(lat) &&
      Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180);
}

function formatValue(value, unit = "") {
  return value == null || value === "" ? "Chưa có" : `${value}${unit}`;
}

export default function SectorFanLayer({
  visible,
  zoom,
  minZoom = 8,
  stations,
  onSelectStation,
  onSectorData,
  refreshKey,
  simulatedByCell = null,
  selectedCellKey = "",
}) {
  const [sectors, setSectors] = useState([]);
  // Gọi API khi bật lớp hoặc nguồn dữ liệu chính thay đổi.
  useEffect(() => {
    if (!visible) return;
    let active = true;
    onSectorData({ status: "loading", sectors: [] });
    getSectors().then((response) => {
      if (!active) return;
      const result = extractSectorPolygonsForMap(response).filter(validPolygon);
      setSectors(result);
      onSectorData({ status: response.is_fallback ? "fallback" : "api", sectors: result });
    }).catch(() => {
      if (!active) return;
      setSectors([]);
      onSectorData({ status: "error", sectors: [] });
    });
    return () => { active = false; };
  }, [visible, onSectorData, refreshKey]);

  if (!visible || zoom < minZoom) return null;
  const visualScale = getZoomVisualScale(zoom);
  // Không hiển thị Cell nằm ngoài bộ lọc hiện tại của App.
  const stationMap = new Map(stations.map((station) => [sectorCellKey(station), station]));
  return sectors.filter((sector) => sectorCellKey(sector) && stationMap.has(sectorCellKey(sector))).map((sector) => {
    const key = sectorCellKey(sector);
    const sim = simulatedByCell?.get(key) ?? null;
    const isSelected = Boolean(selectedCellKey && key === selectedCellKey);
    const style = getStyle(sector, sim, isSelected);
    const issue = issueLabel(
      String(sector.coverage_issue ?? "").toUpperCase(),
      String(sector.a1_rule_group ?? "").toUpperCase()
    );
    const scaledPositions = scalePolygonFromApex(sector.positions, visualScale);
    return (
      <Polygon key={sector.id ?? sector.cell_name} positions={scaledPositions} pathOptions={style}
        eventHandlers={{
          mouseover: (event) => event.target.setStyle({ fillOpacity: 0.82, weight: 3.5 }),
          mouseout: (event) => event.target.setStyle(style),
          click: () => onSelectStation?.(stationMap.get(key)),
        }}>
        <Tooltip sticky direction="top" className="sector-fan-tooltip">
          <strong>{sector.cell_name}</strong><br />
          {issue}<br />CQI: {formatValue(sector.cqi_avg)}
        </Tooltip>
        <Popup>
          <div className="gis-popup">
            <h3 className="gis-popup-title">{sector.cell_name}</h3>
            <div>{sector.node_name}</div>
            <p><strong>{issue}</strong></p>
            <div className="gis-popup-grid">
              <div className="gis-kpi-cell"><span>CQI</span><strong>{formatValue(sector.cqi_avg)}</strong></div>
              <div className="gis-kpi-cell"><span>CQI xấu</span><strong>{formatValue(sector.cqi_bad_ratio, "%")}</strong></div>
              <div className="gis-kpi-cell"><span>Azimuth</span><strong>{formatValue(sector.azimuth_deg, "°")}</strong></div>
              <div className="gis-kpi-cell"><span>Góc mở</span><strong>{formatValue(sector.beamwidth_deg, "°")}</strong></div>
              <div className="gis-kpi-cell"><span>Bán kính</span><strong>{formatValue(sector.radius_meters, " m")}</strong></div>
              <div className="gis-kpi-cell"><span>CSSR</span><strong>{formatValue(sector.cssr, "%")}</strong></div>
            </div>
            <small>Vùng phủ sóng mô phỏng theo dữ liệu Sector.</small>
          </div>
        </Popup>
      </Polygon>
    );
  });
}
