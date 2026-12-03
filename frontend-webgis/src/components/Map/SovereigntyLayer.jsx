
// ============================================================
// COMPONENT: SOVEREIGNTY LAYER - LỚP GHI CHÚ CHỦ QUYỀN
// Đề tài N3.2: Hệ thống dự báo suy giảm chất lượng mạng
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer)
// ============================================================

import { Circle, CircleMarker, Tooltip } from "react-leaflet";

// Danh sách địa danh chủ quyền biển đảo Việt Nam (bắt buộc hiển thị rõ ràng)
const SOVEREIGNTY_LOCATIONS = [
  {
    id: "hoang-sa",
    name: "Quần đảo Hoàng Sa (Đà Nẵng - Việt Nam)",
    position: [16.5, 112.0],
    maskRadius: 190000,
  },
  {
    id: "truong-sa",
    name: "Quần đảo Trường Sa (Khánh Hòa - Việt Nam)",
    position: [9.9, 114.0],
    maskRadius: 270000,
  },
  {
    id: "bien-dong",
    name: "BIỂN ĐÔNG",
    position: [13.0, 112.5],
    maskRadius: 180000,
  },
  {
    id: "phu-quoc",
    name: "Đảo Phú Quốc (Việt Nam)",
    position: [10.25, 103.96],
    maskRadius: 0,
  },
  {
    id: "con-dao",
    name: "Côn Đảo (Việt Nam)",
    position: [8.68, 106.61],
    maskRadius: 0,
  },
];

// Component hiển thị lớp chủ quyền Việt Nam & che sạch chữ nước ngoài trên nền Biển Đông
function SovereigntyLayer({ darkMap = true }) {
  // Màu hòa tan đúng màu nước biển OpenStreetMap (tối Cyber-Blue / sáng chuẩn OSM)
  const seaMaskColor = darkMap ? "#0e2d44" : "#aad3df";

  return (
    <>
      {/* 1. Lớp che hòa màu nước biển: ẩn hoàn toàn chữ nước ngoài ở Hoàng Sa, Trường Sa, Biển Đông */}
      {SOVEREIGNTY_LOCATIONS.filter((loc) => loc.maskRadius > 0).map((loc) => (
        <Circle
          key={`mask-${loc.id}`}
          center={loc.position}
          radius={loc.maskRadius}
          interactive={false}
          pathOptions={{
            stroke: false,
            fillColor: seaMaskColor,
            fillOpacity: 1,
          }}
        />
      ))}

      {/* 2. Chấm đảo & nhãn chủ quyền Việt Nam nổi bật ở trên cùng */}
      {SOVEREIGNTY_LOCATIONS.map((location) => (
        <CircleMarker
          key={location.id}
          center={location.position}
          radius={location.id === "bien-dong" ? 0 : 5}
          pathOptions={{
            color: "#ffffff",
            fillColor: "#ea580c",
            fillOpacity: 1,
            weight: 2,
          }}
        >
          <Tooltip
            permanent
            direction="top"
            offset={[0, -8]}
            opacity={1}
            className="sovereignty-label"
          >
            {location.name}
          </Tooltip>
        </CircleMarker>
      ))}
    </>
  );
}

export default SovereigntyLayer;
