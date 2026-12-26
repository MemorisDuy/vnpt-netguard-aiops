// ==============================================================================
// COMPONENT: APP - TRUNG TÂM ĐIỀU HÀNH WEB GIS VNPT NETGUARD AIOPS (NOC V2)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer) & Minh Trường (UI Dashboard)
// ==============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Sidebar from "./components/Sidebar";
import MapContainer from "./components/Map/MapContainer";
import HelpGuideModal from "./components/HelpGuideModal";
import { LiveClockBadge, MatrixRain } from "./components/CyberFx";
import { mockDegradedClusters, mockStations } from "./data/mockStations";
import * as apiService from "./services/api";
import "./App.css";
import "./cyber-theme.css";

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

// Bảng dữ liệu thuê bao giả lập chuẩn theo hợp đồng Mục 8 tài liệu 04 (trước khi Lân bàn giao getPriorityRanking)
const MOCK_SUBSCRIBER_PROFILE = {
  "4G-CRA032M11-CTO": { affected_subscribers: 460, vip_subscribers: 9 },
  "4G-CPH070M11-AGG": { affected_subscribers: 430, vip_subscribers: 8 },
  BTS_001: { affected_subscribers: 450, vip_subscribers: 8 },
  "4G-CRA032M12-CTO": { affected_subscribers: 320, vip_subscribers: 5 },
  "4G-CTH013M12-BTE": { affected_subscribers: 300, vip_subscribers: 4 },
  "4G-CTH013M11-BTE": { affected_subscribers: 180, vip_subscribers: 2 },
  BTS_002: { affected_subscribers: 190, vip_subscribers: 2 },
};

// Hàm tính bảng xếp hạng ưu tiên P1 / P2 / P3 theo đúng công thức Mục 8.4 tài liệu 04 của Võ Anh Thao
function buildMockPriorityRanking(stationList = [], provinceCode = "ALL") {
  const scoped =
    provinceCode === "ALL"
      ? stationList
      : stationList.filter(
        (item) => String(item.province_code || "").toUpperCase() === provinceCode
      );

  // Đếm số Cell đang suy giảm trong cùng một trạm eNodeB (1..3)
  const affectedByNode = {};
  scoped.forEach((cell) => {
    const nodeKey = cell.node_name || cell.station_code;
    const degraded =
      Boolean(cell.is_anomaly) ||
      cell.a1_rule_group === "A1_rule_vh" ||
      cell.a1_rule_group === "A1_rule_kt" ||
      String(cell.risk_level || "").toUpperCase() !== "LOW";
    if (degraded) {
      affectedByNode[nodeKey] = (affectedByNode[nodeKey] || 0) + 1;
    }
  });

  const degradedCells = scoped.filter(
    (cell) =>
      Boolean(cell.is_anomaly) ||
      cell.a1_rule_group === "A1_rule_vh" ||
      cell.a1_rule_group === "A1_rule_kt" ||
      String(cell.risk_level || "").toUpperCase() !== "LOW"
  );

  return degradedCells
    .map((cell) => {
      const cellCode = cell.cell_name || cell.station_code;
      const nodeKey = cell.node_name || cell.station_code;
      const affectedCells = Math.min(3, Math.max(1, affectedByNode[nodeKey] || 1));
      const riskPercent = Number(
        cell.risk_score ?? (cell.a1_rule_group === "A1_rule_vh" ? 86 : 62)
      );

      const preset = MOCK_SUBSCRIBER_PROFILE[cellCode];
      const trafficGb = Number(cell.traffic_gb ?? 5);
      const affectedSubscribers =
        preset?.affected_subscribers ??
        Math.min(500, Math.max(120, Math.round(trafficGb * 48 + (cell.a1_rule_group === "A1_rule_vh" ? 130 : 40))));
      const vipSubscribers =
        preset?.vip_subscribers ??
        Math.min(10, Math.max(1, Math.round(affectedSubscribers / 60)));

      // Công thức Mục 8.4: 0.40*S_sub + 0.30*S_vip + 0.20*S_risk + 0.10*S_scope
      const subscriberScore = Math.min(affectedSubscribers / 500, 1) * 100;
      const vipScore = Math.min(vipSubscribers / 10, 1) * 100;
      const riskScore = Math.min(100, Math.max(0, riskPercent));
      const scopeScore = (affectedCells / 3) * 100;

      const rawScore =
        0.4 * subscriberScore +
        0.3 * vipScore +
        0.2 * riskScore +
        0.1 * scopeScore;

      let priority = "P3";
      let sla = { response_minutes: 60, resolution_minutes: 480, verification_minutes: 120 };
      let slaHours = 8;
      let actionRecommendation = "Theo dõi và tối ưu tham số trong khung SLA P3 (8 giờ)";

      if (rawScore >= 75) {
        priority = "P1";
        sla = { response_minutes: 15, resolution_minutes: 120, verification_minutes: 120 };
        slaHours = 2;
        actionRecommendation = "Cứu hỏa khẩn cấp: Tiếp nhận trong 15 phút, xử lý trong 2 giờ (SLA P1)";
      } else if (rawScore >= 45) {
        priority = "P2";
        sla = { response_minutes: 30, resolution_minutes: 240, verification_minutes: 120 };
        slaHours = 4;
        actionRecommendation = "Ưu tiên cao: Tiếp nhận trong 30 phút, can thiệp trong 4 giờ (SLA P2)";
      }

      const department =
        cell.a1_rule_group === "A1_rule_vh"
          ? "Phòng Vận hành"
          : cell.a1_rule_group === "A1_rule_kt"
            ? "Phòng Kỹ thuật"
            : "Ổn định";

      return {
        ...cell,
        cell_name: cellCode,
        node_name: nodeKey,
        priority,
        priority_tier: priority,
        priority_score: Number(rawScore.toFixed(2)),
        data_source: "SIMULATED",
        formula_version: "prototype-v1",
        department,
        sla,
        sla_hours: slaHours,
        action_recommendation: actionRecommendation,
        inputs: {
          affected_subscribers: affectedSubscribers,
          vip_subscribers: vipSubscribers,
          risk_percent: riskScore,
          affected_cells: affectedCells,
        },
        score_components: {
          subscriber_score: Number(subscriberScore.toFixed(2)),
          vip_score: Number(vipScore.toFixed(2)),
          risk_score: Number(riskScore.toFixed(2)),
          scope_score: Number(scopeScore.toFixed(2)),
        },
      };
    })
    .sort((a, b) => b.priority_score - a.priority_score);
}

