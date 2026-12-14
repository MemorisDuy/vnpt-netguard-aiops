// ==============================================================================
// COMPONENT: MAP CONTAINER - BẢN ĐỒ GIÁM SÁT MẠNG WEB GIS CHUYÊN NGHIỆP
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Dự án: VNPT NetGuard AIOps
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA)
// Bổ sung Tuần 7: Domino Flow Layer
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

// Tuần 6: Lớp trực quan hóa vùng phủ sóng Sector.
import SectorFanLayer from "./SectorFanLayer";

// Tuần 7: Lớp trực quan hóa nguy cơ lan truyền Domino.
import DominoFlowLayer from "./DominoFlowLayer";

// Lớp hiển thị vùng nhiệt.
import HeatmapLayer from "./HeatmapLayer";

// Tuần 5: Lớp khoanh vùng suy giảm Tầng 3.
import ClusterZoneLayer from "./ClusterZoneLayer";

// Lớp hiệu ứng đường truyền cáp quang và sóng 4G LTE.
import NetworkTelemetryLayer from "./NetworkTelemetryLayer";

// Lớp ghi chú chủ quyền trên bản đồ.
import SovereigntyLayer from "./SovereigntyLayer";

// Cấu hình màu sắc và nhãn mức độ rủi ro từ API.
// API không gian địa lý phụ trách: Ngọc Lân.
// Tích hợp Domino tuần 7: Võ Ngọc Quý.
import {
  RISK_COLOR_MAP,
  RISK_LABEL_VN_MAP,
  getDominoFlow,
  extractDominoArrowsForMap,
} from "../../services/api";

// ==============================================================================
// 1. KHAI BÁO HẰNG SỐ VÀ CẤU HÌNH BẢN ĐỒ
// ==============================================================================

// Tâm mặc định khu vực miền Nam.
// Bao quát TP.HCM, Bến Tre, Cần Thơ và An Giang.
const DEFAULT_CENTER = [10.42, 106.08];

const DEFAULT_ZOOM = 9;

// Tuần 6: Ngưỡng zoom chuyển từ chấm Cell sang quạt phủ sóng.
const SECTOR_MIN_ZOOM = 14;

// Tuần 7: Danh sách Domino mặc định.
// Không tạo dữ liệu giả khi API chưa được tích hợp.
const EMPTY_DOMINO_FLOWS = [];

// Chuẩn hóa tên Cell để đồng bộ với dữ liệu Sector.
function sectorCellKey(cell) {
  return String(cell.cell_name ?? "")
    .trim()
    .toUpperCase();
}

// Theo dõi mức zoom hiện tại của bản đồ.
function SectorZoomController({ onZoom }) {
  useMapEvents({
    zoomend: (event) => onZoom(event.target.getZoom()),
  });

  return null;
}

// ==============================================================================
// 2. COMPONENT ĐIỀU KHIỂN VỊ TRÍ BẢN ĐỒ
// ==============================================================================

// Di chuyển tâm bản đồ khi chọn trạm hoặc chuyển nhanh khu vực.
function MapViewportController({
  selectedStation,
  mapFocus,
}) {
  const map = useMap();

  useEffect(() => {
    if (!selectedStation) return;

    const lat = Number(selectedStation.latitude);
    const lng = Number(selectedStation.longitude);

    // Kiểm tra tọa độ hợp lệ trước khi di chuyển bản đồ.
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

    // Phóng to đến trạm được chọn.
    map.flyTo([lat, lng], 15, {
      animate: true,
      duration: 1.2,
    });
  }, [map, selectedStation]);

  // Di chuyển bản đồ theo khu vực được chọn từ bên ngoài.
  useEffect(() => {
    if (
      !mapFocus ||
      !Array.isArray(mapFocus.center)
    ) {
      return;
    }

    map.flyTo(
      mapFocus.center,
      mapFocus.zoom || 11,
      {
        animate: true,
        duration: 1.1,
      }
    );
  }, [map, mapFocus]);

  return null;
}

// ==============================================================================
// 3. CÁC HÀM HỖ TRỢ HIỂN THỊ KPI
// ==============================================================================

