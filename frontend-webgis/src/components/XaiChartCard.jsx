// ==============================================================================
// COMPONENT: BIEU DO GIAI THICH QUYET DINH AI - EXPLAINABLE AI (#2b - RECHARTS)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Minh Trường (UI Dashboard) - Dong bo xai_explainer.py (Luong Tam Nhu)
// ==============================================================================

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import * as apiService from "../services/api";
import "./XaiChartCard.css";

// Ham tinh % dong gop tung KPI khop 100% cong thuc xai_explainer.py cua Luong Tam Nhu (du phong Offline)
function buildLocalXaiExplanation(station) {
  if (!station) return null;

  const cellName = String(station.cell_name || station.station_code || "UNKNOWN").trim();
  const cssr = Math.max(0, Math.min(100, Number(station.cssr ?? 98)));
  const drop = Math.max(
    0,
    Math.min(100, Number(station.service_drop_all ?? station.packet_loss_rate ?? 1))
  );
  const load = Math.max(0, Number(station.traffic_percent_hour ?? 55));
  const a1Group = String(station.a1_rule_group || "NORMAL").trim();
  const a4Count = Array.isArray(station.a4_flags) ? station.a4_flags.length : 0;

  const cssrGap = Math.max(0, 98.5 - cssr);
  const cssrMag = Math.max(1, cssr < 97 ? cssrGap * 5 : (cssr - 96) * 1.8);
  const cssrDir = cssr < 97 ? "risk_up" : "risk_down";

  const dropMag = Math.max(1, drop > 2.5 ? drop * 4.2 : (3 - drop) * 1.5);
  const dropDir = drop > 2.5 ? "risk_up" : "risk_down";

  const loadMag = Math.max(1, load >= 70 ? (load - 65) * 0.7 : (75 - load) * 0.3);
  const loadDir = load >= 70 ? "risk_up" : "risk_down";

  const ruleActive = a4Count > 0 || a1Group === "A1_rule_vh" || a1Group === "A1_rule_kt";
  const ruleMag = Math.max(
    1,
    ruleActive ? a4Count * 6 + (a1Group !== "NORMAL" ? 8 : 0) : 2.5
  );
  const ruleDir = ruleActive ? "risk_up" : "risk_down";

  const rawItems = [
    { feature: "cssr", shortLabel: "CSSR", label_vn: "Tỷ lệ kết nối thành công (CSSR)", value: Number(cssr.toFixed(2)), mag: cssrMag, direction: cssrDir },
    { feature: "service_drop_all", shortLabel: "Drop", label_vn: "Tỷ lệ rớt mạng (Service Drop)", value: Number(drop.toFixed(2)), mag: dropMag, direction: dropDir },
    { feature: "traffic_percent_hour", shortLabel: "Tải %", label_vn: "Tải lưu lượng giờ cao điểm (%)", value: Number(load.toFixed(1)), mag: loadMag, direction: loadDir },
    { feature: "a4_rule_signals", shortLabel: "A1/A4", label_vn: "Cờ bất thường Tầng 1/2 (A1/A4)", value: a4Count, mag: ruleMag, direction: ruleDir },
  ];

  const totalMag = rawItems.reduce((sum, item) => sum + item.mag, 0) || 1;
  const contributions = rawItems.map((item) => ({
    feature: item.feature,
    shortLabel: item.shortLabel,
    label_vn: item.label_vn,
    value: item.value,
    impact_pct: Number(((item.mag / totalMag) * 100).toFixed(1)),
    direction: item.direction,
  }));

  // Can chinh lam tron de tong dung 100.0%
  const diff = Number(
    (100 - contributions.reduce((sum, c) => sum + c.impact_pct, 0)).toFixed(1)
  );
  if (diff !== 0 && contributions.length > 0) {
    let maxIdx = 0;
    contributions.forEach((c, idx) => {
      if (c.impact_pct > contributions[maxIdx].impact_pct) maxIdx = idx;
    });
    contributions[maxIdx].impact_pct = Number(
      (contributions[maxIdx].impact_pct + diff).toFixed(1)
    );
  }

  contributions.sort((a, b) => b.impact_pct - a.impact_pct);

  const rawScore =
    15 + cssrGap * 6 + drop * 5 + Math.max(0, load - 65) * 0.4 + (ruleActive ? 15 : 0);
  const aiRiskScore = Number(
    Math.max(5, Math.min(99, Number(station.risk_score ?? rawScore))).toFixed(1)
  );

  const topUp = contributions.find((c) => c.direction === "risk_up");
  const summaryVn = topUp
    ? `Cell ${cellName} có điểm rủi ro ${aiRiskScore}/100; yếu tố kéo rủi ro cao nhất là ${topUp.label_vn} (${topUp.impact_pct}%).`
    : `Cell ${cellName} vận hành ổn định (điểm rủi ro ${aiRiskScore}/100), các KPI chính đều nằm trong vùng an toàn.`;

  return {
    cell_name: cellName,
    ai_risk_score: aiRiskScore,
    summary_vn: summaryVn,
    contributions,
  };
}