// Hàm tạo dữ liệu chẩn đoán mẫu chuẩn theo hợp đồng Mục 7 tài liệu 04 của Võ Anh Thao (S1 -> RRC -> E-RAB -> NONE)
function buildMockDiagnosis(station, allStations = []) {
  if (!station) return null;

  const cellName = station.cell_name || station.station_code || "UNKNOWN_CELL";
  const nodeName = station.node_name || station.station_code || "UNKNOWN_NODE";
  const siblingCells = allStations.filter(
    (item) => (item.node_name || item.station_code) === nodeName
  );
  const stationCells = siblingCells.length > 0 ? siblingCells : [station];
  const totalCells = stationCells.length;
  const comparableCells = totalCells;
  const affectedCells = stationCells.filter(
    (item) =>
      Boolean(item.is_anomaly) ||
      item.a1_rule_group === "A1_rule_vh" ||
      item.a1_rule_group === "A1_rule_kt"
  ).length;
  const completeStationData = totalCells >= 3;

  const flags = Array.isArray(station.a4_flags) ? station.a4_flags : [];
  const isAnomaly =
    Boolean(station.is_anomaly) ||
    station.a1_rule_group === "A1_rule_vh" ||
    station.a1_rule_group === "A1_rule_kt";
  const serviceDrop = Number(station.service_drop_all ?? station.packet_loss_rate ?? 0);

  let diagnosis = "NONE";
  let recommendation = null;
  let reason = "Cell đang vận hành ổn định trong ngưỡng KPI quy chuẩn VNPT NET.";

  if (isAnomaly) {
    if (flags.includes("A4_s1signallingfailure")) {
      diagnosis = "S1";
      recommendation = "Đi hiện trường";
      reason =
        "Phát hiện cờ A4_s1signallingfailure trên trạm. Nghi ngờ sự cố truyền dẫn S1 hoặc lỗi thiết bị chung cấp eNodeB, cần kiểm tra hiện trường.";
    } else if (flags.includes("A4_rrcfailure") || flags.includes("A4_rrcincrease")) {
      diagnosis = "RRC";
      recommendation = "Đi hiện trường";
      reason =
        "Cell suy giảm kèm cờ báo hiệu RRC (A4_rrcfailure / A4_rrcincrease). Nghi ngờ lỗi cục bộ tại hướng phát sóng của ăng-ten, cần xác minh thiết bị và vùng phủ.";
    } else if (
      flags.includes("A4_erabrelabnormal") ||
      flags.includes("A4_erabfailure") ||
      serviceDrop > 3
    ) {
      diagnosis = "E-RAB";
      recommendation = "Fix từ xa";
      reason =
        "Tỷ lệ rớt kết nối hoặc cờ E-RAB tăng cao bất thường. Đề xuất kiểm tra và can thiệp tối ưu tham số cấu hình từ xa.";
    } else {
      diagnosis = "NONE";
      recommendation = null;
      reason =
        "Cell có dấu hiệu suy giảm KPI nhưng chưa đủ bằng chứng phân nhánh S1, RRC hoặc E-RAB. Cần theo dõi bổ sung dữ liệu.";
    }
  }

    const department =
    station.a1_rule_group === "A1_rule_vh"
      ? "Phòng Vận hành"
      : station.a1_rule_group === "A1_rule_kt"
        ? "Phòng Kỹ thuật"
        : null;

  // Bo sung phac do 4 buoc xu ly va link Google Maps dong bo voi diagnosisController.js cua Vo Anh Thao
  const playbookMap = {
    RRC: {
      action_mode: "FIELD_DISPATCH",
      estimated_minutes: 60,
      playbook_steps: [
        "Kiểm tra cảnh báo RRC và KPI của Cell bị suy giảm.",
        "Kiểm tra tình trạng ăng-ten, cáp kết nối và thiết bị RRU tại hiện trường.",
        "Đo kiểm chất lượng tín hiệu và xác minh vùng phủ của Cell.",
        "Đối chiếu lại KPI sau khi xử lý và xác nhận kết quả.",
      ],
    },
    S1: {
      action_mode: "FIELD_DISPATCH",
      estimated_minutes: 90,
      playbook_steps: [
        "Kiểm tra cảnh báo S1 của các Cell thuộc cùng trạm eNodeB.",
        "Kiểm tra kết nối truyền dẫn giữa eNodeB và mạng lõi.",
        "Kiểm tra thiết bị truyền dẫn, cáp quang và nguồn điện tại trạm.",
        "Xác minh trạng thái báo hiệu S1 và theo dõi KPI sau xử lý.",
      ],
    },
    "E-RAB": {
      action_mode: "REMOTE_FIX",
      estimated_minutes: 30,
      playbook_steps: [
        "Kiểm tra tỷ lệ rớt kết nối và bộ đếm E-RAB bất thường.",
        "Phân tích nhật ký kết nối và mức sử dụng tài nguyên mạng.",
        "Rà soát cấu hình E-RAB và đề xuất điều chỉnh nếu cần thiết.",
        "Theo dõi tỷ lệ rớt kết nối và đánh giá lại KPI.",
      ],
    },
  };
  const playbook = playbookMap[diagnosis] || {
    action_mode: null,
    estimated_minutes: null,
    playbook_steps: [],
  };

  const lat = Number(station.latitude);
  const lng = Number(station.longitude);
  const googleMapsUrl =
    Number.isFinite(lat) && Number.isFinite(lng)
      ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
      : null;

  return {
    cell_name: cellName,
    node_name: nodeName,
    enodeb_id: station.enodeb_id ?? null,
    province_code: station.province_code || "VN",
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lng) ? lng : null,
    sta_datetime: station.updated_at || new Date().toISOString(),
    diagnosis,
    is_anomaly: isAnomaly,
    a1_rule_group: station.a1_rule_group || "NORMAL",
    department,
    recommendation,
    reason,
    action_mode: playbook.action_mode,
    playbook_steps: playbook.playbook_steps,
    estimated_minutes: playbook.estimated_minutes,
    google_maps_url: googleMapsUrl,
    total_cells: totalCells,
    comparable_cells: comparableCells,
    affected_cells: affectedCells,
    complete_station_data: completeStationData,
    kpi: {
      cssr: station.cssr ?? null,
      service_drop_all: station.service_drop_all ?? station.packet_loss_rate ?? null,
      traffic_gb: station.traffic_gb ?? null,
    },
    a4_flags: flags,
    data_source: "MOCK_CONTRACT_V2",
    station_cells: stationCells.map((c) => ({
      cell_name: c.cell_name || c.station_code,
      is_anomaly: Boolean(c.is_anomaly),
      a1_rule_group: c.a1_rule_group || "NORMAL",
      a4_flags: Array.isArray(c.a4_flags) ? c.a4_flags : [],
    })),
  };
}