// Định dạng chỉ số KPI an toàn.
function formatKPI(value, unit = "") {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return "Chưa có";
  }

  return `${value}${unit}`;
}

// Chuyển đổi nhóm cảnh báo A1 sang nhãn tiếng Việt.
function getRuleGroupLabel(group) {
  if (group === "A1_rule_vh") {
    return "Vận hành (A1_rule_vh)";
  }

  if (group === "A1_rule_kt") {
    return "Kỹ thuật (A1_rule_kt)";
  }

  if (group === "INSUFFICIENT_DATA") {
    return "Thiếu lịch sử";
  }

  return "Ổn định (NORMAL)";
}

// ==============================================================================
// 4. COMPONENT BẢN ĐỒ WEB GIS CHÍNH
// ==============================================================================
function MapContainer({
  stations = [],

  // Tuần 7 - Tiếp nhận bộ lọc từ App.jsx.
  // Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).
  selectedProvince = "ALL",
  selectedRisk = "ALL",
  selectedRuleGroup = "ALL",
  searchTerm = "",

  selectedStation = null,
  onSelectStation,
  dataSource = "MOCK",
  loading = false,
  onRetryApi,
  mapFocus = null,

  // Tuần 5: Tiếp nhận dữ liệu cụm suy giảm
  // từ App.jsx của Minh Trường.
  clusters = [],
  selectedCluster = null,
  onSelectCluster,
}) {

  // ============================================================================
  // 4.1. QUẢN LÝ TRẠNG THÁI CÁC LỚP BẢN ĐỒ
  // ============================================================================

  // Tuần 7: Quản lý bật/tắt lớp Domino.
  // Mặc định tắt để giữ nguyên giao diện hiện tại.
  const [showDominoFlow, setShowDominoFlow] =
    useState(false);
  // ============================================================================
  // TUẦN 7 - KẾT NỐI API DOMINO FLOW
  // Phụ trách tích hợp: Võ Ngọc Quý (Web GIS Engineer & QA)
  // API không gian địa lý: Ngọc Lân
  // ============================================================================

  // Quản lý danh sách luồng lan truyền nhận từ API.
  const [dominoFlows, setDominoFlows] =
    useState(EMPTY_DOMINO_FLOWS);

  // Quản lý trạng thái tải và nguồn dữ liệu Domino.
  const [dominoStatus, setDominoStatus] =
    useState("idle");

  // Chỉ gọi API khi người dùng bật lớp Domino.
  // Tải lại khi nguồn dữ liệu bản đồ thay đổi.
  useEffect(() => {
    if (!showDominoFlow) return;

    // Ngăn cập nhật dữ liệu từ yêu cầu đã hết hiệu lực.
    let active = true;

    // Hàm tải dữ liệu Domino từ API của Ngọc Lân.
    async function loadDominoFlows() {
      setDominoStatus("loading");
      setDominoFlows(EMPTY_DOMINO_FLOWS);

      try {
        // Lấy dữ liệu Domino trên toàn bộ khu vực.
        // Giữ bán kính mặc định 3000 mét của API.
        const response = await getDominoFlow("ALL");

        if (!active) return;

        // Kiểm tra trạng thái phản hồi từ Backend.
        if (response.status === "error") {
          throw new Error("API Domino trả về lỗi");
        }

        // Chuẩn hóa dữ liệu sang tọa độ Leaflet.
        const flows = extractDominoArrowsForMap(response);


        // Cập nhật danh sách luồng lan truyền.
        setDominoFlows(
          Array.isArray(flows)
            ? flows
            : EMPTY_DOMINO_FLOWS
        );

        // Phân biệt dữ liệu trực tiếp và dữ liệu dự phòng.
        // Backend có thể trả dữ liệu mẫu dù HTTP thành công.
        const source = String(
          response.data_source ?? ""
        ).toLowerCase();

        const isFallback =
          response.is_fallback === true ||
          source.includes("fallback") ||
          source.includes("offline") ||
          source.includes("seed");

        setDominoStatus(
          isFallback ? "fallback" : "api"
        );
      } catch (error) {
        if (!active) return;

        // Không tạo luồng giả khi tải dữ liệu thất bại.
        setDominoFlows(EMPTY_DOMINO_FLOWS);
        setDominoStatus("error");

        console.error(
          "[DominoFlow] Lỗi tải dữ liệu:",
          error
        );
      }
    }

    loadDominoFlows();

    // Hủy hiệu lực yêu cầu cũ khi tắt lớp hoặc đổi nguồn.
    return () => {
      active = false;
    };
  }, [showDominoFlow, dataSource]);

  // ==================== KẾT THÚC KẾT NỐI API DOMINO ====================

  // Tuần 6: Quản lý lớp quạt phủ sóng Sector.
  const [showSectors, setShowSectors] =
    useState(false);

  // Theo dõi mức zoom hiện tại.
  const [mapZoom, setMapZoom] =
    useState(DEFAULT_ZOOM);

  // Quản lý trạng thái dữ liệu Sector.
  const [sectorData, setSectorData] = useState({
    status: "idle",
    sectors: [],
  });

  // Tập hợp các Cell có dữ liệu Sector.
  const sectorKeys = new Set(
    sectorData.sectors
      .map(sectorCellKey)
      .filter(Boolean)
  );

  // Chỉ hiển thị quạt khi đủ mức zoom và có dữ liệu hợp lệ.
  const showFans =
    showSectors &&
    mapZoom >= SECTOR_MIN_ZOOM &&
    ["api", "fallback"].includes(sectorData.status);

  // Quản lý bật/tắt lớp vùng nhiệt.
  const [showHeatmap, setShowHeatmap] =
    useState(true);

  // Tuần 5: Quản lý lớp khoanh vùng suy giảm.
  const [showClusterZones, setShowClusterZones] =
    useState(true);

  // Quản lý chế độ bản đồ sáng/tối.
  const [darkMap, setDarkMap] =
    useState(true);

  // Quản lý hiệu ứng đường truyền cáp quang và sóng 4G LTE.
  const [showTelemetry, setShowTelemetry] =
    useState(true);

  // Quản lý chế độ sa bàn 3D.
  const [is3DView, setIs3DView] =
    useState(false);

  // ============================================================================
  // 4.2. SẮP XẾP THỨ TỰ HIỂN THỊ CELL
  // ============================================================================

  // Thứ tự vẽ:
  // Xanh - Hoạt động ổn định: 0.
  // Vàng - Cảnh báo kỹ thuật: 1.
  // Đỏ - Cảnh báo vận hành: 2.
  //
  // Giữ nguyên logic ưu tiên Cell nguy cơ cao
  // để tránh bị các Cell ổn định che khuất.
  const sortedStations = [...stations].sort((a, b) => {
    const getPriority = (item) => {
      const rule = String(
        item.a1_rule_group || ""
      ).toLowerCase();

      if (rule === "a1_rule_vh") return 2;

      if (rule === "a1_rule_kt") return 1;

      const risk = String(
        item.risk_level || "LOW"
      ).toUpperCase();

      if (risk === "HIGH") return 2;

      if (risk === "MEDIUM") return 1;

      return 0;
    };

    return getPriority(a) - getPriority(b);
  });

  // ============================================================================
  // 5. GIAO DIỆN BẢN ĐỒ WEB GIS
  // ============================================================================

  return (
    <div
      className={`map-wrapper ${darkMap ? "tactical-dark" : "tactical-light"
        } ${is3DView ? "map-3d-active" : ""}`}
    >
      {/* Bốn góc khung ngắm chiến thuật 3D HUD. */}
      <span
        className="hud-corner hud-tl"
        aria-hidden="true"
      />

      <span
        className="hud-corner hud-tr"
        aria-hidden="true"
      />

      <span
        className="hud-corner hud-bl"
        aria-hidden="true"
      />

      <span
        className="hud-corner hud-br"
        aria-hidden="true"
      />

      {/* ====================================================================
          5.1. THANH TRẠNG THÁI VÀ ĐIỀU KHIỂN BẢN ĐỒ
          ==================================================================== */}

      <div className="map-overlay-top">

        {/* Trạng thái kết nối Backend API. */}
        <div
          className={`source-pill ${dataSource === "API"
              ? "pill-live"
              : "pill-fallback"
            }`}
        >
          <span className="status-dot" />

          {loading
            ? "Đang đồng bộ Backend API..."
            : dataSource === "API"
              ? "Trực tuyến: Backend API (Port 5000)"
              : "Chế độ Dự phòng: Dữ liệu mẫu VNPT NET"}
        </div>

        {/* Nhóm nút điều khiển các lớp bản đồ. */}
        <div className="map-overlay-actions">

          {/* Nút bật/tắt chế độ sa bàn 3D. */}
          <button
            type="button"
            className={`map-ctrl-btn ${is3DView ? "active" : ""
              }`}
            onClick={() =>
              setIs3DView((prev) => !prev)
            }
          >
            {is3DView
              ? "Sa bàn 3D: Bật"
              : "Sa bàn 3D"}
          </button>

          {/* Nút bật/tắt hiệu ứng sóng và cáp quang. */}
          <button
            type="button"
            className={`map-ctrl-btn ${showTelemetry ? "active" : ""
              }`}
            onClick={() =>
              setShowTelemetry((prev) => !prev)
            }
          >
            {showTelemetry
              ? "Sóng & Cáp: Bật"
              : "Sóng & Cáp"}
          </button>

          {/* Nút chuyển chế độ bản đồ sáng/tối. */}
          <button
            type="button"
            className={`map-ctrl-btn ${darkMap ? "active" : ""
              }`}
            onClick={() =>
              setDarkMap((prev) => !prev)
            }
          >
            {darkMap
              ? "Bản đồ Tối"
              : "Bản đồ Sáng"}
          </button>

          {/* Nút bật/tắt lớp vùng nhiệt. */}
          <button
            type="button"
            className={`map-ctrl-btn ${showHeatmap ? "active" : ""
              }`}
            onClick={() =>
              setShowHeatmap((prev) => !prev)
            }
          >
            {showHeatmap
              ? "Vùng nhiệt"
              : "Bật vùng nhiệt"}
          </button>

          {/* Tuần 5: Nút bật/tắt vùng suy giảm Tầng 3. */}
          <button
            type="button"
            className={`map-ctrl-btn ${showClusterZones ? "active" : ""
              }`}
            onClick={() =>
              setShowClusterZones((prev) => !prev)
            }
          >
            {showClusterZones
              ? "Vùng suy giảm"
              : "Bật vùng suy giảm"}
          </button>

          {/* Tuần 6: Nút bật/tắt quạt phủ sóng. */}
          <button
            type="button"
            aria-pressed={showSectors}
            className={`map-ctrl-btn ${showSectors ? "active" : ""
              }`}
            onClick={() =>
              setShowSectors((prev) => !prev)
            }
          >
            {showSectors
              ? "Quạt phủ sóng: Bật"
              : "Quạt phủ sóng"}
          </button>

          {/* ================================================================
              TUẦN 7 - TÍNH NĂNG #1
              Nút bật/tắt lớp lan truyền Domino.
              Phụ trách: Võ Ngọc Quý.
              Hoạt động độc lập với Sector Fan Layer.
              ================================================================ */}

          <button
            type="button"
            aria-pressed={showDominoFlow}
            className={`map-ctrl-btn ${showDominoFlow ? "active" : ""
              }`}
            onClick={() =>
              setShowDominoFlow((prev) => !prev)
            }
          >
            {showDominoFlow
              ? "Luồng Domino: Bật"
              : "Luồng Domino"}
          </button>

          {/* Nút thử kết nối lại Backend API. */}
          {dataSource !== "API" && onRetryApi && (
            <button
              type="button"
              className="map-ctrl-btn retry-btn"
              onClick={onRetryApi}
            >
              Thử kết nối API
            </button>
          )}

        </div>
      </div>

      {/* ====================================================================
          5.2. BANNER THÔNG TIN TRẠM ĐANG GIÁM SÁT
          Giữ nguyên cấu trúc và vị trí do CSS hiện tại quản lý.
          ==================================================================== */}

      {selectedStation && (
        <div className="map-selected-banner">

          <div className="selected-banner-label">
            ĐANG GIÁM SÁT
          </div>

          <div className="selected-banner-title">
            {selectedStation.station_name ||
              selectedStation.cell_name}
          </div>

          <div className="selected-banner-coords">
            Mã:{" "}
            {selectedStation.cell_name ||
              selectedStation.station_code}
            {" | Tọa độ: "}
            {Number(
              selectedStation.latitude
            ).toFixed(4)}
            {", "}
            {Number(
              selectedStation.longitude
            ).toFixed(4)}
          </div>

        </div>
      )}

      {/* ====================================================================
          5.3. KHUNG BẢN ĐỒ LEAFLET
          ==================================================================== */}

      <LeafletMap
        center={DEFAULT_CENTER}
        zoom={DEFAULT_ZOOM}
        zoomControl={false}
        scrollWheelZoom={true}
        className="network-map"
      >

        {/* Nền bản đồ OpenStreetMap. */}
        <TileLayer
          attribution="&copy; OpenStreetMap contributors — VNPT NetGuard Web GIS"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={18}
        />

        {/* Điều khiển phóng to và thu nhỏ bản đồ. */}
        <ZoomControl position="bottomright" />

        {/* Điều khiển vị trí bản đồ theo trạm được chọn. */}
        <MapViewportController
          selectedStation={selectedStation}
          mapFocus={mapFocus}
        />

        {/* Theo dõi mức zoom của bản đồ. */}
        <SectorZoomController
          onZoom={setMapZoom}
        />

        {/* Tuần 6: Lớp hiển thị quạt phủ sóng Sector. */}
        <SectorFanLayer
          visible={showSectors}
          zoom={mapZoom}
          minZoom={SECTOR_MIN_ZOOM}
          stations={sortedStations}
          onSelectStation={onSelectStation}
          onSectorData={setSectorData}
          refreshKey={dataSource}
        />

        {/* ================================================================
            TUẦN 7 - TÍCH HỢP DOMINO FLOW LAYER
            Phụ trách: Võ Ngọc Quý.

            - Hiển thị luồng lan truyền nguy cơ quá tải.
            - Đồng bộ với danh sách Cell hiện tại.
            - Không tự tạo dữ liệu Domino giả.
            - Chờ tích hợp API của Ngọc Lân.
            ================================================================ */}

        <DominoFlowLayer
          visible={showDominoFlow}
          flows={dominoFlows}
          stations={sortedStations}
          selectedProvince={selectedProvince}
          selectedRisk={selectedRisk}
          selectedRuleGroup={selectedRuleGroup}
          searchTerm={searchTerm}
        />

        {/* Lớp hiển thị vùng nhiệt. */}
        <HeatmapLayer
          stations={sortedStations}
          visible={showHeatmap}
        />

        {/* Lớp hiệu ứng đường truyền cáp quang và sóng 4G LTE. */}
        <NetworkTelemetryLayer
          stations={sortedStations}
          visible={showTelemetry}
        />

        {/* Tuần 5: Lớp khoanh vùng suy giảm Tầng 3. */}
        <ClusterZoneLayer
          clusters={clusters}
          visible={showClusterZones}
          selectedCluster={selectedCluster}
          onSelectCluster={onSelectCluster}
        />

        {/* Giữ nguyên lớp ghi chú chủ quyền Việt Nam.
            Không thay đổi xử lý Hoàng Sa và Trường Sa. */}
        <SovereigntyLayer
          darkMap={darkMap}
        />

        {/* ================================================================
            5.4. HIỂN THỊ CÁC ĐIỂM TRẠM VÀ CELL
            Giữ nguyên thứ tự ưu tiên Đỏ, Vàng, Xanh.
            ================================================================ */}

        {sortedStations.map((station, index) => {

          // Chỉ ẩn chấm Cell khi đã có quạt Sector hợp lệ.
          // Giữ lại chấm Cell nếu API Sector lỗi hoặc thiếu dữ liệu.
          if (
            showFans &&
            sectorKeys.has(sectorCellKey(station))
          ) {
            return null;
          }

          // Chuẩn hóa mức độ rủi ro.
          const riskKey = String(
            station.risk_level || "LOW"
          ).toUpperCase();

          // Chuẩn hóa nhóm cảnh báo A1.
          const ruleGroup = String(
            station.a1_rule_group || ""
          ).toLowerCase();

          // Ưu tiên màu sắc theo nhóm nghiệp vụ A1.
          // Kỹ thuật: màu vàng.
          // Vận hành: màu đỏ.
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

          // Nhãn mức độ rủi ro.
          const riskLabel =
            RISK_LABEL_VN_MAP[riskKey] ||
            (riskKey === "HIGH"
              ? "Nguy cơ cao"
              : riskKey === "MEDIUM"
                ? "Cảnh báo"
                : "An toàn");

          // Chuyển đổi tọa độ Cell.
          const lat = Number(station.latitude);
          const lng = Number(station.longitude);

          // Bỏ qua Cell có tọa độ không hợp lệ.
          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng)
          ) {
            return null;
          }

          // Xác định Cell đang được lựa chọn.
          const isSelected =
            selectedStation &&
            (
              selectedStation.id === station.id ||
              selectedStation.station_code ===
              station.station_code
            );

          return (
            <CircleMarker
              key={
                station.id ??
                station.station_code ??
                index
              }
              center={[lat, lng]}
              radius={isSelected ? 12 : 8}
              pathOptions={{
                color: isSelected
                  ? "#0f172a"
                  : "#ffffff",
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

              {/* Popup hiển thị thông tin chi tiết Cell. */}
              <Popup>
                <div className="gis-popup">

                  {/* Mã Cell và mức độ rủi ro. */}
                  <div className="gis-popup-header">

                    <span className="gis-popup-code">
                      {station.cell_name ||
                        station.station_code ||
                        "CELL"}
                    </span>

                    <span
                      className="gis-popup-badge"
                      style={{
                        backgroundColor: riskColor,
                      }}
                    >
                      {riskLabel}
                    </span>

                  </div>

                  {/* Tên trạm viễn thông. */}
                  <h3 className="gis-popup-title">
                    {station.station_name ||
                      station.name ||
                      "Trạm viễn thông"}
                  </h3>

                  {/* Thông tin trạm eNodeB và tỉnh. */}
                  {station.node_name && (
                    <div className="gis-popup-sub">
                      Trạm eNodeB:{" "}
                      <strong>
                        {station.node_name}
                      </strong>

                      {station.province_code
                        ? ` (${station.province_code})`
                        : ""}
                    </div>
                  )}

                  {/* Bảng thông số KPI của Cell. */}
                  <div className="gis-popup-grid">

                    {/* Tỷ lệ thiết lập cuộc gọi thành công. */}
                    <div className="gis-kpi-cell">
                      <span>CSSR</span>

                      <strong>
                        {formatKPI(
                          station.cssr,
                          "%"
                        )}
                      </strong>
                    </div>

                    {/* Tỷ lệ rớt cuộc gọi. */}
                    <div className="gis-kpi-cell">
                      <span>Rớt cuộc gọi</span>

                      <strong>
                        {formatKPI(
                          station.service_drop_all ??
                          station.packet_loss_rate,
                          "%"
                        )}
                      </strong>
                    </div>

                    {/* Lưu lượng sử dụng. */}
                    <div className="gis-kpi-cell">
                      <span>Lưu lượng</span>

                      <strong>
                        {formatKPI(
                          station.traffic_gb,
                          " GB"
                        )}
                      </strong>
                    </div>

                    {/* Thông lượng tải xuống. */}
                    <div className="gis-kpi-cell">
                      <span>Thông lượng</span>

                      <strong>
                        {formatKPI(
                          station.user_dl_avg_thput ??
                          station.throughput_mbps,
                          " Mbps"
                        )}
                      </strong>
                    </div>

                    {/* Độ trễ mạng. */}
                    <div className="gis-kpi-cell">
                      <span>Độ trễ</span>

                      <strong>
                        {formatKPI(
                          station.latency_ms,
                          " ms"
                        )}
                      </strong>
                    </div>

                    {/* Điểm rủi ro dự báo từ AI. */}
                    <div className="gis-kpi-cell">
                      <span>Điểm AI</span>

                      <strong>
                        {formatKPI(
                          station.risk_score,
                          "/100"
                        )}
                      </strong>
                    </div>

                  </div>

                  {/* Hiển thị nhóm cảnh báo A1. */}
                  {station.a1_rule_group && (
                    <div className="gis-popup-rule">
                      Nhóm cảnh báo:{" "}

                      <strong>
                        {getRuleGroupLabel(
                          station.a1_rule_group
                        )}
                      </strong>
                    </div>
                  )}

                  {/* Hiển thị nguyên nhân gốc Tầng 2 - A4. */}
                  {Array.isArray(station.a4_flags) &&
                    station.a4_flags.length > 0 && (
                      <div className="gis-popup-flags">

                        <div className="flags-label">
                          Nguyên nhân gốc Tầng 2 (A4):
                        </div>

                        <div className="flags-list">
                          {station.a4_flags.map((flag) => (
                            <span
                              key={flag}
                              className="flag-tag"
                            >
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

      {/* ====================================================================
          6. BẢNG CHÚ GIẢI RỦI RO BẢN ĐỒ
          ==================================================================== */}

      <div className="map-legend">

        <div className="legend-title">
          CHÚ GIẢI RỦI RO VNPT NET
        </div>

        {/* ==================================================================
            6.1. CHÚ GIẢI QUẠT PHỦ SÓNG - TUẦN 6
            Bổ sung diễn giải nghiệp vụ theo yêu cầu Tuần 7.
            ================================================================== */}

        {showSectors && (
          <div
            style={{
              marginBottom: 8,
              paddingBottom: 8,
              borderBottom: "1px solid #64748b66",
            }}
          >

            {/* Tiêu đề nhóm chú giải Sector. */}
            <div
              style={{
                fontWeight: 600,
                marginBottom: 5,
              }}
            >
              QUẠT PHỦ SÓNG
            </div>

            {/* Trạng thái dữ liệu Sector. */}
            <div style={{ marginBottom: 5 }}>
              {sectorData.status === "loading"
                ? "Đang tải Sector..."
                : sectorData.status === "error"
                  ? "Lỗi API Sector – giữ chấm Cell"
                  : sectorData.status === "fallback"
                    ? "Sector: Dữ liệu dự phòng"
                    : sectorData.status === "api"
                      ? "Sector: API trực tiếp"
                      : "Chờ dữ liệu"}
            </div>

            {/* Hướng dẫn mức zoom để hiển thị quạt. */}
            <div style={{ marginBottom: 5 }}>
              {mapZoom < SECTOR_MIN_ZOOM
                ? "Phóng to đến mức 14 để xem quạt"
                : "Chế độ chi tiết Cell"}
            </div>

            {/* Tím nét đứt: Sóng yếu hoặc lõm sóng. */}
            <div className="legend-item">
              <span
                style={{
                  width: 22,
                  borderTop: "3px dashed #a855f7",
                }}
              />

              <span>
                Sóng yếu/Lõm sóng
              </span>
            </div>

            {/* Cam: Nghẽn tải giờ cao điểm. */}
            <div className="legend-item">
              <span
                style={{
                  width: 22,
                  borderTop: "3px solid #ea580c",
                }}
              />

              <span>
                Nghẽn tải giờ cao điểm
              </span>
            </div>

            {/* Xám: Chưa đủ dữ liệu đánh giá. */}
            <div className="legend-item">
              <span
                style={{
                  width: 22,
                  borderTop: "3px solid #94a3b8",
                }}
              />

              <span>
                Chưa đủ dữ liệu
              </span>
            </div>

          </div>
        )}

        {/* ==================================================================
            6.2. CHÚ GIẢI DOMINO FLOW LAYER - TUẦN 7
            Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).

            - Đỏ: impact_score >= 0.75.
            - Cam: impact_score từ 0.40 đến dưới 0.75.
            - Mũi tên biểu thị hướng lan truyền nguy cơ.
            - Chỉ xuất hiện khi người dùng bật lớp Domino.
            ================================================================== */}

        {showDominoFlow && (
          <div className="domino-legend">

            {/* Tiêu đề nhóm chú giải Domino. */}
            <div className="domino-legend-title">
              LUỒNG DOMINO
            </div>

            {/* Trạng thái nguồn dữ liệu Domino. */}
            <div
              className="domino-data-status"
              role="status"
            >
              {dominoStatus === "loading"
                ? "Đang tải Domino..."
                : dominoStatus === "error"
                  ? "Lỗi tải dữ liệu Domino"
                  : dominoStatus === "fallback"
                    ? "Domino: Dữ liệu dự phòng"
                    : dominoStatus === "api"
                      ? "Domino: API trực tiếp"
                      : "Đang chờ tích hợp API Domino"}
            </div>

            {/* Chú giải mức độ nguy cơ lan truyền cao. */}
            <div className="legend-item">

              <span
                className="domino-legend-line domino-legend-high"
                aria-hidden="true"
              />

              <span>
                Nguy cơ cao (điểm từ 0.75)
              </span>

            </div>

            {/* Chú giải mức độ nguy cơ lan truyền trung bình. */}
            <div className="legend-item">

              <span
                className="domino-legend-line domino-legend-medium"
                aria-hidden="true"
              />

              <span>
                Nguy cơ trung bình
                (0.40 đến dưới 0.75)
              </span>

            </div>

            {/* Giải thích ý nghĩa nghiệp vụ của mũi tên. */}
            <div className="domino-legend-description">
              Mũi tên Đỏ/Cam: Hướng nguy cơ quá tải
              lan sang trạm hàng xóm.
            </div>

          </div>
        )}

        {/* ==================================================================
            6.3. CHÚ GIẢI RỦI RO CELL HIỆN TẠI
            Giữ nguyên quy tắc màu sắc nghiệp vụ A1.
            ================================================================== */}

        {/* Đỏ: Nhóm cảnh báo vận hành. */}
        <div className="legend-item">

          <span className="legend-dot dot-high" />

          <span>
            Nguy cơ cao / Vận hành (A1_rule_vh)
          </span>

        </div>

        {/* Vàng: Nhóm cảnh báo kỹ thuật. */}
        <div className="legend-item">

          <span className="legend-dot dot-medium" />

          <span>
            Cảnh báo / Kỹ thuật (A1_rule_kt)
          </span>

        </div>

        {/* Xanh: Cell hoạt động ổn định. */}
        <div className="legend-item">

          <span className="legend-dot dot-low" />

          <span>
            Hoạt động ổn định (NORMAL)
          </span>

        </div>

      </div>

    </div>
  );
}

// Xuất component để sử dụng trong App.jsx.
export default MapContainer;

// ==============================================================================
// KẾT THÚC COMPONENT MAP CONTAINER
//
// Dự án: VNPT NetGuard AIOps
// Đề tài: N3.2
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA)
//
// BỔ SUNG TUẦN 7:
// - Tích hợp DominoFlowLayer.
// - Nút bật/tắt luồng Domino.
// - Chú giải nguy cơ lan truyền.
// - Đồng bộ danh sách Cell theo bộ lọc.
// - Chuẩn bị tiếp nhận dữ liệu API Domino.
//
// GIỮ NGUYÊN:
// - HeatmapLayer.
// - ClusterZoneLayer.
// - SectorFanLayer.
// - NetworkTelemetryLayer.
// - SovereigntyLayer.
// - Popup KPI.
// - Chế độ bản đồ sáng/tối.
// - Chế độ sa bàn 3D.
// - Thứ tự ưu tiên hiển thị Cell.
//
// TRẠNG THÁI TÍCH HỢP:
// - Chờ API Domino của Ngọc Lân được tích hợp.
// - Cần kiểm thử giao diện và nghiệp vụ thực tế.
// ==============================================================================
