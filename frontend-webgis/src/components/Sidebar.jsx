// ==============================================================================
// COMPONENT: THANH ĐIỀU KHIỂN SIDEBAR NOC V2 - ƯU TIÊN P1/P2/P3 & CHẨN ĐOÁN CELL
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard) & Võ Ngọc Quý (Web GIS Engineer)
// ==============================================================================

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import * as apiService from "../services/api";
import NotificationBell from "./NotificationBell";
import TimeToBreachCard from "./TimeToBreachCard";
import XaiChartCard from "./XaiChartCard";
import { exportNocIncidentCsv, getSlaCommitmentText } from "../utils/exportNocCsv";
import "./Sidebar.css";

// Từ điển giải thích 7 cờ lỗi A4 bằng tiếng Việt phổ thông + hướng xử lý ngay trên giao diện
const A4_FLAG_PLAIN_EXPLAIN = {
  A4_rrcincrease: {
    nameVn: "Tăng đột biến kết nối (RRC)",
    what: "Nhiều máy điện thoại cùng lúc xin kết nối vào cột sóng (giờ cao điểm/đông người).",
    fix: "Theo dõi tải hoặc bật gợi ý San tải (SON) chuyển bớt sang trạm hàng xóm.",
  },
  A4_rrcfailure: {
    nameVn: "Lỗi bắt tay kết nối sóng (RRC Failure)",
    what: "Điện thoại bấm gọi hoặc vào mạng bị kẹt ngay bước đầu xin vào ăng-ten.",
    fix: "Kiểm tra lại hướng phát sóng ăng-ten hoặc tinh chỉnh tham số từ xa.",
  },
  A4_s1signallingfailure: {
    nameVn: "Lỗi đường truyền về lõi (S1 Signalling)",
    what: "Đường truyền kết nối từ cột phát sóng về trung tâm bị trục trặc (thường dính cả 3 hướng).",
    fix: "Kiểm tra cáp quang, thiết bị truyền dẫn hoặc nguồn điện tại trạm BTS.",
  },
  A4_erabfailure: {
    nameVn: "Lỗi cấp luồng dữ liệu 4G (E-RAB Failure)",
    what: "Cột sóng đã nhận điện thoại nhưng không mở được luồng truyền data.",
    fix: "Giải phóng kết nối treo và chỉnh lại cấu hình luồng dữ liệu từ xa.",
  },
  A4_hoprepfailure: {
    nameVn: "Lỗi chuẩn bị chuyển vùng (HO Prep)",
    what: "Khách đang di chuyển giữa 2 trạm nhưng trạm kế bên chưa sẵn sàng nhận sóng.",
    fix: "Kiểm tra trạm hàng xóm lân cận và tối ưu danh sách chuyển vùng.",
  },
  A4_hoexefailure: {
    nameVn: "Lỗi chuyển vùng giữa chừng (HO Exe)",
    what: "Đang chuyển sóng qua trạm kế bên khi đi đường thì bị rớt kết nối.",
    fix: "Điều chỉnh góc nghiêng ăng-ten hoặc ngưỡng chuyển vùng (Handover).",
  },
  A4_erabrelabnormal: {
    nameVn: "Rớt mạng bất thường (E-RAB Drop)",
    what: "Khách đang gọi hoặc lướt web bình thường nhưng bị rớt đột ngột giữa chừng.",
    fix: "Kiểm tra nhiễu sóng vô tuyến, công suất phát hoặc tình trạng nghẽn tải.",
  },
};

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

// Bộ lọc nhanh 3 hạng ưu tiên cứu hỏa P1 / P2 / P3
const PRIORITY_TIER_OPTIONS = [
  { code: "ALL", label: "Tất cả" },
  { code: "P1", label: "P1 Đỏ" },
  { code: "P2", label: "P2 Cam" },
  { code: "P3", label: "P3 Vàng" },
];
// 4 muc he so nhan luu luong cho Thanh Gia lap Le Tet (#3)
const SURGE_OPTIONS = [
  { value: 1, label: "1x" },
  { value: 1.5, label: "x1.5" },
  { value: 3, label: "x3" },
  { value: 5, label: "x5" },
];

// Tinh khoang cach xap xi (met) giua 2 toa do GPS de tim hang xom gan nhat cho SON
function estimateDistanceMeters(lat1, lng1, lat2, lng2) {
  const a1 = Number(lat1);
  const o1 = Number(lng1);
  const a2 = Number(lat2);
  const o2 = Number(lng2);
  if (![a1, o1, a2, o2].every(Number.isFinite)) return 1500;
  const dLat = (a2 - a1) * 111320;
  const dLng = (o2 - o1) * 111320 * Math.cos((a1 * Math.PI) / 180);
  return Math.max(50, Math.round(Math.hypot(dLat, dLng)));
}