function App() {
  // 1. Khai báo các State quản lý danh sách Trạm / Cell, Cụm suy giảm Tầng 3, Ưu tiên P1/P2/P3 và Chẩn đoán
  const [allStations, setAllStations] = useState(mockStations);
  const [clusters, setClusters] = useState(mockDegradedClusters);
  const [a4Stats, setA4Stats] = useState(() => buildLocalA4Breakdown(mockStations, "ALL"));
  const [priorityList, setPriorityList] = useState(() =>
    buildMockPriorityRanking(mockStations, "ALL")
  );
  const [diagnosisData, setDiagnosisData] = useState(null);
  const [diagnosisLoading, setDiagnosisLoading] = useState(false);
  const [ttbData, setTtbData] = useState(null);
  const [ttbLoading, setTtbLoading] = useState(false);
  // State Gộp Tuần 8-9 (#5a Chuông NOC, #9 SON, #2b XAI, #3 What-If Lễ Tết)
  const [autoScanAlerts, setAutoScanAlerts] = useState([]);
  const [activeSonPlan, setActiveSonPlan] = useState(null);
  const [xaiData, setXaiData] = useState(null);
  const [surgeMultiplier, setSurgeMultiplier] = useState(1);
  const [whatIfResult, setWhatIfResult] = useState(null);
  const [dataSource, setDataSource] = useState("MOCK");
  const [preferMode, setPreferMode] = useState("AUTO"); // "AUTO" | "MOCK"
  const [loading, setLoading] = useState(true);
  const [showHelpGuide, setShowHelpGuide] = useState(() => {
    try {
      return window.localStorage.getItem("netguard_help_seen") !== "1";
    } catch {
      return true;
    }
  });

  const handleCloseHelpGuide = useCallback(() => {
    setShowHelpGuide(false);
    try {
      window.localStorage.setItem("netguard_help_seen", "1");
    } catch {
      // ignore storage errors
    }
  }, []);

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
        apiService.getVnptCellsGeoJSON().catch(() => null),
        apiService.getSpatialMapData().catch(() => null),
        apiService.getDegradedClustersGeoJSON().catch(() => null),
      ]);

      const cellItems = cellsGeoJSON ? apiService.extractStationCoordinates(cellsGeoJSON) : [];
      const stationItems = Array.isArray(spatialData?.stations) ? spatialData.stations : [];
      const clusterItems = clustersGeoJSON
        ? apiService.extractClusterZonesForMap(clustersGeoJSON)
        : [];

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

    return () => clearTimeout(timer);
  }, [loadStations]);

  // 4. Tải thống kê 7 cờ nguyên nhân gốc Tầng 2 (A4) theo tỉnh đang chọn từ API của Võ Anh Thao
  useEffect(() => {
    let isCancelled = false;

    const timer = setTimeout(async () => {
      if (preferMode === "MOCK" || dataSource === "MOCK") {
        if (!isCancelled) {
          setA4Stats(buildLocalA4Breakdown(allStations, selectedProvince));
        }
        return;
      }

      try {
        const params =
          selectedProvince !== "ALL" ? { province_code: selectedProvince } : {};
        const response = await apiService.getA4BreakdownStats(params);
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
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [allStations, dataSource, preferMode, selectedProvince]);

  // 5. Tải Bảng xếp hạng ưu tiên P1 / P2 / P3 (#4): Tự chuyển sang getPriorityRanking() khi Lân bàn giao
  useEffect(() => {
    let isCancelled = false;

    const timer = setTimeout(async () => {
      const hasPriorityApi = typeof apiService.getPriorityRanking === "function";

      if (preferMode === "MOCK" || dataSource === "MOCK" || !hasPriorityApi) {
        if (!isCancelled) {
          setPriorityList(buildMockPriorityRanking(allStations, selectedProvince));
        }
        return;
      }

      try {
        const params =
          selectedProvince !== "ALL" ? { province: selectedProvince } : {};
        const response = await apiService.getPriorityRanking(params);
        const rows = Array.isArray(response?.data)
          ? response.data
          : Array.isArray(response)
            ? response
            : [];
        if (!isCancelled && rows.length > 0) {
          setPriorityList(rows);
        } else if (!isCancelled) {
          setPriorityList(buildMockPriorityRanking(allStations, selectedProvince));
        }
      } catch {
        if (!isCancelled) {
          setPriorityList(buildMockPriorityRanking(allStations, selectedProvince));
        }
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [allStations, dataSource, preferMode, selectedProvince]);

  // 6. Tải kết quả Chẩn đoán lỗi Cell (#8) khi người dùng chọn 1 Cell: Tự chuyển sang getDiagnosis() khi Lân bàn giao
  useEffect(() => {
    let isCancelled = false;

    const timer = setTimeout(async () => {
      if (!selectedStation) {
        if (!isCancelled) {
          setDiagnosisData(null);
          setDiagnosisLoading(false);
        }
        return;
      }

      const cellName = selectedStation.cell_name || selectedStation.station_code;
      const hasDiagnosisApi = typeof apiService.getDiagnosis === "function";

      if (preferMode === "MOCK" || dataSource === "MOCK" || !hasDiagnosisApi || !cellName) {
        if (!isCancelled) {
          setDiagnosisData(buildMockDiagnosis(selectedStation, allStations));
          setDiagnosisLoading(false);
        }
        return;
      }

      try {
        if (!isCancelled) setDiagnosisLoading(true);
        const response = await apiService.getDiagnosis(cellName);
        const payload = response?.data || response;
        if (!isCancelled && payload && payload.diagnosis) {
          setDiagnosisData(payload);
        } else if (!isCancelled) {
          setDiagnosisData(buildMockDiagnosis(selectedStation, allStations));
        }
      } catch {
        if (!isCancelled) {
          setDiagnosisData(buildMockDiagnosis(selectedStation, allStations));
        }
      } finally {
        if (!isCancelled) setDiagnosisLoading(false);
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [selectedStation, allStations, dataSource, preferMode]);
    // 6a. Tải dự báo Time-to-Breach và chuỗi KPI 12 giờ (#7) mỗi khi người dùng chọn 1 Cell
  useEffect(() => {
    let isCancelled = false;

    const timer = setTimeout(async () => {
      if (!selectedStation) {
        if (!isCancelled) {
          setTtbData(null);
          setTtbLoading(false);
        }
        return;
      }

      const cellName = selectedStation.cell_name || selectedStation.station_code;
      const hasTtbApi = typeof apiService.getTimeToBreach === "function";

      if (!hasTtbApi || !cellName) {
        if (!isCancelled) {
          setTtbData(null);
          setTtbLoading(false);
        }
        return;
      }

      try {
        if (!isCancelled) setTtbLoading(true);
        const response = await apiService.getTimeToBreach(cellName);
        if (!isCancelled) {
          setTtbData(response);
        }
      } catch {
        if (!isCancelled) {
          setTtbData(null);
        }
      } finally {
        if (!isCancelled) setTtbLoading(false);
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [selectedStation]);

  // 6b. Tải danh sách cảnh báo khẩn P1/CRITICAL cho Chuông NOC (#5a - Tuần 8-9)
  useEffect(() => {
    let isCancelled = false;
    const hasAlertApi = typeof apiService.getAutoScanAlerts === "function";
    if (!hasAlertApi) return undefined;

    const timer = setTimeout(async () => {
      try {
        const res = await apiService.getAutoScanAlerts();
        const rows = Array.isArray(res?.alerts) ? res.alerts : [];
        if (!isCancelled) {
          setAutoScanAlerts(rows);
        }
      } catch {
        if (!isCancelled) {
          setAutoScanAlerts([]);
        }
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [allStations, dataSource, preferMode]);

  // 6c. Tải dữ liệu giải thích XAI (#2b - Tuần 8-9) khi chọn 1 Cell
  useEffect(() => {
    let isCancelled = false;
    const cellName = selectedStation?.cell_name || selectedStation?.station_code;
    const hasXaiApi = typeof apiService.getXaiExplain === "function";

    const timer = setTimeout(async () => {
      if (!selectedStation || !cellName || !hasXaiApi) {
        if (!isCancelled) setXaiData(null);
        return;
      }

      try {
        const res = await apiService.getXaiExplain(cellName);
        if (!isCancelled) {
          setXaiData(res?.data || res || null);
        }
      } catch {
        if (!isCancelled) setXaiData(null);
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [selectedStation]);

  // Handler kích hoạt tia san tải SON, căn giữa bản đồ giữa Cell nguồn và Cell đích
  const handleShowSonOnMap = useCallback((plan) => {
    setActiveSonPlan(plan || null);
    const p0 = plan?.positions?.[0];
    const p1 = plan?.positions?.[1];
    if (Array.isArray(p0) && p0.length === 2 && Array.isArray(p1) && p1.length === 2) {
      const midLat = (Number(p0[0]) + Number(p1[0])) / 2;
      const midLng = (Number(p0[1]) + Number(p1[1])) / 2;
      setMapFocus({ center: [midLat, midLng], zoom: 15, ts: Date.now() });
    } else if (Array.isArray(p0) && p0.length === 2) {
      setMapFocus({ center: p0, zoom: 15, ts: Date.now() });
    }
  }, []);

  const handleSelectAlertCell = useCallback(
    (cellName) => {
      const target = allStations.find(
        (item) =>
          String(item.cell_name || item.station_code || "").toUpperCase() ===
          String(cellName || "").toUpperCase()
      );
      if (target) {
        setSelectedStation(target);
        if (Number.isFinite(Number(target.latitude)) && Number.isFinite(Number(target.longitude))) {
          setMapFocus({
            center: [Number(target.latitude), Number(target.longitude)],
            zoom: 14,
          });
        }
      }
    },
    [allStations]
  );

  const handleChangeSurgeMultiplier = useCallback(
    async (multiplier) => {
      const nextMult = Number(multiplier) || 1;
      setSurgeMultiplier(nextMult);
      if (nextMult <= 1) {
        setWhatIfResult(null);
        return;
      }
      if (typeof apiService.runWhatIfSimulation !== "function") return;
      try {
        const res = await apiService.runWhatIfSimulation({
          multiplier: nextMult,
          province: selectedProvince,
        });
        setWhatIfResult(res?.data || res || null);
      } catch {
        setWhatIfResult(null);
      }
    },
    [selectedProvince]
  );

  // 7. Lọc danh sách Trạm / Cell theo 4 điều kiện: Mức rủi ro + Tỉnh + Nhóm lỗi VNPT + Từ khóa tìm kiếm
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

  // 8. Lọc danh sách Cụm khu vực suy giảm Tầng 3 đồng bộ theo Tỉnh đang chọn
  const filteredClusters = useMemo(() => {
    if (selectedProvince === "ALL") {
      return clusters;
    }
    return clusters.filter(
      (cluster) =>
        String(cluster.province_code || "").toUpperCase() === selectedProvince
    );
  }, [clusters, selectedProvince]);

  // 8a. Đồng bộ Hàng đợi Ưu tiên theo Bộ phận ca trực (Phòng Vận hành / Phòng Kỹ thuật) khi chọn chế độ Ca trực
  const scopedPriorityList = useMemo(() => {
    if (selectedRuleGroup === "A1_rule_vh") {
      return priorityList.filter(
        (item) =>
          item.a1_rule_group === "A1_rule_vh" ||
          String(item.department || "").toLowerCase().includes("vận hành")
      );
    }
    if (selectedRuleGroup === "A1_rule_kt") {
      return priorityList.filter(
        (item) =>
          item.a1_rule_group === "A1_rule_kt" ||
          String(item.department || "").toLowerCase().includes("kỹ thuật")
      );
    }
    return priorityList;
  }, [priorityList, selectedRuleGroup]);

  // 9. Tính toán số liệu trên thanh thống kê nhanh Header NOC (đồng bộ theo Góc nhìn Ca trực Tỉnh / Phòng ban)
  const kpiSummary = useMemo(() => {
    const scopedStations = allStations.filter((s) => {
      const provOk =
        selectedProvince === "ALL" ||
        String(s.province_code || "").toUpperCase() === selectedProvince;
      const groupOk =
        selectedRuleGroup === "ALL" ||
        String(s.a1_rule_group || "NORMAL") === selectedRuleGroup;
      return provOk && groupOk;
    });

    const totalCells = scopedStations.length;

    const uniqueNodes = new Set(
      scopedStations.map((s) => s.node_name || s.station_code)
    );
    const totalStations = uniqueNodes.size;

    const vhCount = scopedStations.filter(
      (s) => s.a1_rule_group === "A1_rule_vh"
    ).length;
    const ktCount = scopedStations.filter(
      (s) => s.a1_rule_group === "A1_rule_kt"
    ).length;

    const degradedCells = scopedStations.filter(
      (s) =>
        Boolean(s.is_anomaly) ||
        s.a1_rule_group === "A1_rule_vh" ||
        s.a1_rule_group === "A1_rule_kt" ||
        String(s.risk_level || "").toUpperCase() !== "LOW"
    ).length;

    const warningAreaSet = new Set(
      scopedStations
        .filter(
          (s) =>
            Boolean(s.is_anomaly) ||
            s.a1_rule_group === "A1_rule_vh" ||
            s.a1_rule_group === "A1_rule_kt" ||
            String(s.risk_level || "").toUpperCase() !== "LOW"
        )
        .map((s) => s.node_name || s.province_code || s.station_code)
    );
    const warningAreas =
      selectedRuleGroup === "ALL" && filteredClusters.length > 0
        ? filteredClusters.length
        : warningAreaSet.size;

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
  }, [allStations, filteredClusters, selectedProvince, selectedRuleGroup]);

  // Giá trị hiển thị trên Bộ chuyển nhanh Góc nhìn Ca trực NOC
  const activeShiftView = useMemo(() => {
    if (selectedProvince !== "ALL" && selectedRuleGroup === "ALL") {
      return `PROV_${selectedProvince}`;
    }
    if (selectedProvince === "ALL" && selectedRuleGroup === "A1_rule_vh") {
      return "DEPT_VH";
    }
    if (selectedProvince === "ALL" && selectedRuleGroup === "A1_rule_kt") {
      return "DEPT_KT";
    }
    if (selectedProvince === "ALL" && selectedRuleGroup === "ALL") {
      return "ADMIN_ALL";
    }
    return "CUSTOM";
  }, [selectedProvince, selectedRuleGroup]);

  const handleShiftViewChange = (viewCode) => {
    setSelectedRisk("ALL");
    if (viewCode === "ADMIN_ALL") {
      setSelectedRuleGroup("ALL");
      handleProvinceJump("ALL");
      return;
    }
    if (viewCode === "DEPT_VH") {
      setSelectedRuleGroup("A1_rule_vh");
      handleProvinceJump("ALL");
      return;
    }
    if (viewCode === "DEPT_KT") {
      setSelectedRuleGroup("A1_rule_kt");
      handleProvinceJump("ALL");
      return;
    }
    if (viewCode.startsWith("PROV_")) {
      const prov = viewCode.replace("PROV_", "");
      setSelectedRuleGroup("ALL");
      handleProvinceJump(prov);
    }
  };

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

  // Hàm xử lý khi bấm chọn 1 Cell trong Tab Ưu tiên (P1/P2/P3): bản đồ bay flyTo tới Cell và mở Panel chẩn đoán
  const handleSelectPriorityCell = (priorityItem) => {
    if (!priorityItem) return;
    const matched =
      allStations.find(
        (s) =>
          (s.cell_name && s.cell_name === priorityItem.cell_name) ||
          (s.station_code && s.station_code === priorityItem.cell_name)
      ) || priorityItem;

    setSelectedStation(matched);
    setSelectedCluster(null);

    const lat = Number(matched.latitude ?? priorityItem.latitude);
    const lng = Number(matched.longitude ?? priorityItem.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      setMapFocus({ center: [lat, lng], zoom: 15, ts: Date.now() });
    }
  };

  // Hàm đóng Panel chẩn đoán Cell
  const handleClearSelectedStation = () => {
    setSelectedStation(null);
  };

  return (
    <div className="app app-layout">
      {/* Cột trái: Thanh Sidebar NOC v2 (Ưu tiên P1/P2/P3, Panel Chẩn đoán, Cell & AI, Cụm Tầng 3, Lỗi A4) */}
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
        onClearSelectedStation={handleClearSelectedStation}
        clusters={filteredClusters}
        selectedCluster={selectedCluster}
        onSelectCluster={handleSelectCluster}
        a4Stats={a4Stats}
        priorityList={scopedPriorityList}
        onSelectPriorityCell={handleSelectPriorityCell}
        diagnosisData={diagnosisData}
        diagnosisLoading={diagnosisLoading}
        ttbData={ttbData}
        ttbLoading={ttbLoading}
        autoScanAlerts={autoScanAlerts}
        onSelectAlertCell={handleSelectAlertCell}
        activeSonPlan={activeSonPlan}
        onShowSonOnMap={handleShowSonOnMap}
        xaiData={xaiData}
        surgeMultiplier={surgeMultiplier}
        whatIfResult={whatIfResult}
        onChangeSurgeMultiplier={handleChangeSurgeMultiplier}
        onSurgeMultiplierChange={handleChangeSurgeMultiplier}
        loading={loading}
        dataSource={dataSource}
      />

      {/* Cột phải: NOC Header + Thanh thống kê nhanh + Bản đồ Web GIS */}
      <div className="app-content">
        <header className="app-header">
          <MatrixRain />
          <div className="header-top-row">
            <div className="header-brand-group">
              <div className="brand-logos-pill" title="Học kỳ Doanh nghiệp UTH x VNPT NET">
                <img
                  src="/logos/Logo_UTH.png"
                  alt="Logo UTH"
                  className="brand-logo-img brand-logo-uth"
                />
                <span className="brand-divider">×</span>
                <img
                  src="/logos/logo-vnpt-2.png"
                  alt="Logo VNPT"
                  className="brand-logo-img brand-logo-vnpt"
                />
              </div>
              <div>
                <h1>VNPT NetGuard AIOps — Trung tâm Giám sát Web GIS</h1>
                <p>
                  Hệ thống dự báo sớm nguy cơ suy giảm chất lượng mạng viễn thông 4G LTE (Mô hình 1 Trạm - 3 Cell)
                </p>
              </div>
            </div>

            <div className="header-right-controls">
              <div
                className="noc-shift-switcher"
                title="Chuyển nhanh góc nhìn phân quyền ca trực NOC (Admin 4 tỉnh / Phòng ban / Tỉnh)"
              >
                <span className="noc-shift-label">Ca trực:</span>
                <select
                  className="noc-shift-select"
                  aria-label="Chọn góc nhìn ca trực NOC"
                  value={activeShiftView}
                  onChange={(e) => handleShiftViewChange(e.target.value)}
                >
                  <option value="ADMIN_ALL">Admin Toàn mạng (4 Tỉnh)</option>
                  <option value="DEPT_VH">Phòng Vận hành (A1_vh)</option>
                  <option value="DEPT_KT">Phòng Kỹ thuật (A1_kt)</option>
                  <option value="PROV_CTO">NOC Cần Thơ (CTO)</option>
                  <option value="PROV_BTE">NOC Bến Tre (BTE)</option>
                  <option value="PROV_AGG">NOC An Giang (AGG)</option>
                  <option value="PROV_HCM">NOC TP.HCM (HCM)</option>
                  {activeShiftView === "CUSTOM" && (
                    <option value="CUSTOM">Bộ lọc tùy chỉnh</option>
                  )}
                </select>
              </div>

              <div className="header-mode-switch">
                <button
                  type="button"
                  className={`mode-btn ${preferMode === "AUTO" ? (dataSource === "API" ? "active is-live" : "active is-fallback") : ""}`}
                  onClick={() => setPreferMode("AUTO")}
                >
                  {dataSource === "API" ? "● API Live" : "Tự động (Dự phòng)"}
                </button>
                <button
                  type="button"
                  className={`mode-btn ${preferMode === "MOCK" ? "active" : ""}`}
                  onClick={() => setPreferMode("MOCK")}
                >
                  Mẫu VNPT
                </button>
                <button
                  type="button"
                  className="mode-btn"
                  onClick={() => setShowHelpGuide(true)}
                >
                  Hướng dẫn sử dụng
                </button>
              </div>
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
            <LiveClockBadge />
          </div>
        </header>

        <main className="app-main">
          {/* Tuần 7 - Đồng bộ bộ lọc cho lớp Domino.
    Phụ trách bổ sung: Võ Ngọc Quý (Web GIS Engineer & QA).
    Giữ nguyên các chức năng hiện tại của bản đồ. */}

          <MapContainer
            stations={filteredStations}
            selectedProvince={selectedProvince}
            selectedRisk={selectedRisk}
            selectedRuleGroup={selectedRuleGroup}
            searchTerm={searchTerm}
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
            activeSonPlan={activeSonPlan}
            surgeMultiplier={surgeMultiplier}
            whatIfResult={whatIfResult}
            onChangeSurgeMultiplier={handleChangeSurgeMultiplier}
          />
        </main>
      </div>
      <HelpGuideModal isOpen={showHelpGuide} onClose={handleCloseHelpGuide} />
    </div>
  );
}

export default App;