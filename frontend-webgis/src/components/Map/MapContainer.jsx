// ==============================================================================
// COMPONENT: MAP CONTAINER - BẢN ĐỒ GIÁM SÁT MẠNG WEB GIS CHUYÊN NGHIỆP
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer)
// ==============================================================================

import { useEffect, useState } from "react";
import {
  MapContainer as LeafletMap,
  TileLayer,
  Popup,
  ZoomControl,
  CircleMarker,
  useMap,
  useMapEvents,
} from "react-leaflet";

import "leaflet/dist/leaflet.css";
import "./MapContainer.css";

import SectorFanLayer from "./SectorFanLayer";
import HeatmapLayer from "./HeatmapLayer";
// Import lớp khoanh vùng suy giảm Tầng 3 - Tuần 5
import ClusterZoneLayer from "./ClusterZoneLayer";
// Import lớp hiệu ứng đường truyền cáp quang & sóng 4G LTE
import NetworkTelemetryLayer from "./NetworkTelemetryLayer";
// Import lớp ghi chú chủ quyền trên bản đồ
import SovereigntyLayer from "./SovereigntyLayer";
import { RISK_COLOR_MAP, RISK_LABEL_VN_MAP } from "../../services/api";

// Tâm mặc định khu vực miền Nam (bao quát TP.HCM, Bến Tre, Cần Thơ, An Giang)
const DEFAULT_CENTER = [10.42, 106.08];
const DEFAULT_ZOOM = 9;
// Tuần 6: Ngưỡng zoom đề xuất để chuyển chấm Cell sang quạt.
const SECTOR_MIN_ZOOM = 14;
function sectorCellKey(cell) {
  return String(cell.cell_name ?? "").trim().toUpperCase();
}
function SectorZoomController({ onZoom }) {
  useMapEvents({ zoomend: (event) => onZoom(event.target.getZoom()) });
  return null;
}

// 1. Component điều khiển di chuyển tâm bản đồ khi chọn trạm hoặc chuyển nhanh khu vực
function MapViewportController({ selectedStation, mapFocus }) {
  const map = useMap();

  useEffect(() => {
    if (!selectedStation) return;

    const lat = Number(selectedStation.latitude);
    const lng = Number(selectedStation.longitude);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return;
    }

    map.flyTo([lat, lng], 15, {
      animate: true,
      duration: 1.2,
    });
  }, [map, selectedStation]);

  useEffect(() => {
    if (!mapFocus || !Array.isArray(mapFocus.center)) return;
    map.flyTo(mapFocus.center, mapFocus.zoom || 11, {
      animate: true,
      duration: 1.1,
    });
  }, [map, mapFocus]);

  return null;
}

// 2. Hàm định dạng hiển thị chỉ số KPI an toàn
function formatKPI(value, unit = "") {
  if (value === undefined || value === null || value === "") {
    return "Chưa có";
  }
  return `${value}${unit}`;
}

function getRuleGroupLabel(group) {
  if (group === "A1_rule_vh") return "Vận hành (A1_rule_vh)";
  if (group === "A1_rule_kt") return "Kỹ thuật (A1_rule_kt)";
  if (group === "INSUFFICIENT_DATA") return "Thiếu lịch sử";
  return "Ổn định (NORMAL)";
}

