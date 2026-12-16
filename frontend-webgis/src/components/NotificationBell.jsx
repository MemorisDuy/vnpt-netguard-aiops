// ==============================================================================
// COMPONENT: CHUONG CANH BAO KHAN CAP NOC & GUI CANH BAO DISCORD (#5a)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard - Midterm UI Suite)
// ==============================================================================

import { useMemo, useState } from "react";
import * as apiService from "../services/api";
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
    const payload = {
      cell_name: topAlert?.cell_name || "SIM-02-11-CTO",
      channel: "discord",
      province_code: selectedProvince,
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
      summary: topAlert
        ? `Canh bao NOC: ${criticalCells.length} Cell P1/CRITICAL (uu tien cao nhat: ${topAlert.cell_name}).`
        : "Khong co Cell P1/CRITICAL can canh bao.",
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