// Ham de xuat San tai AI (SON) Before vs After khop 100% son_optimizer.py cua Luong Tam Nhu
function buildLocalSonRebalance(sourceCell, allStations = []) {
  if (!sourceCell) return null;

  const srcName = String(sourceCell.cell_name || sourceCell.station_code || "").trim();
  const srcCssr = Number(sourceCell.cssr ?? 95);
  const srcDrop = Number(sourceCell.service_drop_all ?? sourceCell.packet_loss_rate ?? 3);
  const srcTrafficGb = Math.max(0.1, Number(sourceCell.traffic_gb ?? 8));
  const srcLoad = Math.max(
    0,
    Number(
      sourceCell.traffic_percent_hour ??
        (sourceCell.a1_rule_group === "A1_rule_vh" ? 92 : sourceCell.a1_rule_group === "A1_rule_kt" ? 88 : 52)
    )
  );
  const srcProv = String(sourceCell.province_code || "").toUpperCase();

  // Loc cac Cell hang xom cung tinh co tai < 75% va CSSR >= 95%
  const validCandidates = (Array.isArray(allStations) ? allStations : [])
    .filter((cand) => {
      const candName = String(cand.cell_name || cand.station_code || "").trim();
      if (!candName || candName.toUpperCase() === srcName.toUpperCase()) return false;
      const candProv = String(cand.province_code || "").toUpperCase();
      if (srcProv && candProv && candProv !== srcProv) return false;
      const candCssr = Number(cand.cssr ?? 98);
      const candLoad = Number(
        cand.traffic_percent_hour ?? (cand.a1_rule_group === "NORMAL" ? 42 : 88)
      );
      return candLoad < 75 && candCssr >= 95;
    })
    .map((cand) => {
      const candLoad = Number(
        cand.traffic_percent_hour ?? (cand.a1_rule_group === "NORMAL" ? 42 : 60)
      );
      const candCssr = Number(cand.cssr ?? 98);
      const dist = estimateDistanceMeters(
        sourceCell.latitude,
        sourceCell.longitude,
        cand.latitude,
        cand.longitude
      );
      const score = (100 - candLoad) * 0.6 + candCssr * 0.25 - (dist / 3000) * 15;
      return { score, cand, candLoad, dist };
    })
    .sort((a, b) => b.score - a.score);

  if (validCandidates.length === 0) {
    const state = {
      source_load_pct: Number(srcLoad.toFixed(1)),
      target_load_pct: 0,
      source_cssr: Number(srcCssr.toFixed(2)),
      source_drop: Number(srcDrop.toFixed(2)),
    };
    return {
      source_cell: srcName,
      recommended_target_cell: null,
      target_station: null,
      offload_pct: 0,
      transfer_gb: 0,
      reason_vn: "Không tìm thấy Cell hàng xóm rảnh tải phù hợp (yêu cầu tải < 75% và CSSR >= 95%).",
      before: state,
      after: { ...state },
    };
  }

  const best = validCandidates[0];
  const tgtName = String(best.cand.cell_name || best.cand.station_code).trim();
  const tgtLoad = best.candLoad;
  const tgtTrafficGb = Math.max(0.5, Number(best.cand.traffic_gb ?? 5));

  const maxSafeGainGb = Math.max(0.5, tgtTrafficGb * Math.max(0.05, (75 - tgtLoad) / Math.max(1, tgtLoad)));
  const maxSafeOffload = (maxSafeGainGb / srcTrafficGb) * 100;
  const desiredOffload = Math.min(30, Math.max(10, (srcLoad - 65) * 0.6));
  const offloadPct = Number(Math.max(10, Math.min(30, desiredOffload, maxSafeOffload)).toFixed(1));
  const transferGb = Number(((srcTrafficGb * offloadPct) / 100).toFixed(2));

  const srcLoadAfter = Number(Math.max(10, srcLoad * (1 - offloadPct / 100)).toFixed(1));
  const tgtLoadAfter = Number(Math.min(75, tgtLoad * (1 + transferGb / tgtTrafficGb)).toFixed(1));
  const srcCssrAfter = Number(Math.min(99.9, srcCssr + (offloadPct / 100) * 12).toFixed(2));
  const srcDropAfter = Number(Math.max(0.2, srcDrop * (1 - offloadPct / 120)).toFixed(2));

  return {
    source_cell: srcName,
    source_station: sourceCell,
    recommended_target_cell: tgtName,
    target_station: best.cand,
    distance_m: best.dist,
    offload_pct: offloadPct,
    transfer_gb: transferGb,
    reason_vn: `Đề xuất chuyển ${offloadPct}% lưu lượng (${transferGb} GB) từ ${srcName} sang hàng xóm rảnh tải ${tgtName} (cách ${best.dist} m, tải ${tgtLoad.toFixed(1)}%).`,
    before: {
      source_load_pct: Number(srcLoad.toFixed(1)),
      target_load_pct: Number(tgtLoad.toFixed(1)),
      source_cssr: Number(srcCssr.toFixed(2)),
      source_drop: Number(srcDrop.toFixed(2)),
    },
    after: {
      source_load_pct: srcLoadAfter,
      target_load_pct: tgtLoadAfter,
      source_cssr: srcCssrAfter,
      source_drop: srcDropAfter,
    },
  };
}

// Ham gia lap dot bien luu luong Le Tet (1x / x1.5 / x3 / x5) khop what_if_simulator.py cua Luong Tam Nhu
function buildLocalWhatIfSurge(multiplier, allStations = [], selectedProvince = "ALL") {
  const mult = Math.max(1, Number(multiplier || 1));
  const scoped =
    selectedProvince === "ALL"
      ? allStations
      : allStations.filter(
          (item) => String(item.province_code || "").toUpperCase() === selectedProvince
        );

  let newlyDegraded = 0;
  let highRisk = 0;
  let mediumRisk = 0;

  const impactedCells = scoped
    .map((row) => {
      const cellName = String(row.cell_name || row.station_code || "").trim();
      const cssrBefore = Number(row.cssr ?? 98);
      const loadBefore = Number(
        row.traffic_percent_hour ??
          (row.a1_rule_group === "A1_rule_vh" ? 88 : row.a1_rule_group === "A1_rule_kt" ? 82 : 45)
      );
      const wasDegraded = cssrBefore < 95 || loadBefore >= 85;
      const loadAfter = Number(Math.min(250, loadBefore * mult).toFixed(1));
      const overloadRatio = Math.max(0, (loadAfter - 80) / 100);
      const cssrAfter = Number(Math.max(65, cssrBefore - overloadRatio * 9.5).toFixed(2));

      let riskAfter = "LOW";
      if (cssrAfter < 95 || loadAfter >= 100) {
        riskAfter = "HIGH";
        highRisk += 1;
      } else if (cssrAfter < 97.5 || loadAfter >= 80) {
        riskAfter = "MEDIUM";
        mediumRisk += 1;
      }

      const isDegradedAfter = cssrAfter < 95 || loadAfter >= 85;
      if (!wasDegraded && isDegradedAfter) newlyDegraded += 1;

      return {
        ...row,
        cell_name: cellName,
        cssr_before: Number(cssrBefore.toFixed(2)),
        cssr_after: cssrAfter,
        load_before_pct: Number(loadBefore.toFixed(1)),
        load_after_pct: loadAfter,
        risk_after: riskAfter,
      };
    })
    .sort((a, b) => b.load_after_pct - a.load_after_pct || a.cssr_after - b.cssr_after);

  return {
    multiplier: mult,
    summary: {
      total_cells: impactedCells.length,
      newly_degraded_count: newlyDegraded,
      high_risk_count: highRisk,
      medium_risk_count: mediumRisk,
    },
    impacted_cells: impactedCells,
  };
}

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

// Hàm định dạng mốc thời gian KPI dễ đọc cho kỹ sư NOC
function formatDateTime(value) {
  if (!value) return "Chưa có";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("vi-VN", { hour12: false });
}

// Bang chuyen ma tinh 3 ky tu sang ten Tinh/Thanh pho day du de nguoi dung de doc
const PROVINCE_FULL_NAME = {
  CTO: "TP. Cần Thơ (Mã kỹ thuật: CTO)",
  BTE: "Bến Tre — KV Vĩnh Long mới (Mã kỹ thuật: BTE)",
  AGG: "An Giang (Mã kỹ thuật: AGG)",
  HCM: "TP. Hồ Chí Minh (Mã kỹ thuật: HCM)",
};

function getProvinceFullName(code) {
  const key = String(code || "").toUpperCase();
  return PROVINCE_FULL_NAME[key] || (key ? `Tỉnh/Thành (${key})` : "Chưa xác định");
}

