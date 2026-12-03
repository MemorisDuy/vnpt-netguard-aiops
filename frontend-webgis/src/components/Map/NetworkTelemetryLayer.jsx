// ==============================================================================
// COMPONENT: NETWORK TELEMETRY LAYER - ĐƯỜNG TRUYỀN CÁP QUANG & SÓNG 4G LTE
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Hiệu ứng luồng dữ liệu cáp quang liên tỉnh và sóng radar cảnh báo 60fps
// ==============================================================================

import { useMemo } from "react";
import { Polyline, CircleMarker } from "react-leaflet";

// Tuyến trục cáp quang xương sống VNPT NET 2 (TP.HCM Core <-> Bến Tre <-> Cần Thơ <-> An Giang)
const BACKBONE_LINKS = [
  {
    id: "fiber-hcm-bte",
    from: [10.7769, 106.7009], // TP.HCM Core
    to: [10.2433, 106.3755],   // Bến Tre
  },
  {
    id: "fiber-bte-cto",
    from: [10.2433, 106.3755], // Bến Tre
    to: [10.0452, 105.7469],   // Cần Thơ
  },
  {
    id: "fiber-cto-agg",
    from: [10.0452, 105.7469], // Cần Thơ
    to: [10.386, 105.4352],    // An Giang
  },
  {
    id: "fiber-hcm-cto",
    from: [10.7769, 106.7009], // Tuyến dự phòng cao tốc HCM <-> Cần Thơ
    to: [10.0452, 105.7469],
  },
];

// Tạo đường cong nhẹ (quadratic bezier) giữa 2 điểm tọa độ để tuyến cáp nhìn 3D mềm mại
function buildCurvedPath(from, to, bend = 0.08, steps = 18) {
  const [lat1, lng1] = from;
  const [lat2, lng2] = to;
  const midLat = (lat1 + lat2) / 2;
  const midLng = (lng1 + lng2) / 2;
  const dLat = lat2 - lat1;
  const dLng = lng2 - lng1;

  // Điểm điều khiển lệch vuông góc tạo độ cong vòm 3D
  const ctrlLat = midLat - dLng * bend;
  const ctrlLng = midLng + dLat * bend;

  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const inv = 1 - t;
    const lat = inv * inv * lat1 + 2 * inv * t * ctrlLat + t * t * lat2;
    const lng = inv * inv * lng1 + 2 * inv * t * ctrlLng + t * t * lng2;
    points.push([lat, lng]);
  }
  return points;
}

function NetworkTelemetryLayer({ stations = [], visible = true }) {
  // Các tuyến cáp quang trục chính có độ cong 3D
  const backboneCurves = useMemo(
    () =>
      BACKBONE_LINKS.map((link, idx) => ({
        id: link.id,
        positions: buildCurvedPath(link.from, link.to, idx % 2 === 0 ? 0.14 : -0.11),
      })),
    []
  );

  // Lọc tối đa 10 điểm lỗi đại diện (mỗi trạm lỗi 1 vòng sóng radar để mượt 60fps, không rối)
  const radarNodes = useMemo(() => {
    const seen = new Set();
    const list = [];
    stations.forEach((s) => {
      const rule = String(s.a1_rule_group || "").toLowerCase();
      if (rule !== "a1_rule_vh" && rule !== "a1_rule_kt") return;
      const nodeKey = s.node_name || s.station_code || s.cell_name;
      if (seen.has(nodeKey)) return;
      const lat = Number(s.latitude);
      const lng = Number(s.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      seen.add(nodeKey);
      list.push({
        id: `radar-${nodeKey}`,
        lat,
        lng,
        isVh: rule === "a1_rule_vh",
      });
    });
    return list;
  }, [stations]);

  if (!visible) return null;

  return (
    <>
      {/* 1. Lớp nền phát sáng (glow) của tuyến trục cáp quang */}
      {backboneCurves.map((curve) => (
        <Polyline
          key={`${curve.id}-glow`}
          positions={curve.positions}
          interactive={false}
          pathOptions={{
            color: "#38bdf8",
            weight: 5,
            opacity: 0.18,
            className: "fiber-backbone-glow",
          }}
        />
      ))}

      {/* 2. Lớp luồng gói tin chạy động trên tuyến cáp quang */}
      {backboneCurves.map((curve) => (
        <Polyline
          key={`${curve.id}-flow`}
          positions={curve.positions}
          interactive={false}
          pathOptions={{
            color: "#7dd3fc",
            weight: 2,
            opacity: 0.85,
            dashArray: "10 14",
            className: "fiber-data-flow",
          }}
        />
      ))}

      {/* 3. Vòng sóng radar 4G LTE phát xung tại các trạm đang suy giảm */}
      {radarNodes.map((node) => (
        <CircleMarker
          key={node.id}
          center={[node.lat, node.lng]}
          radius={16}
          interactive={false}
          pathOptions={{
            color: node.isVh ? "#ff3b5c" : "#ffb020",
            fillColor: node.isVh ? "#ff3b5c" : "#ffb020",
            fillOpacity: 0.08,
            weight: 2,
            opacity: 0.85,
            className: node.isVh ? "radar-wave-ring radar-vh" : "radar-wave-ring radar-kt",
          }}
        />
      ))}
    </>
  );
}

export default NetworkTelemetryLayer;
