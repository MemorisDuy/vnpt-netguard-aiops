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

function getStyle(sector) {
  const group = String(sector.a1_rule_group ?? "").toUpperCase();
  const risk = String(sector.risk_level ?? "").toUpperCase();
  const issue = String(sector.coverage_issue ?? "").toUpperCase();
  // Màu nền theo nhóm A1; màu viền theo nguyên nhân phủ sóng.
  const fillColor = group === "A1_RULE_VH" ? SECTOR_COLORS.high
    : group === "A1_RULE_KT" ? SECTOR_COLORS.medium
    : group === "NORMAL" ? SECTOR_COLORS.low
    : group === "INSUFFICIENT_DATA" ? SECTOR_COLORS.unknown
    : risk === "HIGH" ? SECTOR_COLORS.high
    : risk === "MEDIUM" ? SECTOR_COLORS.medium
    : risk === "LOW" ? SECTOR_COLORS.low : SECTOR_COLORS.unknown;
  return {
    className: "sector-fan",
    fillColor, fillOpacity: 0.48,
    color: issue === "COVERAGE_HOLE" ? SECTOR_COLORS.hole
      : issue === "CONGESTION" ? SECTOR_COLORS.congestion : fillColor,
    weight: ["COVERAGE_HOLE", "CONGESTION"].includes(issue) ? 3 : 2,
    dashArray: issue === "COVERAGE_HOLE" ? "6 4" : undefined,
  };
}

function issueLabel(value) {
  if (value === "COVERAGE_HOLE") return "Lõm sóng vật lý";
  if (value === "CONGESTION") return "Nghẽn tải";
  if (value === "NONE") return "Không ghi nhận lỗi phủ sóng";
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

export default function SectorFanLayer({ visible, zoom, minZoom = 14, stations, onSelectStation, onSectorData, refreshKey }) {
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
  // Không hiển thị Cell nằm ngoài bộ lọc hiện tại của App.
  const stationMap = new Map(stations.map((station) => [sectorCellKey(station), station]));
  return sectors.filter((sector) => sectorCellKey(sector) && stationMap.has(sectorCellKey(sector))).map((sector) => {
    const style = getStyle(sector);
    const issue = issueLabel(String(sector.coverage_issue ?? "").toUpperCase());
    return (
      <Polygon key={sector.id ?? sector.cell_name} positions={sector.positions} pathOptions={style}
        eventHandlers={{
          mouseover: (event) => event.target.setStyle({ fillOpacity: 0.72, weight: 4 }),
          mouseout: (event) => event.target.setStyle(style),
          click: () => onSelectStation?.(stationMap.get(sectorCellKey(sector))),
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