// Phac do 4 buoc xu ly chuan dong bo voi diagnosisController.js cua Vo Anh Thao
function getPlaybookSteps(diagnosisData) {
  if (Array.isArray(diagnosisData?.playbook_steps) && diagnosisData.playbook_steps.length > 0) {
    return diagnosisData.playbook_steps;
  }

  const code = String(diagnosisData?.diagnosis || "NONE").toUpperCase();
  const flags = Array.isArray(diagnosisData?.a4_flags) ? diagnosisData.a4_flags : [];

  if (code === "RRC") {
    return [
      "Kiểm tra cảnh báo RRC và KPI của Cell bị suy giảm.",
      "Kiểm tra tình trạng ăng-ten, cáp kết nối và thiết bị RRU tại hiện trường.",
      "Đo kiểm chất lượng tín hiệu và xác minh vùng phủ của Cell.",
      "Đối chiếu lại KPI sau khi xử lý và xác nhận kết quả.",
    ];
  }
  if (code === "S1") {
    return [
      "Kiểm tra cảnh báo S1 của các Cell thuộc cùng trạm eNodeB.",
      "Kiểm tra kết nối truyền dẫn giữa eNodeB và mạng lõi.",
      "Kiểm tra thiết bị truyền dẫn, cáp quang và nguồn điện tại trạm.",
      "Xác minh trạng thái báo hiệu S1 và theo dõi KPI sau xử lý.",
    ];
  }
  if (code === "E-RAB") {
    return [
      "Kiểm tra tỷ lệ rớt kết nối và bộ đếm E-RAB bất thường.",
      "Phân tích nhật ký kết nối và mức sử dụng tài nguyên mạng.",
      "Rà soát cấu hình E-RAB và đề xuất điều chỉnh nếu cần thiết.",
      "Theo dõi tỷ lệ rớt kết nối và đánh giá lại KPI.",
    ];
  }
  if (flags.includes("A4_hoprepfailure") || flags.includes("A4_hoexefailure")) {
    return [
      "Rà soát tỷ lệ lỗi chuyển vùng (A4_hoprepfailure / A4_hoexefailure) với các Cell lân cận.",
      "Kiểm tra mức tải lưu lượng và thông lượng tải xuống (User DL Throughput) của Cell.",
      "Tinh chỉnh ngưỡng chuyển giao Handover (CIO, Hysteresis) hoặc kích hoạt san tải SON từ xa.",
      "Theo dõi lại tỷ lệ chuyển vùng thành công và KPI trong chu kỳ đo kế tiếp.",
    ];
  }
  if (flags.includes("A4_s1signallingfailure") || flags.includes("A4_erabfailure")) {
    return [
      "Kiểm tra trạng thái cổng truyền dẫn S1 và luồng thiết lập E-RAB trên hướng Cell suy giảm.",
      "Đối chiếu log báo hiệu giữa trạm eNodeB với mạng lõi EPC và kiểm tra suy hao quang.",
      "Giải phóng các phiên kết nối treo và đồng bộ lại cấu hình kênh dữ liệu từ xa.",
      "Theo dõi lại chỉ số CSSR và lưu lượng sau khi khôi phục luồng báo hiệu.",
    ];
  }
  if (flags.includes("A4_rrcfailure")) {
    return [
      "Kiểm tra bộ đếm lỗi bắt tay vô tuyến (A4_rrcfailure) trên hướng quạt phủ sóng của Cell.",
      "Rà soát công suất phát RRU, góc ngẩng điện (Electrical Tilt) và nhiễu ngoại vi.",
      "Tinh chỉnh tham số truy nhập vô tuyến từ xa hoặc cử kỹ thuật đo kiểm vùng phủ nếu tái diễn.",
      "Xác nhận tỷ lệ kết nối CSSR phục hồi vượt ngưỡng chuẩn >= 95%.",
    ];
  }
  if (flags.includes("A4_rrcincrease") || diagnosisData?.a1_rule_group === "A1_rule_kt") {
    return [
      "Kiểm tra mức tăng đột biến lưu lượng và số yêu cầu kết nối RRC (A4_rrcincrease).",
      "Đối chiếu chỉ số CQI để xác nhận tình trạng nghẽn tải cao điểm (CONGESTION).",
      "Kích hoạt phương án san tải tự động (AI SON) chuyển 10–30% tải sang Cell hàng xóm rảnh.",
      "Giám sát lại thông lượng tải xuống và mức tải PRB sau khi cân bằng tải.",
    ];
  }
  return [
    "Kiểm tra lại chỉ số CSSR và Service Drop trong 12 giờ gần nhất.",
    "Đối chiếu trạng thái 2 Cell còn lại trên cùng trạm eNodeB.",
    "Theo dõi diễn biến tải lưu lượng và dự báo Time-to-Breach.",
    "Tiếp tục giám sát định kỳ hoặc tạo cảnh báo nếu KPI vượt ngưỡng.",
  ];
}