// 3. Component Bản đồ Web GIS chính
function MapContainer({
  stations = [],
  selectedStation = null,
  onSelectStation,
  dataSource = "MOCK",
  loading = false,
  onRetryApi,
  mapFocus = null,

  // Tuần 5: Tiếp nhận dữ liệu cụm suy giảm từ App.jsx của Minh Trường
  clusters = [],
  selectedCluster = null,
  onSelectCluster,
}) {
  // Tuần 6: Điều khiển lớp Sector và theo dõi dữ liệu riêng của lớp.
  const [showSectors, setShowSectors] = useState(false);
  const [mapZoom, setMapZoom] = useState(DEFAULT_ZOOM);
  const [sectorData, setSectorData] = useState({ status: "idle", sectors: [] });
  const sectorKeys = new Set(sectorData.sectors.map(sectorCellKey).filter(Boolean));
  const showFans = showSectors && mapZoom >= SECTOR_MIN_ZOOM &&
    ["api", "fallback"].includes(sectorData.status);

  // Quản lý bật/tắt lớp vùng nhiệt
  const [showHeatmap, setShowHeatmap] = useState(true);

  // Tuần 5: Quản lý bật/tắt lớp khoanh vùng suy giảm
  const [showClusterZones, setShowClusterZones] = useState(true);

  // Chế độ bản đồ 3D Tactical Dark (mặc định) hoặc Bản đồ sáng OSM
  const [darkMap, setDarkMap] = useState(true);

  // Hiệu ứng đường truyền cáp quang & sóng radar 4G LTE
  const [showTelemetry, setShowTelemetry] = useState(true);

  // Chế độ góc nhìn bàn sa bàn 3D nghiêng (Isometric Command Table)
  const [is3DView, setIs3DView] = useState(false);

  // Sắp xếp thứ tự vẽ: Xanh (0) -> Vàng Kỹ thuật (1) -> Đỏ Vận hành (2)
  // để chấm Đỏ & Vàng luôn nổi lên trên cùng, không bao giờ bị chấm Xanh che khuất
  const sortedStations = [...stations].sort((a, b) => {
    const getPriority = (item) => {
      const rule = String(item.a1_rule_group || "").toLowerCase();
      if (rule === "a1_rule_vh") return 2;
      if (rule === "a1_rule_kt") return 1;
      const r = String(item.risk_level || "LOW").toUpperCase();
      if (r === "HIGH") return 2;
      if (r === "MEDIUM") return 1;
      return 0;
    };
       return getPriority(a) - getPriority(b);
  });
return (
  <div
    className={`map-wrapper ${darkMap ? "tactical-dark" : "tactical-light"} ${
      is3DView ? "map-3d-active" : ""
    }`}
  >
    {/* 4 góc khung ngắm chiến thuật 3D HUD */}
    <span className="hud-corner hud-tl" aria-hidden="true" />
    <span className="hud-corner hud-tr" aria-hidden="true" />
    <span className="hud-corner hud-bl" aria-hidden="true" />
    <span className="hud-corner hud-br" aria-hidden="true" />

      {/* Thanh trạng thái nổi góc trên bên trái bản đồ */}
      <div className="map-overlay-top">
        <div className={`source-pill ${dataSource === "API" ? "pill-live" : "pill-fallback"}`}>
          <span className="status-dot" />
          {loading
            ? "Đang đồng bộ Backend API..."
            : dataSource === "API"
              ? "Trực tuyến: Backend API (Port 5000)"
              : "Chế độ Dự phòng: Dữ liệu mẫu VNPT NET"}
        </div>

        <div className="map-overlay-actions">
          <button
            type="button"
            className={`map-ctrl-btn ${is3DView ? "active" : ""}`}
            onClick={() => setIs3DView((prev) => !prev)}
          >
            {is3DView ? "Sa bàn 3D: Bật" : "Sa bàn 3D"}
          </button>
          <button
            type="button"
            className={`map-ctrl-btn ${showTelemetry ? "active" : ""}`}
            onClick={() => setShowTelemetry((prev) => !prev)}
          >
            {showTelemetry ? "Sóng & Cáp: Bật" : "Sóng & Cáp"}
          </button>
          <button
            type="button"
            className={`map-ctrl-btn ${darkMap ? "active" : ""}`}
            onClick={() => setDarkMap((prev) => !prev)}
          >
            {darkMap ? "Bản đồ Tối" : "Bản đồ Sáng"}
          </button>
          <button
            type="button"
            className={`map-ctrl-btn ${showHeatmap ? "active" : ""}`}
            onClick={() => setShowHeatmap((prev) => !prev)}
          >
            {showHeatmap ? "Vùng nhiệt" : "Bật vùng nhiệt"}
          </button>
          {/* Nút bật/tắt lớp khoanh vùng suy giảm Tầng 3 */}
          <button
            type="button"
            className={`map-ctrl-btn ${showClusterZones ? "active" : ""}`}
            onClick={() => setShowClusterZones((prev) => !prev)}
          >
            {showClusterZones ? "Vùng suy giảm" : "Bật vùng suy giảm"}
          </button>
 
          {/* Tuần 6: Bật/tắt quạt phủ sóng, không thay đổi lớp cũ. */}
          <button type="button" aria-pressed={showSectors}
            className={`map-ctrl-btn ${showSectors ? "active" : ""}`}
            onClick={() => setShowSectors((prev) => !prev)}>
            {showSectors ? "Quạt phủ sóng: Bật" : "Quạt phủ sóng"}
          </button>
          {dataSource !== "API" && onRetryApi && (
            <button type="button" className="map-ctrl-btn retry-btn" onClick={onRetryApi}>
              Thử kết nối API
            </button>
          )}
        </div>
      </div>

      {/* Thẻ tóm tắt trạm đang chọn nổi góc trên bên phải */}
      {selectedStation && (
        <div className="map-selected-banner">
          <div className="selected-banner-label">ĐANG GIÁM SÁT</div>
          <div className="selected-banner-title">
            {selectedStation.station_name || selectedStation.cell_name}
          </div>
          <div className="selected-banner-coords">
            Mã: {selectedStation.cell_name || selectedStation.station_code} | Tọa độ:{" "}
            {Number(selectedStation.latitude).toFixed(4)},{" "}
            {Number(selectedStation.longitude).toFixed(4)}
          </div>
        </div>
      )}  
  
      {/* Khung bản đồ Leaflet */}
      <LeafletMap
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        zoomControl={false}
        scrollWheelZoom={true}
        className="network-map"
      >
        {/* Nền bản đồ OpenStreetMap đầy đủ màu sắc đường phố & sông ngòi */}
        <TileLayer
          attribution="&copy; OpenStreetMap contributors — VNPT NetGuard Web GIS"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={18}
        />

        <ZoomControl position="bottomright" />

        <MapViewportController selectedStation={selectedStation} mapFocus={mapFocus} />

        <SectorZoomController onZoom={setMapZoom} />
        <SectorFanLayer visible={showSectors} zoom={mapZoom}
          minZoom={SECTOR_MIN_ZOOM} stations={sortedStations}
          onSelectStation={onSelectStation} onSectorData={setSectorData}
          refreshKey={dataSource} />
        <HeatmapLayer stations={sortedStations} visible={showHeatmap} />
        {/* Lớp hiệu ứng đường truyền cáp quang liên tỉnh & sóng radar 4G LTE */}
        <NetworkTelemetryLayer stations={sortedStations} visible={showTelemetry} />
        {/* Tuần 5: Lớp khoanh vùng khu vực suy giảm Tầng 3 */}
        <ClusterZoneLayer
          clusters={clusters}
          visible={showClusterZones}
          selectedCluster={selectedCluster}
          onSelectCluster={onSelectCluster}
        />
        {/* Lớp chủ quyền Việt Nam (tự động che kín mọi chữ nước ngoài ở Hoàng Sa, Trường Sa, Biển Đông) */}
        <SovereigntyLayer darkMap={darkMap} />

        {/* Render từng điểm trạm / cell lên bản đồ (Đỏ & Vàng luôn nổi trên Xanh) */}
        {sortedStations.map((station, index) => {
          // Chỉ ẩn chấm Cell có quạt hợp lệ; giữ chấm khi API lỗi hoặc thiếu dữ liệu.
          if (showFans && sectorKeys.has(sectorCellKey(station))) return null;
          const riskKey = String(station.risk_level || "LOW").toUpperCase();
          const ruleGroup = String(station.a1_rule_group || "").toLowerCase();
          const riskColor =
            ruleGroup === "a1_rule_kt"
              ? "#ffb020"
              : ruleGroup === "a1_rule_vh"
                ? "#ff3b5c"
                : RISK_COLOR_MAP[riskKey] ||
                  (riskKey === "HIGH"
                    ? "#ff3b5c"
                    : riskKey === "MEDIUM"
                      ? "#ffb020"
                      : "#00e5a0");

          const riskLabel =
            RISK_LABEL_VN_MAP[riskKey] ||
            (riskKey === "HIGH"
              ? "Nguy cơ cao"
              : riskKey === "MEDIUM"
                ? "Cảnh báo"
                : "An toàn");

          const lat = Number(station.latitude);
          const lng = Number(station.longitude);

          if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            return null;
          }

          const isSelected =
            selectedStation &&
            (selectedStation.id === station.id ||
              selectedStation.station_code === station.station_code);

          return (
            <CircleMarker
              key={station.id ?? station.station_code ?? index}
              center={[lat, lng]}
              radius={isSelected ? 12 : 8}
              pathOptions={{
                color: isSelected ? "#0f172a" : "#ffffff",
                weight: isSelected ? 3 : 2,
                fillColor: riskColor,
                fillOpacity: 0.95,
              }}
              eventHandlers={{
                click: () => {
                  if (onSelectStation) {
                    onSelectStation(station);
                  }
                },
              }}
            >
              <Popup>
                <div className="gis-popup">
                  <div className="gis-popup-header">
                    <span className="gis-popup-code">
                      {station.cell_name || station.station_code || "CELL"}
                    </span>
                    <span
                      className="gis-popup-badge"
                      style={{ backgroundColor: riskColor }}
                    >
                      {riskLabel}
                    </span>
                  </div>

                  <h3 className="gis-popup-title">
                    {station.station_name || station.name || "Trạm viễn thông"}
                  </h3>

                  {station.node_name && (
                    <div className="gis-popup-sub">
                      Trạm eNodeB: <strong>{station.node_name}</strong>
                      {station.province_code ? ` (${station.province_code})` : ""}
                    </div>
                  )}

                  <div className="gis-popup-grid">
                    <div className="gis-kpi-cell">
                      <span>CSSR</span>
                      <strong>{formatKPI(station.cssr, "%")}</strong>
                    </div>
                    <div className="gis-kpi-cell">
                      <span>Rớt cuộc gọi</span>
                      <strong>{formatKPI(station.service_drop_all ?? station.packet_loss_rate, "%")}</strong>
                    </div>
                    <div className="gis-kpi-cell">
                      <span>Lưu lượng</span>
                      <strong>{formatKPI(station.traffic_gb, " GB")}</strong>
                    </div>
                    <div className="gis-kpi-cell">
                      <span>Thông lượng</span>
                      <strong>{formatKPI(station.user_dl_avg_thput ?? station.throughput_mbps, " Mbps")}</strong>
                    </div>
                    <div className="gis-kpi-cell">
                      <span>Độ trễ</span>
                      <strong>{formatKPI(station.latency_ms, " ms")}</strong>
                    </div>
                    <div className="gis-kpi-cell">
                      <span>Điểm AI</span>
                      <strong>{formatKPI(station.risk_score, "/100")}</strong>
                    </div>
                  </div>

                  {station.a1_rule_group && (
                    <div className="gis-popup-rule">
                      Nhóm cảnh báo: <strong>{getRuleGroupLabel(station.a1_rule_group)}</strong>
                    </div>
                  )}   
 
                  {Array.isArray(station.a4_flags) && station.a4_flags.length > 0 && (
                    <div className="gis-popup-flags">
                      <div className="flags-label">Nguyên nhân gốc Tầng 2 (A4):</div>
                      <div className="flags-list">
                        {station.a4_flags.map((flag) => (
                          <span key={flag} className="flag-tag">
                            {flag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </LeafletMap>

      {/* Bảng chú giải màu sắc chuẩn NOC góc dưới bên trái */}
      <div className="map-legend">
        <div className="legend-title">CHÚ GIẢI RỦI RO VNPT NET</div>
        {showSectors && (
          <div style={{ marginBottom: 8, paddingBottom: 8, borderBottom: "1px solid #64748b66" }}>
            <div style={{ fontWeight: 600, marginBottom: 5 }}>QUẠT PHỦ SÓNG</div>
            <div style={{ marginBottom: 5 }}>
              {sectorData.status === "loading" ? "Đang tải Sector..." :
                sectorData.status === "error" ? "Lỗi API Sector – giữ chấm Cell" :
                sectorData.status === "fallback" ? "Sector: Dữ liệu dự phòng" :
                sectorData.status === "api" ? "Sector: API trực tiếp" : "Chờ dữ liệu"}
            </div>
            <div style={{ marginBottom: 5 }}>{mapZoom < SECTOR_MIN_ZOOM ? "Phóng to đến mức 14 để xem quạt" : "Chế độ chi tiết Cell"}</div>
            <div className="legend-item"><span style={{ width: 22, borderTop: "3px dashed #a855f7" }} />Lõm sóng vật lý</div>
            <div className="legend-item"><span style={{ width: 22, borderTop: "3px solid #ea580c" }} />Nghẽn tải</div>
            <div className="legend-item"><span style={{ width: 22, borderTop: "3px solid #94a3b8" }} />Chưa đủ dữ liệu</div>
          </div>
        )}
        <div className="legend-item">
          <span className="legend-dot dot-high" />
          <span>Nguy cơ cao / Vận hành (A1_rule_vh)</span>
        </div>
        <div className="legend-item">
          <span className="legend-dot dot-medium" />
          <span>Cảnh báo / Kỹ thuật (A1_rule_kt)</span>
        </div>
        <div className="legend-item">
          <span className="legend-dot dot-low" />
          <span>Hoạt động ổn định (NORMAL)</span>
        </div>
      </div>
    </div>
  );
}     

export default MapContainer;                    