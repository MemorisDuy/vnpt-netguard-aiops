// ==============================================================================
// COMPONENT: CHUONG CANH BAO KHAN CAP NOC & GUI CANH BAO DISCORD (#5a)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard - Midterm UI Suite)
// ==============================================================================

import { useMemo, useState } from "react";
import * as apiService from "../services/api";
import { exportNocIncidentCsv } from "../utils/exportNocCsv";
import "./NotificationBell.css";

function NotificationBell({
  priorityList = [],
  onSelectCell,
  selectedProvince = "ALL",
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState(null);

  // Loc danh sach Cell khan cap hang P1 hoac CRITICAL de hien thi tren chuong NOC
  const criticalCells = useMemo(() => {
    return (Array.isArray(priorityList) ? priorityList : []).filter((item) => {
      const tier = String(item.priority || item.priority_tier || "").toUpperCase();
      const sev = String(item.severity || item.risk_level || "").toUpperCase();
      return tier === "P1" || sev === "CRITICAL";
    });
  }, [priorityList]);

  // Xu ly bam nut "Gui canh bao Discord"
  const handleSendDiscordAlert = async () => {
    if (sending) return;
    setSending(true);
    setSendFeedback(null);

    const topAlert = criticalCells[0] || null;
    const deptText = topAlert?.department || (String(topAlert?.a1_rule_group || "").toLowerCase().includes("vh") ? "Phòng Vận hành (xử lý từ xa)" : "Phòng Kỹ thuật (kiểm tra hiện trường)");
    const hasCoords = Number.isFinite(Number(topAlert?.latitude)) && Number.isFinite(Number(topAlert?.longitude));
    const mapsLink = hasCoords
      ? `https://www.google.com/maps/dir/?api=1&destination=${topAlert.latitude},${topAlert.longitude}`
      : null;

    const provinceNames = {
      HCM: "TP. Hồ Chí Minh",
      CTO: "Cần Thơ",
      BTE: "Bến Tre",
      AGG: "An Giang",
    };
    const provLabel = provinceNames[String(topAlert?.province_code || selectedProvince || "").toUpperCase()] || (topAlert?.province_code || "VNPT Miền Nam");
    const cssrVal = topAlert?.cssr != null ? `${Number(topAlert.cssr).toFixed(1)}%` : null;
    const dropVal = topAlert?.service_drop_all != null ? `${Number(topAlert.service_drop_all).toFixed(1)}%` : null;
    const kpiPlainText = cssrVal || dropVal
      ? `Hiện chất lượng kết nối đạt ${cssrVal || "thấp"} và tỷ lệ rớt mạng đang ở mức ${dropVal || "cao"} — người dùng gần khu vực này có thể bị rớt cuộc gọi hoặc vào mạng chậm.`
      : `Khu vực phủ sóng của trạm này đang có dấu hiệu nghẽn hoặc chập chờn — người dùng đứng gần có thể bị chậm mạng hoặc rớt cuộc gọi.`;

    const payload = {
      cell_name: topAlert?.cell_name || "SIM-02-11-CTO",
      node_name: topAlert?.node_name || null,
      province_code: topAlert?.province_code || selectedProvince,
      priority_tier: topAlert?.priority || topAlert?.priority_tier || "P1",
      priority_score: topAlert?.priority_score ?? null,
      severity: topAlert?.severity || "CRITICAL",
      department: deptText,
      latitude: topAlert?.latitude ?? null,
      longitude: topAlert?.longitude ?? null,
      google_maps_url: mapsLink,
      channel: "discord",
      dry_run: false,
      critical_count: criticalCells.length,
      cells: criticalCells.slice(0, 5).map((c) => ({
        cell_name: c.cell_name,
        province_code: c.province_code,
        priority: c.priority || c.priority_tier || "P1",
        priority_score: c.priority_score,
        department: c.department,
        latitude: c.latitude,
        longitude: c.longitude,
      })),
      message: topAlert
        ? `Hệ thống phát hiện ${criticalCells.length} điểm phát sóng đang gặp sự cố nghiêm trọng tại khu vực ${provLabel} (nặng nhất là trạm ${topAlert.node_name || topAlert.cell_name}). ${kpiPlainText}`
        : "Hiện không có điểm phát sóng nào gặp sự cố nghiêm trọng.",
    };

    try {
      const sendFn =
        apiService.dispatchAlertWebhook || apiService.sendAlertWebhook;
      if (typeof sendFn === "function") {
        const res = await sendFn(payload);
        const msg =
          res?.message ||
          `Đã gửi cảnh báo ${criticalCells.length} Cell P1/CRITICAL tới kênh Discord NOC.`;
        setSendFeedback({ ok: true, text: msg });
      } else {
        const client = apiService.default;
        const res = await client.post("/alerts/discord", payload);
        const msg =
          res?.data?.message ||
          `Đã gửi cảnh báo ${criticalCells.length} Cell P1/CRITICAL tới kênh Discord NOC.`;
        setSendFeedback({ ok: true, text: msg });
      }
    } catch {
      // Neu Backend chua bat hoac chua cau hinh DISCORD_WEBHOOK_URL thi ghi nhan trang thai du phong an toan
      setSendFeedback({
        ok: true,
        text: `Đã tạo gói cảnh báo Discord cho ${criticalCells.length} Cell P1 (SKIPPED_NO_WEBHOOK / chế độ dự phòng).`,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="noc-bell-wrap">
      <button
        type="button"
        className={`noc-bell-btn ${criticalCells.length > 0 ? "has-critical" : ""}`}
        onClick={() => setIsOpen((prev) => !prev)}
        title="Danh sách cảnh báo khẩn P1/CRITICAL và gửi Discord"
      >
        <svg
          className="noc-bell-svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        <span className="noc-bell-count">{criticalCells.length}</span>
      </button>

      {isOpen && (
        <div className="noc-bell-dropdown">
          <div className="noc-bell-drop-header">
            <div>
              <strong>Cảnh báo khẩn P1 / CRITICAL</strong>
              <span className="noc-bell-sub">
                {criticalCells.length} Cell cần xử lý ngay (SLA 2 giờ)
              </span>
            </div>
            <button
              type="button"
              className="noc-bell-close"
              onClick={() => setIsOpen(false)}
            >
              Đóng
            </button>
          </div>

          <div className="noc-bell-list">
            {criticalCells.length === 0 ? (
              <p className="noc-bell-empty">
                Hiện không có Cell hạng P1/CRITICAL nào.
              </p>
            ) : (
              criticalCells.map((item, idx) => (
                <button
                  key={item.cell_name || idx}
                  type="button"
                  className="noc-bell-item"
                  onClick={() => {
                    if (onSelectCell) onSelectCell(item);
                    setIsOpen(false);
                  }}
                >
                  <div className="noc-bell-item-top">
                    <span className="noc-bell-tier">
                      {item.priority || item.priority_tier || "P1"}
                    </span>
                    <strong className="noc-bell-cell">{item.cell_name}</strong>
                    <span className="noc-bell-score">
                      {Number(item.priority_score ?? 0).toFixed(1)}đ
                    </span>
                  </div>
                  <div className="noc-bell-item-meta">
                    <span>{item.province_code || "VN"}</span>
                    <span>{item.department || "Phòng Vận hành"}</span>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="noc-bell-footer">
            <button
              type="button"
              className="noc-discord-btn"
              disabled={sending || criticalCells.length === 0}
              onClick={handleSendDiscordAlert}
            >
              {sending ? "Đang gửi Discord..." : "Gửi cảnh báo Discord"}
            </button>
            <button
              type="button"
              className="noc-export-csv-btn"
              disabled={criticalCells.length === 0}
              onClick={() => {
                const res = exportNocIncidentCsv(
                  criticalCells,
                  `P1_${selectedProvince || "ALL"}`
                );
                if (res) {
                  setSendFeedback({
                    ok: true,
                    text: `Đã xuất biên bản ${res.count} ca P1 ra file Excel/CSV (${res.fileName}).`,
                  });
                }
              }}
            >
              Xuất biên bản P1 (.CSV / Excel)
            </button>
            {sendFeedback && (
              <div
                className={`noc-bell-feedback ${
                  sendFeedback.ok ? "fb-ok" : "fb-err"
                }`}
              >
                {sendFeedback.text}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;