// Hàm ánh xạ mã chẩn đoán (RRC, S1, E-RAB, HO/NGHẼN TẢI) kèm mô tả thực tế tiếng Việt phổ thông
function getDiagnosisMeta(diagnosisData) {
  const code = String(diagnosisData?.diagnosis || "NONE").toUpperCase();
  const isAnomaly = Boolean(diagnosisData?.is_anomaly);
  const flags = Array.isArray(diagnosisData?.a4_flags) ? diagnosisData.a4_flags : [];

  if (code === "S1") {
    return {
      code: "S1",
      label: "Nghi đứt truyền dẫn hoặc lỗi nguồn cả trạm",
      badgeClass: "diag-s1",
    };
  }
  if (code === "RRC") {
    return {
      code: "RRC",
      label: "Lỗi sóng cục bộ tại 1 hướng ăng-ten",
      badgeClass: "diag-rrc",
    };
  }
  if (code === "E-RAB") {
    return {
      code: "E-RAB",
      label: "Quá tải kết nối người dùng, có thể chỉnh cấu hình từ xa",
      badgeClass: "diag-erab",
    };
  }
  if (isAnomaly) {
    if (flags.includes("A4_hoprepfailure") || flags.includes("A4_hoexefailure")) {
      return {
        code: "HO / NGHẼN TẢI",
        label: "Lỗi chuyển vùng Handover & suy giảm thông lượng tải xuống",
        badgeClass: "diag-erab",
        fallbackAction: "Tối ưu từ xa",
        fallbackEta: 30,
        fallbackReason:
          "Cell xuất hiện cờ lỗi chuyển vùng kéo dài (Handover Prep/Exe) kèm suy giảm mạnh thông lượng nhóm Kỹ thuật (A1_rule_kt). Đề xuất tinh chỉnh tham số chuyển giao và san tải từ xa.",
      };
    }
    if (flags.includes("A4_s1signallingfailure") || flags.includes("A4_erabfailure")) {
      return {
        code: "S1 / E-RAB",
        label: "Suy giảm báo hiệu S1 & thiết lập kênh dữ liệu E-RAB",
        badgeClass: "diag-s1",
        fallbackAction: "Kiểm tra truyền dẫn",
        fallbackEta: 45,
        fallbackReason:
          "Phát hiện đồng thời cờ lỗi báo hiệu đường truyền S1 và lỗi mở kênh E-RAB kéo dài 6 giờ trên hướng phủ sóng này. Cần kiểm tra cổng truyền dẫn và đồng bộ lại luồng dữ liệu.",
      };
    }
    if (flags.includes("A4_rrcfailure")) {
      return {
        code: "RRC",
        label: "Lỗi bắt tay vô tuyến RRC trên hướng phủ sóng ăng-ten",
        badgeClass: "diag-rrc",
        fallbackAction: "Kiểm tra hướng sóng",
        fallbackEta: 45,
        fallbackReason:
          "Tỷ lệ kết nối CSSR sụt giảm kèm cờ lỗi bắt tay vô tuyến A4_rrcfailure kéo dài 6 giờ liên tiếp. Cần rà soát công suất phát RRU và vùng phủ hướng ăng-ten.",
      };
    }
    if (flags.includes("A4_rrcincrease") || diagnosisData?.a1_rule_group === "A1_rule_kt") {
      return {
        code: "NGHẼN TẢI",
        label: "Đột biến yêu cầu kết nối RRC & nghẽn băng thông cao điểm",
        badgeClass: "diag-erab",
        fallbackAction: "San tải từ xa",
        fallbackEta: 25,
        fallbackReason:
          "Lưu lượng và yêu cầu kết nối RRC tăng vọt kéo dài 8 giờ (A4_rrcincrease), gây nghẽn tài nguyên vô tuyến. Đề xuất kích hoạt san tải tự động (SON) sang Cell lân cận.",
      };
    }
    return {
      code: "CẢNH BÁO KPI",
      label: "Suy giảm chỉ số chất lượng mạng cần theo dõi chuyên sâu",
      badgeClass: "diag-unknown",
    };
  }
  return {
    code: "NONE",
    label: "Mạng đang vận hành ổn định",
    badgeClass: "diag-normal",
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
  onClearSelectedStation,
  clusters = [],
  selectedCluster = null,
  onSelectCluster,
  a4Stats = null,
  priorityList = [],
  onSelectPriorityCell,
  diagnosisData = null,
  diagnosisLoading = false,
  ttbData = null,
  ttbLoading = false,
  onShowSonOnMap,
  surgeMultiplier,
  onSurgeMultiplierChange,
  loading = false,
  dataSource = "MOCK",
}) => {
  // 4 Tab điều khiển chuẩn NOC v2: Ưu tiên | Cell & AI | Cụm Tầng 3 | Lỗi A4
  const [activeTab, setActiveTab] = useState("priority");
  const [priorityTierFilter, setPriorityTierFilter] = useState("ALL");
  const [aiPredictions, setAiPredictions] = useState({});
    const [localSurgeMultiplier, setLocalSurgeMultiplier] = useState(1);
  const [remoteSurgeData, setRemoteSurgeData] = useState(null);
  const [remoteSonData, setRemoteSonData] = useState(null);
  const [sonPreviewActive, setSonPreviewActive] = useState(false);
  const [isDetailExpanded, setIsDetailExpanded] = useState(false);
  const [csvExportToast, setCsvExportToast] = useState("");

  const activeSurge = surgeMultiplier !== undefined ? surgeMultiplier : localSurgeMultiplier;

  const handleSurgeChange = (mult) => {
    setLocalSurgeMultiplier(mult);
    if (onSurgeMultiplierChange) onSurgeMultiplierChange(mult);
  };

  // Tinh toan ket qua gia lap Le Tet (#3) cuc bo va tu goi API neu api.js da co
  const localSurgeData = useMemo(
    () => buildLocalWhatIfSurge(activeSurge, allStations, selectedProvince),
    [activeSurge, allStations, selectedProvince]
  );

  useEffect(() => {
    let isCancelled = false;
    const timer = setTimeout(async () => {
      if (activeSurge <= 1) {
        if (!isCancelled) setRemoteSurgeData(null);
        return;
      }
      const surgeFn =
        apiService.runWhatIfSimulation || apiService.simulateWhatIf;
      if (typeof surgeFn !== "function") {
        if (!isCancelled) setRemoteSurgeData(null);
        return;
      }
      try {
        const res = await surgeFn({ multiplier: activeSurge, province: selectedProvince });
        const data = res?.data || res;
        if (!isCancelled && data?.summary) setRemoteSurgeData(data);
        else if (!isCancelled) setRemoteSurgeData(null);
      } catch {
        if (!isCancelled) setRemoteSurgeData(null);
      }
    }, 0);
    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [activeSurge, selectedProvince]);

  // Tinh toan de xuat san tai AI SON (#9) cho Cell dang chon
  const localSonData = useMemo(
    () => buildLocalSonRebalance(selectedStation, allStations),
    [selectedStation, allStations]
  );

  useEffect(() => {
    let isCancelled = false;
    const timer = setTimeout(async () => {
      if (!selectedStation) {
        if (!isCancelled) {
          setRemoteSonData(null);
          setSonPreviewActive(false);
        }
        return;
      }
      if (!isCancelled) setSonPreviewActive(false);
      const sonFn = apiService.getSonPlan || apiService.fetchSonPlan;
      if (typeof sonFn !== "function") {
        if (!isCancelled) setRemoteSonData(null);
        return;
      }
      try {
        const cellName = selectedStation.cell_name || selectedStation.station_code;
        const res = await sonFn(cellName);
        const data = res?.data || res;
        if (!isCancelled && data?.before && data?.after) setRemoteSonData(data);
        else if (!isCancelled) setRemoteSonData(null);
      } catch {
        if (!isCancelled) setRemoteSonData(null);
      }
    }, 0);
    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [selectedStation]);

  const surgeData = activeSurge > 1 ? remoteSurgeData || localSurgeData : null;
  const sonData = remoteSonData || localSonData;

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

  // Đếm số Cell theo từng hạng ưu tiên P1 / P2 / P3
  const priorityCounts = useMemo(() => {
    const counts = { ALL: priorityList.length, P1: 0, P2: 0, P3: 0 };
    priorityList.forEach((item) => {
      const tier = String(item.priority || item.priority_tier || "P3").toUpperCase();
      if (counts[tier] !== undefined) counts[tier] += 1;
    });
    return counts;
  }, [priorityList]);

  // Lọc danh sách Tab Ưu tiên theo hạng P1/P2/P3 và từ khóa tìm kiếm
  const filteredPriorityList = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    return priorityList.filter((item) => {
      const tier = String(item.priority || item.priority_tier || "P3").toUpperCase();
      const matchesTier = priorityTierFilter === "ALL" || tier === priorityTierFilter;
      const matchesKeyword =
        !keyword ||
        String(item.cell_name || "").toLowerCase().includes(keyword) ||
        String(item.node_name || "").toLowerCase().includes(keyword) ||
        String(item.province_code || "").toLowerCase().includes(keyword);
      return matchesTier && matchesKeyword;
    });
  }, [priorityList, priorityTierFilter, searchTerm]);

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
    const response = await apiService.predictVnptCellRisk(station);
      setAiPredictions((prev) => ({
        ...prev,
        [cellKey]: {
          loading: false,
          result: response,
          error: null,
        },
      }));
    } catch {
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
  const diagMeta = diagnosisData ? getDiagnosisMeta(diagnosisData) : null;
  const isFieldRecommendation = String(diagnosisData?.recommendation || "")
    .toLowerCase()
    .includes("hiện trường");

  return (
    <aside className="sidebar-container">
            <div className="sidebar-header">
        <div className="sidebar-brand-row">
          <span className="sidebar-brand-badge">VNPT</span>
          <div className="sidebar-brand-text">
            <h2 className="sidebar-title">VNPT NetGuard</h2>
            <p className="sidebar-subtitle">Điều hành NOC v2 - Ưu tiên &amp; Chẩn đoán</p>
          </div>
          {/* Chuong canh bao khan P1/CRITICAL + nut gui Discord (#5a) */}
          <NotificationBell
            priorityList={priorityList}
            selectedProvince={selectedProvince}
            onSelectCell={(item) => {
              if (onSelectPriorityCell) onSelectPriorityCell(item);
              else if (onSelectStation) onSelectStation(item);
            }}
          />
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
      <div className="inline-plain-hint compact-hint-row">
        <span className="hint-tag-red">● Đỏ (Vận hành):</span> Mất sóng, rớt gọi ·{" "}
        <span className="hint-tag-amber">● Cam (Kỹ thuật):</span> Quá tải, mạng chậm
      </div>
      {/* 4b. Thanh Giả lập đột biến lưu lượng Lễ Tết / Sự kiện (1x | x1.5 | x3 | x5) */}
      <div className="surge-bar-wrap">
        <span className="surge-bar-label" title="Thử tăng tải x1.5–x5 lần như Giao thừa để xem trạm nào quá tải trước">
          Giả lập Lễ Tết:
        </span>
        <div className="surge-btn-group">
          {SURGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`surge-btn ${activeSurge === opt.value ? "active" : ""}`}
              onClick={() => handleSurgeChange(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 5. Thanh chuyển 4 Tab điều khiển NOC v2 (Ưu tiên | Cell & AI | Cụm Tầng 3 | Lỗi A4) */}
      <div className="sidebar-tabs">
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "priority" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("priority");
            if (onClearSelectedStation) onClearSelectedStation();
          }}
        >
          Ưu tiên <span className="tab-badge">{priorityList.length}</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "cells" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("cells");
            if (onClearSelectedStation) onClearSelectedStation();
          }}
        >
          Cell &amp; AI <span className="tab-badge">{stations.length}</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "clusters" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("clusters");
            if (onClearSelectedStation) onClearSelectedStation();
          }}
        >
          Cụm Tầng 3 <span className="tab-badge">{clusters.length}</span>
        </button>
        <button
          type="button"
          className={`sidebar-tab-btn ${activeTab === "a4" ? "active" : ""}`}
          onClick={() => {
            setActiveTab("a4");
            if (onClearSelectedStation) onClearSelectedStation();
          }}
        >
          Lỗi A4 <span className="tab-badge">{a4List.length}</span>
        </button>
      </div>

      {/* Vùng cuộn hiển thị Panel chẩn đoán Cell đang chọn (#8) + Nội dung Tab hiện tại */}
      <div className="sidebar-scroll-body">
                {/* KET QUA GIA LAP DOT BIEN LUU LUONG LE TET (#3) */}
        {surgeData && (
          <section className="surge-summary-panel">
            <div className="surge-summary-head">
              <div>
                <div className="surge-kicker">KỊCH BẢN DIỄN TẬP BÃO TẢI x{surgeData.multiplier}</div>
                <strong>
                  +{surgeData.summary?.newly_degraded_count ?? 0} Cell mới bị quá tải
                </strong>
              </div>
              <button
                type="button"
                className="surge-reset-btn"
                onClick={() => handleSurgeChange(1)}
              >
                Về 1x
              </button>
            </div>

            <div className="surge-metrics-strip">
              <div className="surge-metric-box">
                <span>Nguy cơ sập (HIGH)</span>
                <strong className="text-high">{surgeData.summary?.high_risk_count ?? 0}</strong>
              </div>
              <div className="surge-metric-box">
                <span>Cảnh báo (MED)</span>
                <strong className="text-med">{surgeData.summary?.medium_risk_count ?? 0}</strong>
              </div>
            </div>

            <div className="surge-top-list">
              <div className="surge-list-title">Top Cell nguy cơ sập trước (bấm để tới trạm):</div>
              {(surgeData.impacted_cells || []).slice(0, 5).map((cell, idx) => (
                <button
                  key={cell.cell_name || idx}
                  type="button"
                  className={`surge-cell-row risk-${String(cell.risk_after || "LOW").toLowerCase()}`}
                  onClick={() => {
                    if (onSelectPriorityCell) onSelectPriorityCell(cell);
                    else if (onSelectStation) onSelectStation(cell);
                  }}
                >
                  <span className="surge-cell-name">{cell.cell_name}</span>
                  <span className="surge-cell-stat">
                    Tải {cell.load_after_pct}% | CSSR {cell.cssr_after}%
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
               {/* PANEL CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL (#8 + PLAYBOOK #2a + TIME-TO-BREACH #7) */}
        {selectedStation && (() => {
          const detailContent = (
          <div className={`selected-cell-detail-stack ${isDetailExpanded ? "is-expanded" : ""}`}>
            <section className="diagnosis-panel">
              <div className="diagnosis-panel-header">
                <div>
                  <div className="diagnosis-panel-kicker">CHẨN ĐOÁN NGUYÊN NHÂN &amp; PHÁC ĐỒ XỬ LÝ</div>
                  <h3 className="diagnosis-panel-title">
                    {diagnosisData?.cell_name ||
                      selectedStation.cell_name ||
                      selectedStation.station_code}
                  </h3>
                  <div className="diagnosis-panel-sub">
                    Trạm eNodeB:{" "}
                    <strong>
                      {diagnosisData?.node_name ||
                        selectedStation.node_name ||
                        "Chưa xác định"}
                    </strong>
                  </div>
                </div>
                <div className="diagnosis-header-actions">
                  <button
                    type="button"
                    className="detail-expand-btn"
                    onClick={() => setIsDetailExpanded((prev) => !prev)}
                    title={isDetailExpanded ? "Thu gọn về thanh bên" : "Phóng lớn toàn bộ thông tin Cell"}
                  >
                    {isDetailExpanded ? "✕ Thu gọn" : "⛶ Phóng lớn"}
                  </button>
                  {onClearSelectedStation && (
                    <button
                      type="button"
                      className="diagnosis-close-btn"
                      onClick={() => {
                        setIsDetailExpanded(false);
                        onClearSelectedStation();
                      }}
                    >
                      Đóng
                    </button>
                  )}
                </div>
              </div>

              {diagnosisLoading && (
                <p className="diagnosis-loading">Đang chạy cây chẩn đoán nguyên nhân Cell...</p>
              )}

              {!diagnosisLoading && diagnosisData && diagMeta && (() => {
                const provFull = getProvinceFullName(
                  diagnosisData.province_code || selectedStation.province_code
                );
                const latNum = Number(diagnosisData.latitude ?? selectedStation.latitude);
                const lngNum = Number(diagnosisData.longitude ?? selectedStation.longitude);
                const hasCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);
                const googleMapsUrl =
                  diagnosisData.google_maps_url ||
                  (hasCoords
                    ? `https://www.google.com/maps/dir/?api=1&destination=${latNum},${lngNum}`
                    : null);
                const cssrVal = diagnosisData.kpi?.cssr ?? selectedStation.cssr;
                const dropVal =
                  diagnosisData.kpi?.service_drop_all ??
                  selectedStation.service_drop_all ??
                  selectedStation.packet_loss_rate;
                const steps = getPlaybookSteps(diagnosisData);
                const cellKeyNorm = String(
                  diagnosisData.cell_name ||
                    selectedStation.cell_name ||
                    selectedStation.station_code ||
                    ""
                ).toUpperCase();
                const matchedPriority = (Array.isArray(priorityList) ? priorityList : []).find(
                  (item) => String(item.cell_name || "").toUpperCase() === cellKeyNorm
                );
                const slaTier = matchedPriority
                  ? String(matchedPriority.priority || matchedPriority.priority_tier || "P3").toUpperCase()
                  : null;
                const slaScore =
                  matchedPriority?.priority_score != null
                    ? Number(matchedPriority.priority_score).toFixed(1)
                    : null;

                return (
                  <div className="diagnosis-body">
                    {/* Hàng nhãn mã lỗi VNPT (RRC / S1 / E-RAB / NONE) kèm mô tả thực tế dễ hiểu */}
                    <div className="diagnosis-badges-row">
                      <span className={`diag-badge ${diagMeta.badgeClass}`}>
                        {diagMeta.code}: {diagMeta.label}
                      </span>

                      {diagnosisData.recommendation || diagMeta.fallbackAction ? (
                        <span
                          className={`diag-action-badge ${
                            isFieldRecommendation ? "action-field" : "action-remote"
                          }`}
                        >
                          {diagnosisData.recommendation || diagMeta.fallbackAction}
                        </span>
                      ) : (
                        <span className="diag-action-badge action-monitor">
                          {diagnosisData.is_anomaly ? "Cần theo dõi thêm" : "Vận hành ổn định"}
                        </span>
                      )}
                    </div>

                    {/* 2 chỉ số KPI cốt lõi kèm màu cảnh báo Đỏ / Cam / Xanh trực quan */}
                    <div className="diag-kpi-explain-list">
                      <div className="diag-kpi-explain-item">
                        <div className="diag-kpi-explain-row">
                          <strong>CSSR</strong>
                          <span
                            className={`diag-kpi-val ${
                              cssrVal == null
                                ? ""
                                : Number(cssrVal) < 95
                                  ? "kpi-bad"
                                  : Number(cssrVal) < 97.5
                                    ? "kpi-warn"
                                    : "kpi-good"
                            }`}
                          >
                            {cssrVal !== null && cssrVal !== undefined ? `${cssrVal}%` : "--"}
                          </span>
                        </div>
                        <div className="diag-kpi-note">
                          (Tỷ lệ kết nối thành công, chuẩn &gt;= 95%)
                        </div>
                      </div>
                      <div className="diag-kpi-explain-item">
                        <div className="diag-kpi-explain-row">
                          <strong>Service Drop</strong>
                          <span
                            className={`diag-kpi-val ${
                              dropVal == null
                                ? ""
                                : Number(dropVal) > 5
                                  ? "kpi-bad"
                                  : Number(dropVal) > 2.5
                                    ? "kpi-warn"
                                    : "kpi-good"
                            }`}
                          >
                            {dropVal !== null && dropVal !== undefined ? `${dropVal}%` : "--"}
                          </span>
                        </div>
                        <div className="diag-kpi-note">
                          (Tỷ lệ rớt mạng giữa chừng, chuẩn &lt;= 5%)
                        </div>
                      </div>
                    </div>

                    {/* Thông tin phòng phụ trách, phạm vi ảnh hưởng và thời điểm KPI */}
                    <div className="diagnosis-info-grid">
                      <div className="diag-info-item">
                        <span>Phòng phụ trách</span>
                        <strong>{diagnosisData.department || "Chưa phân công"}</strong>
                      </div>
                      <div className="diag-info-item">
                        <span>Ảnh hưởng cùng trạm</span>
                        <strong>
                          {diagnosisData.affected_cells ?? 0} / {diagnosisData.total_cells ?? 0} Cell
                        </strong>
                      </div>
                      <div className="diag-info-item diag-info-full">
                        <span>Cam kết SLA &amp; Mốc hậu kiểm</span>
                        <strong
                          className={
                            slaTier
                              ? `diag-sla-text sla-${slaTier.toLowerCase()}`
                              : "diag-sla-ok"
                          }
                        >
                          {slaTier
                            ? `${slaScore ? `${slaTier} (${slaScore}đ) — ` : ""}${getSlaCommitmentText(slaTier)}`
                            : diagnosisData.is_anomaly
                              ? "SLA P3: Tiếp nhận <= 60p | Xử lý <= 8 giờ | Hậu kiểm KPI +2h"
                              : "Đạt chuẩn SLA — Giám sát tự động chu kỳ 1 giờ"}
                        </strong>
                      </div>
                      <div className="diag-info-item diag-info-full">
                        <span>Thời điểm cập nhật KPI</span>
                        <strong>{formatDateTime(diagnosisData.sta_datetime)}</strong>
                      </div>
                    </div>

                    {/* Địa điểm Tỉnh/Thành, tọa độ trạm và nút Mở Google Maps chỉ đường */}
                    <div className="diag-location-box">
                      <div className="diag-location-line">
                        <span>Địa điểm:</span> <strong>{provFull}</strong>
                      </div>
                      <div className="diag-location-line">
                        <span>Tọa độ trạm:</span>{" "}
                        <strong>
                          {hasCoords
                            ? `${latNum.toFixed(4)}, ${lngNum.toFixed(4)}`
                            : "Chưa có tọa độ"}
                        </strong>
                      </div>
                      {googleMapsUrl && (
                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="diag-gmaps-btn"
                        >
                          Mở Google Maps chỉ đường tới trạm
                        </a>
                      )}
                    </div>

                    {/* Cảnh báo khi complete_station_data = false theo yêu cầu Mục 10.4 tài liệu 04 */}
                    {diagnosisData.complete_station_data === false && (
                      <div className="diagnosis-warning-box">
                        Chưa đủ dữ liệu so sánh phạm vi ảnh hưởng (trạm chưa đủ 3 Cell cùng khung giờ).
                      </div>
                    )}

                    {/* Lý do chẩn đoán bằng tiếng Việt */}
                    <p className="diagnosis-reason">
                      {diagMeta.fallbackReason || diagnosisData.reason}
                    </p>

                    {/* Phác đồ 4 bước xử lý đánh số 1-4 (Playbook #2a) */}
                    <div className="diag-playbook-box">
                      <div className="diag-playbook-header">
                        <strong>Hướng dẫn xử lý (4 bước)</strong>
                        {(diagnosisData.estimated_minutes || diagMeta.fallbackEta) && (
                          <span className="diag-eta-pill">
                            Ước lượng: {diagnosisData.estimated_minutes || diagMeta.fallbackEta} phút
                          </span>
                        )}
                      </div>
                      <ol className="diag-playbook-list">
                        {steps.map((stepText, idx) => (
                          <li key={idx}>{stepText}</li>
                        ))}
                      </ol>
                    </div>

                    {/* Danh sách cờ A4 phát hiện trên Cell: luôn hiển thị rõ ràng Là lỗi gì & Cách xử lý */}
                    {Array.isArray(diagnosisData.a4_flags) && diagnosisData.a4_flags.length > 0 && (
                      <div className="a4-inline-explain-box">
                        <div className="a4-inline-explain-title">
                          Cờ bất thường Tầng 2 ({diagnosisData.a4_flags.length} lỗi A4 kéo dài 6–8h) &amp; Cách xử lý:
                        </div>
                        <div className="diagnosis-flags-row">
                          {diagnosisData.a4_flags.map((flag) => (
                            <span key={flag} className="diag-flag-pill">
                              {flag}
                            </span>
                          ))}
                        </div>
                        <ul className="a4-inline-explain-list">
                          {diagnosisData.a4_flags.map((flag) => {
                            const info = A4_FLAG_PLAIN_EXPLAIN[flag];
                            if (!info) return null;
                            return (
                              <li key={`${flag}-desc`}>
                                <b>{info.nameVn} ({flag}):</b> {info.what} <i>Cách xử lý: {info.fix}</i>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>

            <div className="detail-right-col">
              {/* Thẻ đồng hồ Time-to-Breach và biểu đồ xu hướng KPI 12 giờ (#7) */}
              <TimeToBreachCard ttbData={ttbData} loading={ttbLoading} />

              {/* Biểu đồ cột ngang giải thích quyết định AI - XAI (#2b) */}
              <XaiChartCard station={selectedStation} />

              {/* Mục Đề xuất San tải AI (SON) - Bảng Before vs After (#9) */}
              {sonData && (
                      <div className="son-panel-box">
                        <div className="son-panel-header">
                          <strong>Đề xuất San tải Tự động (AI SON)</strong>
                          {sonData.recommended_target_cell && (
                            <span className="son-offload-badge">
                              Chuyển {sonData.offload_pct}% ({sonData.transfer_gb} GB)
                            </span>
                          )}
                        </div>
                        <p className="son-reason">{sonData.reason_vn}</p>
                        <div className="inline-plain-hint" style={{ marginBottom: "6px" }}>
                          <b>SON (Tự động san tải):</b> Chuyển bớt 10–30% lưu lượng sang trạm lân cận còn rảnh.
                        </div>

                        {sonData.recommended_target_cell && (
                          <>
                            <table className="son-compare-table">
                              <thead>
                                <tr>
                                  <th>Chỉ số</th>
                                  <th>Before</th>
                                  <th>After (SON)</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td>Tải Cell nguồn</td>
                                  <td className={Number(sonData.before?.source_load_pct) >= 100 ? "son-before" : ""}>
                                    {sonData.before?.source_load_pct}%
                                  </td>
                                  <td className="son-after">{sonData.after?.source_load_pct}%</td>
                                </tr>
                                <tr>
                                  <td>Tải Cell đích ({sonData.recommended_target_cell})</td>
                                  <td>{sonData.before?.target_load_pct}%</td>
                                  <td className="son-after">{sonData.after?.target_load_pct}%</td>
                                </tr>
                                <tr>
                                  <td>CSSR nguồn</td>
                                  <td className={Number(sonData.before?.source_cssr) < 95 ? "son-before" : ""}>
                                    {sonData.before?.source_cssr}%
                                  </td>
                                  <td className="son-after">{sonData.after?.source_cssr}%</td>
                                </tr>
                                <tr>
                                  <td>Service Drop nguồn</td>
                                  <td className={Number(sonData.before?.source_drop) > 5 ? "son-before" : ""}>
                                    {sonData.before?.source_drop}%
                                  </td>
                                  <td className="son-after">{sonData.after?.source_drop}%</td>
                                </tr>
                              </tbody>
                            </table>

                            <button
                              type="button"
                              className={`son-map-btn ${sonPreviewActive ? "active" : ""}`}
                              onClick={() => {
                                const nextState = !sonPreviewActive;
                                setSonPreviewActive(nextState);
                                if (onShowSonOnMap) {
                                  onShowSonOnMap(nextState ? sonData : null);
                                }
                                if (nextState && isDetailExpanded) {
                                  setIsDetailExpanded(false);
                                }
                              }}
                            >
                              {sonPreviewActive
                                ? "Đang bật tia san tải trên bản đồ (Bấm để ẩn)"
                                : "Hiển thị tia san tải trên bản đồ"}
                            </button>
                          </>
                        )}
                      </div>
                    )}
            </div>
          </div>
          );

          if (!isDetailExpanded) {
            return detailContent;
          }

          return createPortal(
            <div
              className="detail-expand-overlay"
              role="dialog"
              aria-modal="true"
              onClick={() => setIsDetailExpanded(false)}
            >
              <div
                className="detail-expand-modal"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="detail-expand-topbar">
                  <div>
                    <span className="detail-expand-badge">CHẾ ĐỘ XEM MỞ RỘNG · CHI TIẾT CELL &amp; AI</span>
                    <strong className="detail-expand-cellname">
                      {diagnosisData?.cell_name || selectedStation.cell_name || selectedStation.station_code}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="detail-expand-close-x"
                    onClick={() => setIsDetailExpanded(false)}
                    title="Đóng chế độ phóng lớn"
                  >
                    ✕
                  </button>
                </div>
                {detailContent}
              </div>
            </div>,
            document.body
          );
        })()}

        {/* TAB 1 (MỚI #4): Bảng xếp hạng ưu tiên cứu hỏa P1 (Đỏ) / P2 (Cam) / P3 (Vàng) */}
        {activeTab === "priority" && (
          <section className="sidebar-section">
            <div className="inline-plain-hint" style={{ marginBottom: "6px" }}>
              <b>Thứ tự cứu hỏa theo thuê bao ảnh hưởng:</b> <b>P1 (Đỏ)</b> = Cứu gấp SLA 2h · <b>P2 (Cam)</b> = Sửa trong 4h · <b>P3 (Vàng)</b> = Theo dõi 8h.
            </div>
            <div className="priority-filter-bar">
              {PRIORITY_TIER_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  className={`priority-pill-btn tier-${opt.code.toLowerCase()} ${
                    priorityTierFilter === opt.code ? "active" : ""
                  }`}
                  onClick={() => setPriorityTierFilter(opt.code)}
                >
                  <span>{opt.label}</span>
                  <strong>{priorityCounts[opt.code] ?? 0}</strong>
                </button>
              ))}
            </div>

            <div className="priority-export-row">
              <span className="priority-export-count">
                Danh sách ca trực: <b>{filteredPriorityList.length}</b> Cell vi phạm
              </span>
              <button
                type="button"
                className="priority-export-btn"
                disabled={filteredPriorityList.length === 0}
                onClick={() => {
                  const res = exportNocIncidentCsv(
                    filteredPriorityList,
                    `${selectedProvince}_${priorityTierFilter}`
                  );
                  if (res) {
                    setCsvExportToast(`✓ Đã tải ${res.count} ca (.CSV)`);
                    setTimeout(() => setCsvExportToast(""), 3500);
                  }
                }}
                title="Tải biên bản ca trực định dạng CSV mở trực tiếp bằng Microsoft Excel"
              >
                {csvExportToast || "Xuất biên bản (.CSV)"}
              </button>
            </div>

            <div className="priority-list">
              {filteredPriorityList.length === 0 ? (
                <p className="section-empty-text">
                  Không có Cell ưu tiên khớp điều kiện lọc hiện tại.
                </p>
              ) : (
                filteredPriorityList.map((item, idx) => {
                  const tier = String(item.priority || item.priority_tier || "P3").toUpperCase();
                  const tierClass = tier.toLowerCase();
                  const isSelected =
                    selectedStation &&
                    (selectedStation.cell_name === item.cell_name ||
                      selectedStation.station_code === item.cell_name);

                  const affectedSub = item.inputs?.affected_subscribers;
                  const vipSub = item.inputs?.vip_subscribers;
                  const slaResponse = item.sla?.response_minutes;
                  const slaHours =
                    item.sla_hours ??
                    (item.sla?.resolution_minutes
                      ? Math.round(item.sla.resolution_minutes / 60)
                      : null);

                  return (
                    <div
                      key={item.cell_name || item.id || idx}
                      className={`priority-card priority-${tierClass} ${
                        isSelected ? "selected" : ""
                      }`}
                      onClick={() => {
                        if (onSelectPriorityCell) {
                          onSelectPriorityCell(item);
                        } else if (onSelectStation) {
                          onSelectStation(item);
                        }
                      }}
                    >
                      <div className="priority-card-top">
                        <div className="priority-title-wrap">
                          <span className={`priority-tier-badge badge-${tierClass}`}>{tier}</span>
                          <span className="priority-cell-code">{item.cell_name}</span>
                        </div>
                        <span className="priority-score-value">
                          {Number(item.priority_score ?? 0).toFixed(1)} điểm
                        </span>
                      </div>

                      <div className="priority-meta-row">
                        <span className="meta-pill">{item.province_code || "VN"}</span>
                        {item.department && <span className="meta-pill">{item.department}</span>}
                        {slaHours && <span className="meta-pill">SLA {slaHours}h</span>}
                      </div>

                      <div className="priority-stats-line">
                        {affectedSub !== undefined ? (
                          <span>
                            Thuê bao ảnh hưởng: <strong>{affectedSub}</strong> (VIP:{" "}
                            <strong>{vipSub ?? 0}</strong>)
                          </span>
                        ) : (
                          <span>
                            Lưu lượng: <strong>{item.traffic_gb ?? 0} GB</strong> | CSSR:{" "}
                            <strong>{item.cssr ?? 0}%</strong>
                          </span>
                        )}
                        {slaResponse && <span> | Phản hồi: {slaResponse}p</span>}
                      </div>

                      {item.action_recommendation && (
                        <div className="priority-action-note">{item.action_recommendation}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* TAB 3: Khu vực suy giảm tập trung (Tầng 3 - PostGIS Clustering) */}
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

        {/* TAB 4: Thống kê nhanh nguyên nhân gốc Tầng 2 (7 cờ A4 của Võ Anh Thao) */}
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
                  const info = A4_FLAG_PLAIN_EXPLAIN[item.flag];
                  return (
                    <div
                      key={item.flag}
                      className={`a4-flag-row ${item.cell_count > 0 ? "has-error" : ""}`}
                    >
                      <div className="a4-flag-main">
                        <span className="a4-flag-label">
                          {info ? `${info.nameVn} (${item.flag})` : item.label}
                        </span>
                        {info && (
                          <span className="a4-flag-explain-sub">
                            <b>Là gì:</b> {info.what} <br />
                            <b>Cách xử lý:</b> {info.fix}
                          </span>
                        )}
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

        {/* TAB 2: Danh sách thẻ Trạm và 3 Cell con (CELL_NAME) kèm nút Dự báo AI */}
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
                    <div className="station-card-top">
                      <span className="station-code">
                        {station.cell_name || station.station_code}
                      </span>
                      <span className={`risk-badge risk-${riskKey}`}>
                        {getRiskLabel(station.risk_level)}
                      </span>
                    </div>

                    <h3 className="station-name">{station.station_name}</h3>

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

                    <div className="station-metrics">
                      <div className="metric-item">
                        <span className="metric-label">CSSR</span>
                        <span
                          className={`metric-value ${
                            station.cssr !== undefined
                              ? Number(station.cssr) < 95
                                ? "kpi-bad"
                                : Number(station.cssr) < 97.5
                                  ? "kpi-warn"
                                  : "kpi-good"
                              : ""
                          }`}
                        >
                          {station.cssr !== undefined
                            ? `${station.cssr}%`
                            : `${station.latency_ms} ms`}
                        </span>
                      </div>
                      <div className="metric-item">
                        <span className="metric-label">Drop</span>
                        <span
                          className={`metric-value ${
                            Number(station.service_drop_all ?? station.packet_loss_rate) > 5
                              ? "kpi-bad"
                              : Number(station.service_drop_all ?? station.packet_loss_rate) > 2.5
                                ? "kpi-warn"
                                : "kpi-good"
                          }`}
                        >
                          {station.service_drop_all ?? station.packet_loss_rate}%
                        </span>
                      </div>
                      <div className="metric-item">
                        <span className="metric-label">Thông lượng</span>
                        <span
                          className={`metric-value ${
                            Number(station.user_dl_avg_thput ?? station.throughput_mbps) < 20
                              ? "kpi-warn"
                              : "kpi-good"
                          }`}
                        >
                          {station.user_dl_avg_thput ?? station.throughput_mbps} Mbps
                        </span>
                      </div>
                    </div>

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