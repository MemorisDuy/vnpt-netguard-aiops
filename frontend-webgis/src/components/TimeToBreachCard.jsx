// ==============================================================================
// COMPONENT: DONG HO TIME-TO-BREACH & BIEU DO XU HUONG KPI 12 GIO (RECHARTS)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard - Tinh nang #7 Tuan 7)
// ==============================================================================

import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import "./TimeToBreachCard.css";

// Bang giai thich tieng Viet pho thong cho 2 chi so KPI VNPT NET
const KPI_PLAIN_INFO = {
  cssr: {
    code: "CSSR",
    unit: "%",
    plainNote: "(Tỷ lệ kết nối thành công, chuẩn >= 95%)",
    defaultThreshold: 95,
    domain: [80, 100],
  },
  service_drop_all: {
    code: "Service Drop",
    unit: "%",
    plainNote: "(Tỷ lệ rớt mạng giữa chừng, chuẩn <= 5%)",
    defaultThreshold: 5,
    domain: [0, 12],
  },
};

// Ham dinh dang nhan gio ngan gon tren truc X cua bieu do (VD: "14h")
function formatHourTick(isoStr, index) {
  if (!isoStr) return `T-${11 - index}h`;
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return `T-${11 - index}h`;
  const hh = String(d.getHours()).padStart(2, "0");
  return `${hh}h`;
}

// Ham tao cau ket luan Time-to-Breach bang tieng Viet pho thong de nguoi ngoai nganh hieu ngay
function buildBreachConclusion(ttb) {
  if (!ttb) {
    return {
      clockText: "--",
      badgeText: "Chưa có dữ liệu",
      badgeClass: "ttb-safe",
      sentence: "Chưa có đủ chuỗi dữ liệu lịch sử 12 giờ để dự báo thời điểm chạm ngưỡng.",
    };
  }

  const hours = ttb.hours_to_breach;
  const kpiKey = ttb.kpi === "service_drop_all" ? "service_drop_all" : "cssr";
  const kpiLabel = KPI_PLAIN_INFO[kpiKey].code;
  const severity = String(ttb.severity || "SAFE").toUpperCase();

  if (hours === 0) {
    return {
      clockText: "0 giờ",
      badgeText: "Đã vượt ngưỡng",
      badgeClass: "ttb-critical",
      sentence: `Chỉ số ${kpiLabel} đã vượt ngưỡng sự cố, cần xử lý ngay lập tức.`,
    };
  }

  if (hours !== null && hours !== undefined && Number.isFinite(Number(hours))) {
    const rounded = Number(hours).toFixed(1);
    const badgeClass = severity === "CRITICAL" ? "ttb-critical" : "ttb-warning";
    const badgeText = severity === "CRITICAL" ? "Nguy cơ khẩn cấp" : "Cần theo dõi sớm";
    return {
      clockText: `~${rounded} giờ`,
      badgeText,
      badgeClass,
      sentence: `Dự kiến còn ~${rounded} giờ nữa chỉ số ${kpiLabel} sẽ vượt ngưỡng sự cố nếu không xử lý.`,
    };
  }

  return {
    clockText: "Ổn định",
    badgeText: "An toàn",
    badgeClass: "ttb-safe",
    sentence: "KPI đang ổn định, chưa có nguy cơ chạm ngưỡng.",
  };
}

