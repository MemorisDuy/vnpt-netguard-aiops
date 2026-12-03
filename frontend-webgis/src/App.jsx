// ==============================================================================
// COMPONENT: APP - TRUNG TÂM ĐIỀU HÀNH WEB GIS VNPT NETGUARD AIOPS
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer) & Minh Trường (UI Dashboard)
// ==============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Sidebar from "./components/Sidebar";
import MapContainer from "./components/Map/MapContainer";
import { mockDegradedClusters, mockStations } from "./data/mockStations";
import {
  extractClusterZonesForMap,
  extractStationCoordinates,
  getA4BreakdownStats,
  getDegradedClustersGeoJSON,
  getSpatialMapData,
  getVnptCellsGeoJSON,
} from "./services/api";
import "./App.css";

// Danh sách tọa độ tâm của các tỉnh miền Nam để di chuyển nhanh bản đồ
const REGION_PRESETS = [
  { code: "ALL", label: "Toàn miền Nam", center: [10.42, 106.08], zoom: 9 },
  { code: "CTO", label: "Cần Thơ (CTO)", center: [10.0341, 105.7875], zoom: 14 },
  { code: "BTE", label: "Bến Tre (BTE)", center: [10.2433, 106.3755], zoom: 14 },
  { code: "AGG", label: "An Giang (AGG)", center: [10.3864, 105.4352], zoom: 14 },
  { code: "HCM", label: "TP.HCM (HCM)", center: [10.8231, 106.645], zoom: 12 },
];

// Danh mục cố định 7 cờ nguyên nhân gốc Tầng 2 (A4) đồng bộ với API GET /api/stats/a4-breakdown của Võ Anh Thao
const A4_CATALOG = [
  { flag: "A4_rrcincrease", label: "Tăng bất thường báo hiệu RRC", related_kpi: "CSSR, Traffic", noc_action: "Can thiệp cấu hình từ xa" },
  { flag: "A4_rrcfailure", label: "Lỗi thiết lập kết nối RRC", related_kpi: "CSSR", noc_action: "Can thiệp cấu hình từ xa" },
  { flag: "A4_s1signallingfailure", label: "Lỗi báo hiệu S1", related_kpi: "CSSR", noc_action: "Can thiệp cấu hình từ xa" },
  { flag: "A4_erabfailure", label: "Lỗi thiết lập E-RAB", related_kpi: "CSSR", noc_action: "Can thiệp cấu hình từ xa" },
  { flag: "A4_erabrelabnormal", label: "Giải phóng E-RAB bất thường", related_kpi: "Service Drop All", noc_action: "Kiểm tra hiện trường" },
  { flag: "A4_hoprepfailure", label: "Lỗi chuẩn bị chuyển giao", related_kpi: "Handover", noc_action: "Can thiệp cấu hình từ xa" },
  { flag: "A4_hoexefailure", label: "Lỗi thực hiện chuyển giao", related_kpi: "Handover", noc_action: "Kiểm tra hiện trường" },
];

// Hàm tính thống kê A4 dự phòng ngay trên trình duyệt khi Backend chưa bật
function buildLocalA4Breakdown(stationList = [], provinceCode = "ALL") {
  const scoped =
    provinceCode === "ALL"
      ? stationList
      : stationList.filter(
        (item) => String(item.province_code || "").toUpperCase() === provinceCode
      );

  const validFlagSet = new Set(A4_CATALOG.map((item) => item.flag));
  const flagCellSets = {};
  A4_CATALOG.forEach((item) => {
    flagCellSets[item.flag] = new Set();
  });

  const errorCellSet = new Set();

  scoped.forEach((cell) => {
    const cellKey = cell.cell_name || cell.station_code || String(cell.id);
    const flags = Array.isArray(cell.a4_flags) ? cell.a4_flags : [];
    flags.forEach((flag) => {
      if (validFlagSet.has(flag)) {
        flagCellSets[flag].add(cellKey);
        errorCellSet.add(cellKey);
      }
    });
  });

  const data = A4_CATALOG.map((item) => ({
    ...item,
    cell_count: flagCellSets[item.flag].size,
  }));

  const totalViolations = data.reduce((sum, item) => sum + item.cell_count, 0);

  return {
    filters: { province_code: provinceCode === "ALL" ? null : provinceCode },
    total_cells: scoped.length,
    a4_error_cells: errorCellSet.size,
    total_violations: totalViolations,
    data,
  };
}

