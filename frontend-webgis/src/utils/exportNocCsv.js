// ==============================================================================
// TIỆN ÍCH XUẤT BIÊN BẢN CA TRỰC NOC RA FILE EXCEL / CSV (UTF-8 BOM CHUẨN TIẾNG VIỆT)
// Đề tài N3.2: VNPT NetGuard AIOps
// ==============================================================================

const ADMIN_AREA_LABEL = {
  CTO: "TP. Cần Thơ (Mã trạm: CTO)",
  BTE: "Bến Tre - KV Vĩnh Long mới (Mã trạm: BTE)",
  AGG: "An Giang (Mã trạm: AGG)",
  HCM: "TP. Hồ Chí Minh (Mã trạm: HCM)",
};

function escapeCsvCell(value) {
  if (value === null || value === undefined) return "";
  const text = String(value).replace(/\r?\n/g, " ").trim();
  if (/[",\n;]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function getSlaCommitmentText(tierCode) {
  const tier = String(tierCode || "P3").toUpperCase();
  if (tier === "P1") {
    return "SLA P1: Tiếp nhận <= 15p | Xử lý <= 2 giờ | Hậu kiểm KPI +2h";
  }
  if (tier === "P2") {
    return "SLA P2: Tiếp nhận <= 30p | Xử lý <= 4 giờ | Hậu kiểm KPI +2h";
  }
  return "SLA P3: Tiếp nhận <= 60p | Xử lý <= 8 giờ | Hậu kiểm KPI +2h";
}

export function exportNocIncidentCsv(items = [], scopeTag = "TOAN_MANG") {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;

  const headers = [
    "STT",
    "Mã Cell",
    "Trạm eNodeB",
    "Mã Tỉnh",
    "Khu vực hành chính",
    "Hạng ưu tiên",
    "Điểm mức độ ảnh hưởng (/100)",
    "Cam kết SLA & Hậu kiểm",
    "Bộ phận phụ trách",
    "CSSR (%)",
    "Service Drop (%)",
    "Lưu lượng (GB)",
    "Cờ lỗi Tầng 2 (A4)",
    "Link chỉ đường Google Maps",
  ];

  const rows = list.map((item, idx) => {
    const prov = String(item.province_code || "VN").toUpperCase();
    const tier = String(item.priority || item.priority_tier || "P3").toUpperCase();
    const score =
      item.priority_score !== undefined && item.priority_score !== null
        ? Number(item.priority_score).toFixed(1)
        : "";
    const dept =
      item.department ||
      (item.a1_rule_group === "A1_rule_vh"
        ? "Phòng Vận hành"
        : item.a1_rule_group === "A1_rule_kt"
          ? "Phòng Kỹ thuật"
          : "Theo dõi NOC");
    const lat = Number(item.latitude);
    const lng = Number(item.longitude);
    const mapsUrl =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
        : "";
    const flags = Array.isArray(item.a4_flags) ? item.a4_flags.join(" | ") : "";

    return [
      idx + 1,
      item.cell_name || item.station_code || "",
      item.node_name || "",
      prov,
      ADMIN_AREA_LABEL[prov] || prov,
      tier,
      score,
      getSlaCommitmentText(tier),
      dept,
      item.cssr ?? "",
      item.service_drop_all ?? item.packet_loss_rate ?? "",
      item.traffic_gb ?? "",
      flags,
      mapsUrl,
    ].map(escapeCsvCell);
  });

  const csvContent =
    "\uFEFF" +
    [headers.map(escapeCsvCell).join(","), ...rows.map((r) => r.join(","))].join(
      "\r\n"
    );

  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  const safeScope = String(scopeTag || "TOAN_MANG")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .toUpperCase();
  const fileName = `Bien_Ban_Ca_Truc_NOC_${safeScope}_${stamp}.csv`;

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { fileName, count: list.length };
}
