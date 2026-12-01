// ==============================================================================
// COMPONENT: THANH ĐIỀU KHIỂN SIDEBAR NOC - CỤM TẦNG 3, THỐNG KÊ A4 & DỰ BÁO AI
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard) & Võ Ngọc Quý (Web GIS Engineer)
// ==============================================================================

import { useMemo, useState } from "react";
import { predictVnptCellRisk } from "../services/api";
import "./Sidebar.css";

// Danh sách các nút lọc theo Tỉnh (CTO - Cần Thơ, BTE - Bến Tre, AGG - An Giang, HCM - TP.HCM)
const PROVINCE_OPTIONS = [
  { code: "ALL", label: "Tất cả tỉnh" },
  { code: "CTO", label: "Cần Thơ (CTO)" },
  { code: "BTE", label: "Bến Tre (BTE)" },
  { code: "AGG", label: "An Giang (AGG)" },
  { code: "HCM", label: "TP.HCM (HCM)" },
];

// Danh sách các nút lọc theo Nhóm lỗi quy chuẩn VNPT NET Tầng 1 (A1)
const RULE_GROUP_OPTIONS = [
  { code: "ALL", label: "Tất cả nhóm lỗi" },
  { code: "A1_rule_vh", label: "Vận hành (A1_vh)" },
  { code: "A1_rule_kt", label: "Kỹ thuật (A1_kt)" },
  { code: "NORMAL", label: "Ổn định" },
];

// Hàm dự báo dự phòng cục bộ theo ngưỡng KPI VNPT NET khi Backend cổng 5000 chưa bật
function buildOfflinePrediction(station) {
  const cssr = Number(station.cssr ?? 99);
  const drop = Number(station.service_drop_all ?? station.packet_loss_rate ?? 0);
  const thput = Number(station.user_dl_avg_thput ?? station.throughput_mbps ?? 40);

  const isVh = cssr < 95 || drop > 3 || station.a1_rule_group === "A1_rule_vh";
  const isKt = !isVh && (thput < 20 || station.a1_rule_group === "A1_rule_kt");

  const riskLevel = isVh ? "HIGH" : isKt ? "MEDIUM" : "LOW";
  const riskLabel = isVh ? "Nguy cơ cao" : isKt ? "Cảnh báo" : "An toàn";
  const riskPercent = isVh ? 88 : isKt ? 64 : 18;
  const department = isVh
    ? "Phòng Vận hành (A1_rule_vh)"
    : isKt
    ? "Phòng Kỹ thuật (A1_rule_kt)"
    : "Vận hành ổn định (NORMAL)";
  const recommendation = isVh
    ? "Ưu tiên kiểm tra suy giảm CSSR và tỷ lệ rớt E-RAB tại trạm."
    : isKt
    ? "Kiểm tra suy giảm thông lượng tải xuống và cân bằng tải Cell lân cận."
    : "Cell hoạt động trong ngưỡng an toàn, tiếp tục giám sát định kỳ.";

  return {
    data_source: "Dự phòng cục bộ (Offline)",
    prediction: {
      risk_level: riskLevel,
      risk_level_vn: riskLabel,
      risk_percent: riskPercent,
      department,
      recommendation,
    },
  };
}