function TimeToBreachCard({ ttbData = null, loading = false }) {
  // Cho phep chuyen nhanh bieu do giua CSSR va Service Drop
  const [selectedMetric, setSelectedMetric] = useState("cssr");

  const ttb = ttbData?.data || ttbData || null;
  const metricInfo = KPI_PLAIN_INFO[selectedMetric];

  const thresholdValue = useMemo(() => {
    const raw = ttb?.thresholds?.[selectedMetric];
    return raw !== undefined && raw !== null
      ? Number(raw)
      : metricInfo.defaultThreshold;
  }, [ttb, selectedMetric, metricInfo.defaultThreshold]);

  // Chuan hoa chuoi 12 gio lich su + 2 moc du bao T+1h, T+3h cho Recharts LineChart
  const chartData = useMemo(() => {
    const series = Array.isArray(ttb?.series_12h) ? ttb.series_12h : [];
    if (series.length === 0) return [];

    const lastIdx = series.length - 1;
    const points = series.map((item, idx) => {
      const val =
        item[selectedMetric] !== undefined && item[selectedMetric] !== null
          ? Number(item[selectedMetric])
          : null;
      return {
        time: formatHourTick(item.sta_datetime, idx),
        history: val,
        forecast: idx === lastIdx ? val : null,
      };
    });

    const t1Val = ttb?.t_plus_1h?.[selectedMetric];
    const t3Val = ttb?.t_plus_3h?.[selectedMetric];

    if (t1Val !== undefined && t1Val !== null) {
      points.push({
        time: "T+1h",
        history: null,
        forecast: Number(t1Val),
      });
    }
    if (t3Val !== undefined && t3Val !== null) {
      points.push({
        time: "T+3h",
        history: null,
        forecast: Number(t3Val),
      });
    }

    return points;
  }, [ttb, selectedMetric]);

  const conclusion = buildBreachConclusion(ttb);
  const currentSeries = Array.isArray(ttb?.series_12h) ? ttb.series_12h : [];
  const latestPoint = currentSeries.length > 0 ? currentSeries[currentSeries.length - 1] : null;
  const confidencePct =
    ttb?.confidence !== undefined && ttb?.confidence !== null
      ? Math.round(Number(ttb.confidence) * 100)
      : null;

  return (
    <section className="ttb-card">
      <div className="ttb-card-header">
        <div>
          <div className="ttb-kicker">DỰ BÁO CHẠM NGƯỠNG (TIME-TO-BREACH 12H)</div>
          <h4 className="ttb-title">Thời gian dự kiến chạm ngưỡng sự cố</h4>
          <div className="inline-plain-hint">
            <b>Giải thích:</b> AI xem lịch sử 12h qua để đếm ngược còn bao lâu (<b>T+1h</b> = sau 1 giờ, <b>T+3h</b> = sau 3 giờ) trạm chạm ngưỡng lỗi. <b>CRITICAL</b> = Nguy kịch (xử lý ngay), <b>WARNING</b> = Sắp lỗi, <b>SAFE</b> = An toàn.
          </div>
        </div>
        <span className={`ttb-status-badge ${conclusion.badgeClass}`}>
          {conclusion.badgeText}
        </span>
      </div>

      {loading && (
        <p className="ttb-loading">Đang tính toán xu hướng 12 giờ và thời điểm chạm ngưỡng...</p>
      )}

      {!loading && (
        <>
          {/* Khung dong ho dem nguoc + cau ket luan tieng Viet pho thong */}
          <div className={`ttb-clock-box ${conclusion.badgeClass}`}>
            <div className="ttb-clock-value">{conclusion.clockText}</div>
            <div className="ttb-clock-desc">
              <p className="ttb-conclusion-text">{conclusion.sentence}</p>
              {confidencePct !== null && (
                <span className="ttb-confidence-note">
                  Độ tin cậy xu hướng: {confidencePct}%
                </span>
              )}
            </div>
          </div>

          {/* 2 o chi so KPI giu nguyen ma chuyen mon VNPT + ghi chu tieng Viet pho thong */}
          <div className="ttb-kpi-grid">
            <div className="ttb-kpi-item">
              <div className="ttb-kpi-head">
                <strong>CSSR</strong>
                <span className="ttb-kpi-num">
                  {latestPoint?.cssr !== undefined ? `${latestPoint.cssr}%` : "--"}
                </span>
              </div>
              <div className="ttb-kpi-plain">{KPI_PLAIN_INFO.cssr.plainNote}</div>
              <div className="ttb-kpi-forecast">
                T+1h: <strong>{ttb?.t_plus_1h?.cssr ?? "--"}%</strong> | T+3h:{" "}
                <strong>{ttb?.t_plus_3h?.cssr ?? "--"}%</strong>
              </div>
            </div>

            <div className="ttb-kpi-item">
              <div className="ttb-kpi-head">
                <strong>Service Drop</strong>
                <span className="ttb-kpi-num">
                  {latestPoint?.service_drop_all !== undefined
                    ? `${latestPoint.service_drop_all}%`
                    : "--"}
                </span>
              </div>
              <div className="ttb-kpi-plain">{KPI_PLAIN_INFO.service_drop_all.plainNote}</div>
              <div className="ttb-kpi-forecast">
                T+1h: <strong>{ttb?.t_plus_1h?.service_drop_all ?? "--"}%</strong> | T+3h:{" "}
                <strong>{ttb?.t_plus_3h?.service_drop_all ?? "--"}%</strong>
              </div>
            </div>
          </div>

          {/* Nut chon xem bieu do CSSR hoac Service Drop */}
          <div className="ttb-metric-switch">
            <button
              type="button"
              className={`ttb-switch-btn ${selectedMetric === "cssr" ? "active" : ""}`}
              onClick={() => setSelectedMetric("cssr")}
            >
              Biểu đồ CSSR
            </button>
            <button
              type="button"
              className={`ttb-switch-btn ${
                selectedMetric === "service_drop_all" ? "active" : ""
              }`}
              onClick={() => setSelectedMetric("service_drop_all")}
            >
              Biểu đồ Service Drop
            </button>
          </div>

          {/* Bieu do Recharts: Lich su 12h (xanh) + Du bao T+1h, T+3h (do net dut) + Nguong chuan (vang) */}
          <div className="ttb-chart-wrap">
            <div className="ttb-chart-caption">
              {metricInfo.code} {metricInfo.plainNote}
            </div>

            {chartData.length === 0 ? (
              <p className="ttb-empty">Không có dữ liệu chuỗi thời gian 12 giờ cho Cell này.</p>
            ) : (
              <div className="ttb-chart-canvas">
                <ResponsiveContainer width="100%" height={155}>
                  <LineChart data={chartData} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: "#94a3b8", fontSize: 10 }}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fill: "#94a3b8", fontSize: 10 }}
                      domain={selectedMetric === "cssr" ? ["auto", 100] : [0, "auto"]}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#0f172a",
                        border: "1px solid #38bdf8",
                        borderRadius: "6px",
                        fontSize: "11.5px",
                        color: "#f8fafc",
                        boxShadow: "0 6px 18px rgba(2, 6, 23, 0.75)",
                      }}
                      labelStyle={{
                        color: "#38bdf8",
                        fontWeight: 700,
                        marginBottom: "2px",
                      }}
                      itemStyle={{
                        color: "#f8fafc",
                        fontWeight: 600,
                      }}
                      formatter={(val) => [`${val}%`, metricInfo.code]}
                    />
                    <ReferenceLine
                      y={thresholdValue}
                      stroke="#f59e0b"
                      strokeDasharray="4 4"
                      label={{
                        value: `Ngưỡng ${thresholdValue}%`,
                        position: "insideTopRight",
                        fill: "#fbbf24",
                        fontSize: 10,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="history"
                      name="Lịch sử 12h"
                      stroke="#38bdf8"
                      strokeWidth={2}
                      dot={{ r: 2 }}
                      connectNulls={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="forecast"
                      name="Dự báo T+1h..T+3h"
                      stroke="#ef4444"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export default TimeToBreachCard;