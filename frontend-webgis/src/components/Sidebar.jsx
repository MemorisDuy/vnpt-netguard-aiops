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

// Danh sách 3 nút lọc màu trực quan + Tất cả (Tầng 1 A1 VNPT NET)
const COLOR_FILTER_OPTIONS = [
  { code: "ALL", label: "Tất cả", dotClass: "led-all" },
  { code: "A1_rule_vh", label: "Vận hành", dotClass: "led-red" },
  { code: "A1_rule_kt", label: "Kỹ thuật", dotClass: "led-yellow" },
  { code: "NORMAL", label: "Ổn định", dotClass: "led-green" },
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
  // 3 Tab điều khiển gọn gàng chuẩn NOC: Cell & AI | Cụm Tầng 3 | Lỗi A4
  const [activeTab, setActiveTab] = useState("cells");
  const [aiPredictions, setAiPredictions] = useState({});

  // Đếm nhanh số lượng 3 màu (Đỏ VH / Vàng KT / Xanh Ổn định) theo tỉnh đang chọn
  const colorCounts = useMemo(() => {
    const base =
      selectedProvince === "ALL"
        ? allStations
        : allStations.filter(
            (s) => String(s.province_code || "").toUpperCase() === selectedProvince
          );
    let vh = 0;
    let kt = 0;
    let normal = 0;
    base.forEach((s) => {
      if (s.a1_rule_group === "A1_rule_vh") vh += 1;
      else if (s.a1_rule_group === "A1_rule_kt") kt += 1;
      else normal += 1;
    });
    return { ALL: base.length, A1_rule_vh: vh, A1_rule_kt: kt, NORMAL: normal };
  }, [allStations, selectedProvince]);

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

      {/* 4. Thanh 3 nút lọc màu LED trực quan (Đỏ Vận hành | Vàng Kỹ thuật | Xanh Ổn định) */}
      <div className="color-filter-bar">
        {COLOR_FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.code}
            type="button"
            className={`color-led-btn ${opt.dotClass} ${selectedRuleGroup === opt.code ? "active" : ""}`}
            onClick={() => {
              if (onRiskChange) onRiskChange("ALL");
              if (onRuleGroupChange) onRuleGroupChange(opt.code);
            }}
          >
            <span className={`led-dot ${opt.dotClass}`} />
            <span className="led-label">{opt.label}</span>
            <span className="led-count">{colorCounts[opt.code] ?? 0}</span>
          </button>
        ))}
      </div>

      {/* 5. Thanh chuyển 3 Tab gọn gàng (Cell & AI | Cụm Tầng 3 | Lỗi A4) */}
      <div className="sidebar-tabs">
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "cells" ? "active" : ""}`}
          onClick={() => setActiveTab("cells")}
        >
          Cell &amp; AI <span className="tab-badge">{stations.length}</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "clusters" ? "active" : ""}`}
          onClick={() => setActiveTab("clusters")}
        >
          Cụm Tầng 3 <span className="tab-badge">{clusters.length}</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "a4" ? "active" : ""}`}
          onClick={() => setActiveTab("a4")}
        >
          Lỗi A4 <span className="tab-badge">{a4List.length}</span>
        </button>
      </div>

      {/* Vùng cuộn hiển thị đúng 1 Tab đang chọn — không bị rối */}
      <div className="sidebar-scroll-body">
        {/* TAB 2: Khu vực suy giảm tập trung (Tầng 3 - PostGIS Clustering) */}
        {activeTab === "clusters" && (
          <section className="sidebar-section">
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
          </section>
        )}

        {/* TAB 3: Thống kê nhanh nguyên nhân gốc Tầng 2 (7 cờ A4 của Võ Anh Thao) */}
        {activeTab === "a4" && (
          <section className="sidebar-section">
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
          </section>
        )}

        {/* TAB 1: Danh sách thẻ Trạm và 3 Cell con (CELL_NAME) kèm nút Dự báo AI */}
        {activeTab === "cells" && (
          <div className="station-list">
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
              const rawRiskPercent =
                aiPred?.risk_percent ??
                (aiPred?.risk_probability !== undefined
                  ? Math.round(Number(aiPred.risk_probability) * 100)
                  : null);
              const aiRiskPercent =
                rawRiskPercent !== null
                  ? String(rawRiskPercent).replace(/%/g, "").trim()
                  : null;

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
        )}
      </div>
    </aside>
  );
};

export default Sidebar;