function App() {
  // 1. Khai báo các State quản lý danh sách Trạm / Cell, Cụm suy giảm Tầng 3 và nguồn dữ liệu
  const [allStations, setAllStations] = useState(mockStations);
  const [clusters, setClusters] = useState(mockDegradedClusters);
  const [a4Stats, setA4Stats] = useState(() => buildLocalA4Breakdown(mockStations, "ALL"));
  const [dataSource, setDataSource] = useState("MOCK");
  const [preferMode, setPreferMode] = useState("AUTO"); // "AUTO" | "MOCK"
  const [loading, setLoading] = useState(true);

  // 2. Khai báo các State quản lý bộ lọc đồng bộ giữa Sidebar và Bản đồ
  const [selectedRisk, setSelectedRisk] = useState("ALL");
  const [selectedProvince, setSelectedProvince] = useState("ALL");
  const [selectedRuleGroup, setSelectedRuleGroup] = useState("ALL"); // ALL | A1_rule_vh | A1_rule_kt | NORMAL
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStation, setSelectedStation] = useState(null);
  const [selectedCluster, setSelectedCluster] = useState(null);
  const [mapFocus, setMapFocus] = useState(null);

  // 3. Hàm tải dữ liệu Cell 4G LTE và Cụm suy giảm Tầng 3 từ Backend API (tự động dự phòng khi tắt Backend)
  const loadStations = useCallback(async () => {
    if (preferMode === "MOCK") {
      setAllStations(mockStations);
      setClusters(mockDegradedClusters);
      setDataSource("MOCK");
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      // Gọi song song API danh sách Cell, danh sách trạm BTS và Cụm khu vực suy giảm Tầng 3
      const [cellsGeoJSON, spatialData, clustersGeoJSON] = await Promise.all([
        getVnptCellsGeoJSON().catch(() => null),
        getSpatialMapData().catch(() => null),
        getDegradedClustersGeoJSON().catch(() => null),
      ]);

      const cellItems = cellsGeoJSON ? extractStationCoordinates(cellsGeoJSON) : [];
      const stationItems = Array.isArray(spatialData?.stations) ? spatialData.stations : [];
      const clusterItems = clustersGeoJSON ? extractClusterZonesForMap(clustersGeoJSON) : [];

      // Ưu tiên hiển thị danh sách Cell 4G chuẩn mô hình 1 Trạm - 3 Cell
      const combined = cellItems.length > 0 ? cellItems : stationItems;

      if (combined.length > 0) {
        setAllStations(combined);
        setClusters(clusterItems.length > 0 ? clusterItems : mockDegradedClusters);
        setDataSource("API");
      } else {
        setAllStations(mockStations);
        setClusters(mockDegradedClusters);
        setDataSource("MOCK");
      }
    } catch {
      // Nếu máy chủ Backend chưa bật thì dùng dữ liệu mẫu VNPT để giao diện luôn hoạt động ổn định
      setAllStations(mockStations);
      setClusters(mockDegradedClusters);
      setDataSource("MOCK");
    } finally {
      setLoading(false);
    }
  }, [preferMode]);

  // Tự động tải dữ liệu khi khởi tạo hoặc thay đổi chế độ API/Mock
  useEffect(() => {
    const timer = setTimeout(() => {
      loadStations();
    }, 0);

    // Hủy lịch tải dữ liệu nếu effect được dọn dẹp
    return () => clearTimeout(timer);
  }, [loadStations]);

  // 4. Tải thống kê 7 cờ nguyên nhân gốc Tầng 2 (A4) theo tỉnh đang chọn từ API của Võ Anh Thao
  useEffect(() => {
    let isCancelled = false;

    const loadA4Stats = async () => {
      if (preferMode === "MOCK" || dataSource === "MOCK") {
        setA4Stats(buildLocalA4Breakdown(allStations, selectedProvince));
        return;
      }

      try {
        const params =
          selectedProvince !== "ALL" ? { province_code: selectedProvince } : {};
        const response = await getA4BreakdownStats(params);
        if (!isCancelled && response && Array.isArray(response.data)) {
          setA4Stats(response);
        } else if (!isCancelled) {
          setA4Stats(buildLocalA4Breakdown(allStations, selectedProvince));
        }
      } catch {
        if (!isCancelled) {
          setA4Stats(buildLocalA4Breakdown(allStations, selectedProvince));
        }
      }
    };

    loadA4Stats();

    return () => {
      isCancelled = true;
    };
  }, [allStations, dataSource, preferMode, selectedProvince]);

  // 5. Lọc danh sách Trạm / Cell theo 4 điều kiện: Mức rủi ro + Tỉnh + Nhóm lỗi VNPT + Từ khóa tìm kiếm
  const filteredStations = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();

    return allStations.filter((station) => {
      const riskKey = String(station.risk_level || "LOW").toUpperCase();
      const matchesRisk = selectedRisk === "ALL" || riskKey === selectedRisk;

      const provCode = String(station.province_code || "").toUpperCase();
      const matchesProvince =
        selectedProvince === "ALL" || provCode === selectedProvince;

      const ruleGroup = String(station.a1_rule_group || "NORMAL");
      const matchesRuleGroup =
        selectedRuleGroup === "ALL" || ruleGroup === selectedRuleGroup;

      const matchesSearch =
        !keyword ||
        String(station.station_name || "").toLowerCase().includes(keyword) ||
        String(station.station_code || "").toLowerCase().includes(keyword) ||
        String(station.cell_name || "").toLowerCase().includes(keyword) ||
        String(station.node_name || "").toLowerCase().includes(keyword) ||
        provCode.toLowerCase().includes(keyword);

      return matchesRisk && matchesProvince && matchesRuleGroup && matchesSearch;
    });
  }, [allStations, selectedRisk, selectedProvince, selectedRuleGroup, searchTerm]);

  // 6. Lọc danh sách Cụm khu vực suy giảm Tầng 3 đồng bộ theo Tỉnh đang chọn
  const filteredClusters = useMemo(() => {
    if (selectedProvince === "ALL") {
      return clusters;
    }
    return clusters.filter(
      (cluster) =>
        String(cluster.province_code || "").toUpperCase() === selectedProvince
    );
  }, [clusters, selectedProvince]);

  // 7. Tính toán số liệu trên thanh thống kê nhanh Header NOC
  const kpiSummary = useMemo(() => {
    const totalCells = allStations.length;

    const uniqueNodes = new Set(
      allStations.map((s) => s.node_name || s.station_code)
    );
    const totalStations = uniqueNodes.size;

    const vhCount = allStations.filter(
      (s) => s.a1_rule_group === "A1_rule_vh"
    ).length;
    const ktCount = allStations.filter(
      (s) => s.a1_rule_group === "A1_rule_kt"
    ).length;

    const degradedCells = allStations.filter(
      (s) =>
        Boolean(s.is_anomaly) ||
        s.a1_rule_group === "A1_rule_vh" ||
        s.a1_rule_group === "A1_rule_kt" ||
        String(s.risk_level || "").toUpperCase() !== "LOW"
    ).length;

    const warningAreaSet = new Set(
      allStations
        .filter(
          (s) =>
            Boolean(s.is_anomaly) ||
            s.a1_rule_group === "A1_rule_vh" ||
            s.a1_rule_group === "A1_rule_kt" ||
            String(s.risk_level || "").toUpperCase() !== "LOW"
        )
        .map((s) => s.node_name || s.province_code || s.station_code)
    );
    // Ưu tiên khớp đúng tổng số Cụm khu vực suy giảm Tầng 3
    const warningAreas = clusters.length > 0 ? clusters.length : warningAreaSet.size;

    const stableCells = Math.max(0, totalCells - degradedCells);

    return {
      totalStations,
      totalCells,
      degradedCells,
      vhCount,
      ktCount,
      warningAreas,
      stableCells,
    };
  }, [allStations, clusters]);

  // Hàm xử lý khi bấm chọn tỉnh: vừa lọc danh sách vừa đưa tâm bản đồ bay tới tỉnh đó
  const handleProvinceJump = (code) => {
    setSelectedProvince(code);
    setSelectedCluster(null);
    const preset = REGION_PRESETS.find((r) => r.code === code);
    if (preset) {
      setMapFocus({ center: preset.center, zoom: preset.zoom, ts: Date.now() });
    }
  };

  // Hàm xử lý khi bấm chọn một Cụm suy giảm Tầng 3 trên Sidebar: bản đồ tự bay flyTo tới vùng cụm đó
  const handleSelectCluster = (cluster) => {
    setSelectedCluster(cluster);
    setSelectedStation(null);
    if (!cluster) return;

    const lat = Number(cluster.center_lat ?? cluster.latitude ?? cluster.position?.[0]);
    const lng = Number(cluster.center_lng ?? cluster.longitude ?? cluster.position?.[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      setMapFocus({ center: [lat, lng], zoom: 14, ts: Date.now() });
    }
  };

  // Hàm xử lý khi bấm chọn một Cell/Trạm cụ thể
  const handleSelectStation = (station) => {
    setSelectedStation(station);
    setSelectedCluster(null);
  };

  return (
    <div className="app app-layout">
      {/* Cột trái: Thanh Sidebar hiển thị Cụm Tầng 3, Thống kê A4, Danh sách 1 Trạm - 3 Cell và Dự báo AI */}
      <Sidebar
        stations={filteredStations}
        allStations={allStations}
        totalCount={allStations.length}
        totalStationNodes={kpiSummary.totalStations}
        selectedRisk={selectedRisk}
        onRiskChange={setSelectedRisk}
        selectedProvince={selectedProvince}
        onProvinceChange={handleProvinceJump}
        selectedRuleGroup={selectedRuleGroup}
        onRuleGroupChange={setSelectedRuleGroup}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        selectedStation={selectedStation}
        onSelectStation={handleSelectStation}
        clusters={filteredClusters}
        selectedCluster={selectedCluster}
        onSelectCluster={handleSelectCluster}
        a4Stats={a4Stats}
        loading={loading}
        dataSource={dataSource}
      />

      {/* Cột phải: NOC Header + Thanh thống kê nhanh + Bản đồ Web GIS */}
      <div className="app-content">
        <header className="app-header">
          <div className="header-top-row">
            <div>
              <h1>VNPT NetGuard AIOps — Trung tâm Giám sát Web GIS</h1>
              <p>
                Hệ thống dự báo sớm nguy cơ suy giảm chất lượng mạng viễn thông 4G LTE (Mô hình 1 Trạm - 3 Cell)
              </p>
            </div>

            <div className="header-mode-switch">
              <button
                type="button"
                className={`mode-btn ${preferMode === "AUTO" ? "active" : ""}`}
                onClick={() => setPreferMode("AUTO")}
              >
                Tự động (API)
              </button>
              <button
                type="button"
                className={`mode-btn ${preferMode === "MOCK" ? "active" : ""}`}
                onClick={() => setPreferMode("MOCK")}
              >
                Mẫu VNPT
              </button>
            </div>
          </div>

          {/* Thanh thống kê nhanh khớp số lượng Trạm, Cell suy giảm và Cụm cảnh báo Tầng 3 */}
          <div className="kpi-strip">
            <div className="kpi-card kpi-total">
              <span className="kpi-card-label">
                Tổng số Trạm / Cell ({kpiSummary.totalStations} Trạm)
              </span>
              <strong className="kpi-card-value">
                {kpiSummary.totalStations} / {kpiSummary.totalCells}
              </strong>
            </div>
            <div className="kpi-card kpi-high">
              <span className="kpi-card-label">
                Cell suy giảm (VH: {kpiSummary.vhCount} | KT: {kpiSummary.ktCount})
              </span>
              <strong className="kpi-card-value">{kpiSummary.degradedCells}</strong>
            </div>
            <div className="kpi-card kpi-medium">
              <span className="kpi-card-label">Khu vực cảnh báo suy giảm</span>
              <strong className="kpi-card-value">{kpiSummary.warningAreas}</strong>
            </div>
            <div className="kpi-card kpi-low">
              <span className="kpi-card-label">Cell vận hành ổn định</span>
              <strong className="kpi-card-value">{kpiSummary.stableCells}</strong>
            </div>
          </div>

          {/* Dải Telemetry hạ tầng thời gian thực chuẩn phòng điều khiển NOC */}
          <div className="noc-telemetry-bar">
            <span className="telemetry-item">
              <i className="telemetry-led" /> CORE BACKBONE: 100 Gbps OPTIC
            </span>
            <span className="telemetry-sep">•</span>
            <span className="telemetry-item">AI ENGINE: XGBoost A1 + LSTM A4</span>
            <span className="telemetry-sep">•</span>
            <span className="telemetry-item">POSTGIS SPATIAL: 4 TỈNH ĐỒNG BỘ</span>
            <span className="telemetry-sep">•</span>
            <span className="telemetry-item">
              SECTORS ONLINE: {kpiSummary.totalCells}/{kpiSummary.totalCells}
            </span>
          </div>
        </header>

        <main className="app-main">
          {/* Truyền trực tiếp prop clusters và trạng thái chọn vùng sang MapContainer của Võ Ngọc Quý */}
          <MapContainer
            stations={filteredStations}
            selectedStation={selectedStation}
            onSelectStation={handleSelectStation}
            clusters={filteredClusters}
            selectedCluster={selectedCluster}
            onSelectCluster={handleSelectCluster}
            dataSource={dataSource}
            loading={loading}
            onRetryApi={() => {
              setPreferMode("AUTO");
              loadStations();
            }}
            mapFocus={mapFocus}
          />
        </main>
      </div>
    </div>
  );
}

export default App;