const Sidebar = ({
  stations = [],
  allStations = [],
  totalCount = 0,
  totalStationNodes = 0,
  selectedRisk = "ALL",
  onRiskChange,
  selectedProvince = "ALL",
  onProvinceChange,
  selectedRuleGroup = "ALL",
  onRuleGroupChange,
  searchTerm = "",
  onSearchChange,
  selectedStation = null,
  onSelectStation,
  clusters = [],
  selectedCluster = null,
  onSelectCluster,
  a4Stats = null,
  loading = false,
  dataSource = "MOCK",
}) => {
  // Trạng thái thu gọn / mở rộng 2 bảng mới và kết quả Dự báo AI theo từng Cell
  const [showClusters, setShowClusters] = useState(true);
  const [showA4Stats, setShowA4Stats] = useState(true);
  const [aiPredictions, setAiPredictions] = useState({});

  // Hàm chuyển mã mức độ rủi ro sang tiếng Việt hiển thị trên Badge
  const getRiskLabel = (riskLevel) => {
    const key = String(riskLevel || "LOW").toUpperCase();
    if (key === "HIGH") return "Nguy cơ cao";
    if (key === "MEDIUM") return "Cảnh báo";
    return "An toàn";
  };

  // Hàm chuyển mã nhóm lỗi Tầng 1 (A1) sang nhãn tiếng Việt
  const getRuleTag = (group) => {
    if (group === "A1_rule_vh") return "Lỗi Vận hành (A1_vh)";
    if (group === "A1_rule_kt") return "Lỗi Kỹ thuật (A1_kt)";
    if (group === "INSUFFICIENT_DATA") return "Thiếu dữ liệu";
    return "Ổn định";
  };

  // Gom nhóm các Cell con theo mã Trạm cha (node_name) để hiển thị cấu trúc 1 Trạm - 3 Cell con
  const cellsByNodeName = useMemo(() => {
    const sourceList = allStations.length > 0 ? allStations : stations;
    const map = {};
    sourceList.forEach((item) => {
      const nodeKey = item.node_name || item.station_code;
      if (!nodeKey) return;
      if (!map[nodeKey]) {
        map[nodeKey] = [];
      }
      map[nodeKey].push(item);
    });
    return map;
  }, [allStations, stations]);

  // Hàm gọi API Dự báo AI cho 1 Cell cụ thể khi người vận hành bấm nút "Dự báo AI"
  const handlePredictCell = async (event, station) => {
    event.stopPropagation();
    const cellKey = String(station.id ?? station.cell_name ?? station.station_code);

    setAiPredictions((prev) => ({
      ...prev,
      [cellKey]: {
        loading: true,
        result: prev[cellKey]?.result || null,
        error: null,
      },
    }));

    try {
      const response = await predictVnptCellRisk(station);
      setAiPredictions((prev) => ({
        ...prev,
        [cellKey]: {
          loading: false,
          result: response,
          error: null,
        },
      }));
    } catch {
      // Nếu Backend/AI Service đang tắt thì dùng bộ đánh giá dự phòng cục bộ
      const fallbackResult = buildOfflinePrediction(station);
      setAiPredictions((prev) => ({
        ...prev,
        [cellKey]: {
          loading: false,
          result: fallbackResult,
          error: null,
        },
      }));
    }
  };

  const a4List = Array.isArray(a4Stats?.data) ? a4Stats.data : [];

  return (
    <aside className="sidebar-container">
      {/* 1. Tiêu đề thương hiệu NOC và bộ đếm số lượng Trạm / Cell */}
      <div className="sidebar-header">
        <div className="sidebar-brand-row">
          <span className="sidebar-brand-badge">VNPT</span>
          <div>
            <h2 className="sidebar-title">VNPT NetGuard</h2>
            <p className="sidebar-subtitle">Giám sát 1 Trạm - 3 Cell &amp; Cụm Tầng 3</p>
          </div>
        </div>
        <div className="sidebar-counter-row">
          <span>
            Hiển thị <strong>{stations.length}</strong> / {totalCount} Cell (
            {totalStationNodes || Object.keys(cellsByNodeName).length} Trạm)
          </span>
          <span className={`mini-source ${dataSource === "API" ? "live" : "mock"}`}>
            {dataSource === "API" ? "API Live" : "Mẫu VNPT"}
          </span>
        </div>
      </div>

      {/* 2. Ô tìm kiếm theo mã Cell (CELL_NAME), tên Trạm (NODE_NAME) hoặc mã Tỉnh */}
      <div className="sidebar-search-wrap">
        <input
          type="text"
          className="sidebar-search-input"
          placeholder="Tìm CELL_NAME, Trạm (VD: CRA032M, CTO, BTE)..."
          value={searchTerm}
          onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
        />
      </div>

      {/* 3. Bộ lọc nhanh theo Tỉnh (CTO, BTE, AGG, HCM) */}
      <div className="sidebar-province-bar">
        {PROVINCE_OPTIONS.map((prov) => (
          <button
            key={prov.code}
            type="button"
            className={`prov-btn ${selectedProvince === prov.code ? "active" : ""}`}
            onClick={() => onProvinceChange && onProvinceChange(prov.code)}
          >
            {prov.label}
          </button>
        ))}
      </div>

      {/* 4. Bộ lọc theo Nhóm lỗi VNPT (A1_rule_vh - Vận hành, A1_rule_kt - Kỹ thuật) */}
      <div className="sidebar-province-bar">
        {RULE_GROUP_OPTIONS.map((rule) => (
          <button
            key={rule.code}
            type="button"
            className={`prov-btn ${selectedRuleGroup === rule.code ? "active" : ""}`}
            onClick={() => onRuleGroupChange && onRuleGroupChange(rule.code)}
          >
            {rule.label}
          </button>
        ))}
      </div>

      {/* 5. Thanh lọc theo mức độ rủi ro (ALL / HIGH / MEDIUM / LOW) */}
      <div className="sidebar-filter">
        <button
          type="button"
          className={`filter-btn ${selectedRisk === "ALL" ? "active" : ""}`}
          onClick={() => onRiskChange && onRiskChange("ALL")}
        >
          Tất cả
        </button>
        <button
          type="button"
          className={`filter-btn filter-high ${selectedRisk === "HIGH" ? "active" : ""}`}
          onClick={() => onRiskChange && onRiskChange("HIGH")}
        >
          Cao
        </button>
        <button
          type="button"
          className={`filter-btn filter-medium ${selectedRisk === "MEDIUM" ? "active" : ""}`}
          onClick={() => onRiskChange && onRiskChange("MEDIUM")}
        >
          Cảnh báo
        </button>
        <button
          type="button"
          className={`filter-btn filter-low ${selectedRisk === "LOW" ? "active" : ""}`}
          onClick={() => onRiskChange && onRiskChange("LOW")}
        >
          An toàn
        </button>
      </div>

      {/* Vùng cuộn chung chứa: Cụm suy giảm Tầng 3 + Thống kê A4 Tầng 2 + Danh sách Cell */}
      <div className="sidebar-scroll-body">
        {/* 6. Mục Khu vực suy giảm tập trung (Tầng 3 - PostGIS Clustering) */}
        <section className="sidebar-section">
          <div className="sidebar-section-header">
            <h3 className="sidebar-section-title">
              Khu vực suy giảm tập trung (Tầng 3)
              <span className="section-count-badge">{clusters.length}</span>
            </h3>
            <button
              type="button"
              className="section-toggle-btn"
              onClick={() => setShowClusters((prev) => !prev)}
            >
              {showClusters ? "Thu gọn" : "Mở rộng"}
            </button>
          </div>

          {showClusters && (
            <div className="cluster-list">
              {clusters.length === 0 ? (
                <p className="section-empty-text">
                  Không có cụm suy giảm tại khu vực đang chọn.
                </p>
              ) : (
                clusters.map((cluster, idx) => {
                  const clusterKey = cluster.cluster_code ?? cluster.id ?? idx;
                  const isClusterSelected =
                    selectedCluster &&
                    (selectedCluster.cluster_code === cluster.cluster_code ||
                      selectedCluster.id === cluster.id);
                  const riskKey = String(cluster.risk_level || "HIGH").toLowerCase();

                  return (
                    <div
                      key={clusterKey}
                      className={`cluster-card ${isClusterSelected ? "selected" : ""}`}
                      onClick={() => onSelectCluster && onSelectCluster(cluster)}
                    >
                      <div className="cluster-card-top">
                        <span className="cluster-code">
                          {cluster.cluster_code || `CLUSTER_${idx + 1}`}
                        </span>
                        <span className={`risk-badge risk-${riskKey}`}>
                          {getRiskLabel(cluster.risk_level)}
                        </span>
                      </div>

                      <div className="cluster-name">
                        {cluster.cluster_name || cluster.name || "Khu vực cảnh báo"}
                      </div>

                      <div className="cluster-meta-row">
                        <span className="meta-pill">{cluster.province_code || "VN"}</span>
                        <span className="meta-pill">
                          {cluster.degraded_cell_count ?? cluster.cell_count ?? 0} Cell lỗi (VH:{" "}
                          {cluster.vh_cell_count ?? 0} | KT: {cluster.kt_cell_count ?? 0})
                        </span>
                        <span className="meta-pill">
                          R: {cluster.radius_meters || 1500}m
                        </span>
                      </div>

                      {cluster.neighbor_handover_issue && (
                        <div className="cluster-handover-alert">
                          Cảnh báo lỗi chuyển giao Handover Cell lân cận
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* 7. Mục Thống kê nhanh nguyên nhân gốc Tầng 2 (7 cờ A4 của Võ Anh Thao) */}
        <section className="sidebar-section">
          <div className="sidebar-section-header">
            <h3 className="sidebar-section-title">
              Thống kê nguyên nhân gốc A4 (Tầng 2)
            </h3>
            <button
              type="button"
              className="section-toggle-btn"
              onClick={() => setShowA4Stats((prev) => !prev)}
            >
              {showA4Stats ? "Thu gọn" : "Mở rộng"}
            </button>
          </div>

          {showA4Stats && (
            <div className="a4-stats-box">
              <div className="a4-summary-strip">
                <div className="a4-summary-item">
                  <span>Cell có cờ A4</span>
                  <strong>{a4Stats?.a4_error_cells ?? 0}</strong>
                </div>
                <div className="a4-summary-item">
                  <span>Tổng lượt vi phạm</span>
                  <strong>{a4Stats?.total_violations ?? 0}</strong>
                </div>
              </div>

              <div className="a4-flag-list">
                {a4List.map((item) => {
                  const isFieldAction = String(item.noc_action || "")
                    .toLowerCase()
                    .includes("hiện trường");
                  return (
                    <div
                      key={item.flag}
                      className={`a4-flag-row ${item.cell_count > 0 ? "has-error" : ""}`}
                    >
                      <div className="a4-flag-main">
                        <span className="a4-flag-label">{item.label}</span>
                        <span
                          className={`a4-action-tag ${
                            isFieldAction ? "action-field" : "action-remote"
                          }`}
                        >
                          {item.noc_action}
                        </span>
                      </div>
                      <span className="a4-flag-count">{item.cell_count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 8. Danh sách thẻ Trạm và 3 Cell con (CELL_NAME) kèm nút Dự báo AI */}
        <div className="station-list">
          <div className="sidebar-section-header station-list-header">
            <h3 className="sidebar-section-title">
              Danh sách Trạm &amp; 3 Cell 4G LTE
              <span className="section-count-badge">{stations.length}</span>
            </h3>
          </div>

          {loading && <p className="sidebar-status">Đang đồng bộ danh sách trạm và cell...</p>}

          {!loading && stations.length === 0 && (
            <p className="sidebar-status">Không tìm thấy trạm/cell khớp bộ lọc hiện tại.</p>
          )}

          {!loading &&
            stations.map((station) => {
              const cellKey = String(station.id ?? station.cell_name ?? station.station_code);
              const riskKey = String(station.risk_level || "LOW").toLowerCase();
              const isSelected =
                selectedStation &&
                (selectedStation.id === station.id ||
                  selectedStation.station_code === station.station_code ||
                  (selectedStation.cell_name &&
                    selectedStation.cell_name === station.cell_name));

              const nodeKey = station.node_name || station.station_code;
              const siblingCells = cellsByNodeName[nodeKey] || [];
              const aiState = aiPredictions[cellKey];
              const aiPred = aiState?.result?.prediction;
              const aiRiskPercent =
                aiPred?.risk_percent ??
                (aiPred?.risk_probability !== undefined
                  ? Math.round(Number(aiPred.risk_probability) * 100)
                  : null);

              return (
                <div
                  key={cellKey}
                  className={`station-card ${isSelected ? "selected" : ""}`}
                  onClick={() => onSelectStation && onSelectStation(station)}
                >
                  {/* Dòng trên cùng: Mã CELL_NAME + Nhãn màu mức độ rủi ro */}
                  <div className="station-card-top">
                    <span className="station-code">
                      {station.cell_name || station.station_code}
                    </span>
                    <span className={`risk-badge risk-${riskKey}`}>
                      {getRiskLabel(station.risk_level)}
                    </span>
                  </div>

                  {/* Tên vị trí đặt Trạm và Cell */}
                  <h3 className="station-name">{station.station_name}</h3>

                  {/* Hiển thị mã Trạm cha eNodeB (node_name) và các nhãn Tỉnh, Nhóm lỗi VNPT */}
                  <div className="station-meta-row">
                    {station.node_name && (
                      <span className="meta-pill">Trạm: {station.node_name}</span>
                    )}
                    {station.province_code && (
                      <span className="meta-pill">{station.province_code}</span>
                    )}
                    {station.a1_rule_group && (
                      <span className={`meta-pill rule-${station.a1_rule_group}`}>
                        {getRuleTag(station.a1_rule_group)}
                      </span>
                    )}
                  </div>

                  {/* Hiển thị danh sách 3 Cell con (CELL_NAME) thuộc cùng Trạm eNodeB */}
                  {siblingCells.length > 1 && (
                    <div className="station-meta-row sibling-cells-row">
                      {siblingCells.map((cellItem) => {
                        const cellCode = cellItem.cell_name || cellItem.station_code;
                        const isCurrentCell =
                          cellCode === (station.cell_name || station.station_code);
                        return (
                          <span
                            key={cellCode}
                            className={`meta-pill sibling-pill ${
                              cellItem.a1_rule_group
                                ? `rule-${cellItem.a1_rule_group}`
                                : ""
                            } ${isCurrentCell ? "current-cell" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onSelectStation) {
                                onSelectStation(cellItem);
                              }
                            }}
                          >
                            {cellCode}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Dòng chỉ số đo chất lượng mạng (CSSR/Trễ, Drop/Mất gói, Thông lượng) */}
                  <div className="station-metrics">
                    <div className="metric-item">
                      <span className="metric-label">CSSR / Trễ</span>
                      <span className="metric-value">
                        {station.cssr !== undefined
                          ? `${station.cssr}%`
                          : `${station.latency_ms} ms`}
                      </span>
                    </div>
                    <div className="metric-item">
                      <span className="metric-label">Drop / Mất gói</span>
                      <span className="metric-value">
                        {station.service_drop_all ?? station.packet_loss_rate}%
                      </span>
                    </div>
                    <div className="metric-item">
                      <span className="metric-label">Thông lượng</span>
                      <span className="metric-value">
                        {station.user_dl_avg_thput ?? station.throughput_mbps} Mbps
                      </span>
                    </div>
                  </div>

                  {/* Thanh thao tác Dự báo AI (gọi predictVnptCellRisk) */}
                  <div className="station-ai-actions">
                    <button
                      type="button"
                      className="ai-predict-btn"
                      disabled={Boolean(aiState?.loading)}
                      onClick={(e) => handlePredictCell(e, station)}
                    >
                      {aiState?.loading ? "Đang dự báo AI..." : "Dự báo AI"}
                    </button>
                  </div>

                  {/* Hộp hiển thị kết quả Dự báo AI ngay trên thẻ Cell */}
                  {aiPred && (
                    <div
                      className={`ai-result-box ai-risk-${String(
                        aiPred.risk_level || "LOW"
                      ).toLowerCase()}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="ai-result-header">
                        <strong>
                          AI: {aiPred.risk_level_vn || getRiskLabel(aiPred.risk_level)}
                        </strong>
                        {aiRiskPercent !== null && (
                          <span className="ai-prob-badge">{aiRiskPercent}% rủi ro</span>
                        )}
                      </div>
                      {aiPred.department && (
                        <div className="ai-result-line">
                          Phụ trách: <strong>{aiPred.department}</strong>
                        </div>
                      )}
                      {aiPred.recommendation && (
                        <div className="ai-result-line">{aiPred.recommendation}</div>
                      )}
                      {aiState?.result?.data_source && (
                        <div className="ai-result-source">
                          Nguồn: {aiState.result.data_source}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;