function getShortLabel(feature, fallbackLabel) {
  if (feature === "cssr") return "CSSR";
  if (feature === "service_drop_all") return "Drop";
  if (feature === "traffic_percent_hour") return "Tải %";
  if (feature === "a4_rule_signals") return "A1/A4";
  return String(fallbackLabel || feature).slice(0, 8);
}

function XaiChartCard({ station = null }) {
  const [remoteXai, setRemoteXai] = useState(null);
  const [loading, setLoading] = useState(false);

  const localXai = useMemo(() => buildLocalXaiExplanation(station), [station]);

  // Tu dong goi API giai thich XAI neu services/api.js da cung cap
  useEffect(() => {
    let isCancelled = false;
    const timer = setTimeout(async () => {
      if (!station) {
        if (!isCancelled) {
          setRemoteXai(null);
          setLoading(false);
        }
        return;
      }

      const xaiFn = apiService.getXaiExplain || apiService.fetchXaiExplain;
      if (typeof xaiFn !== "function") {
        if (!isCancelled) {
          setRemoteXai(null);
          setLoading(false);
        }
        return;
      }

      try {
        if (!isCancelled) setLoading(true);
        const res = await xaiFn(station);
        const data = res?.data || res;
        if (!isCancelled && data && Array.isArray(data.contributions)) {
          setRemoteXai(data);
        } else if (!isCancelled) {
          setRemoteXai(null);
        }
      } catch {
        if (!isCancelled) setRemoteXai(null);
      } finally {
        if (!isCancelled) setLoading(false);
      }
    }, 0);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [station]);

  const xai = remoteXai || localXai;
  if (!xai) return null;

  const chartRows = (Array.isArray(xai.contributions) ? xai.contributions : []).map(
    (item) => ({
      ...item,
      shortLabel: item.shortLabel || getShortLabel(item.feature, item.label_vn),
    })
  );

  return (
    <section className="xai-card">
      <div className="xai-header">
        <div>
          <div className="xai-kicker">GIẢI THÍCH NGUYÊN NHÂN RỦI RO (XAI)</div>
          <h4 className="xai-title">Tỷ trọng % đóng góp từng KPI vào rủi ro</h4>
          <div className="inline-plain-hint">
            <b>Giải thích:</b> Cho biết yếu tố nào (Tải %, Lỗi A1/A4, CSSR, Service Drop) làm trạm dễ sập. <b>Cột Đỏ</b> = Kéo rủi ro tăng lên; <b>Cột Xanh</b> = Giúp mạng ổn định. Nhìn cột đỏ dài nhất để biết cần san tải hay sửa sóng.
          </div>
        </div>
        <span className="xai-score-badge">{xai.ai_risk_score}/100</span>
      </div>

      {loading ? (
        <p className="xai-loading">Đang phân tích tỷ trọng đóng góp KPI (XAI)...</p>
      ) : (
        <>
          <p className="xai-summary">{xai.summary_vn}</p>

          <div className="xai-chart-canvas">
            <ResponsiveContainer width="100%" height={150}>
              <BarChart
                data={chartRows}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
              >
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  domain={[0, 100]}
                  tick={{ fill: "#94a3b8", fontSize: 10 }}
                  unit="%"
                />
                <YAxis
                  type="category"
                  dataKey="shortLabel"
                  width={48}
                  tick={{ fill: "#e2e8f0", fontSize: 10 }}
                />
                <Tooltip
                  cursor={{ fill: "rgba(56, 189, 248, 0.12)" }}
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
                  formatter={(val, _name, props) => [
                    `${val}% (${props?.payload?.direction === "risk_up" ? "Tăng rủi ro" : "Ổn định"})`,
                    props?.payload?.label_vn || "Đóng góp",
                  ]}
                />
                <Bar dataKey="impact_pct" radius={[0, 4, 4, 0]} barSize={16}>
                  {chartRows.map((entry, idx) => (
                    <Cell
                      key={entry.feature || idx}
                      fill={entry.direction === "risk_up" ? "#ef4444" : "#22c55e"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="xai-legend-row">
            <span className="xai-legend-item">
              <i className="xai-dot dot-up" /> Kéo rủi ro tăng
            </span>
            <span className="xai-legend-item">
              <i className="xai-dot dot-down" /> Giữ mạng ổn định
            </span>
          </div>
        </>
      )}
    </section>
  );
}

export default XaiChartCard;