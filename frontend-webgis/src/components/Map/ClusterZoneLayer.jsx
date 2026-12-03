// ==============================================================================
// COMPONENT: CLUSTER ZONE LAYER - LỚP KHOANH VÙNG SUY GIẢM TẦNG 3
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Ngọc Quý (Web GIS Engineer & QA)
// Nhiệm vụ: Tuần 5
// ==============================================================================

import { Circle, Tooltip } from "react-leaflet";

// 1. Xác định màu sắc vùng suy giảm theo mức độ nguy cơ
function getClusterColor(risk) {
  const key = String(risk || "HIGH").toUpperCase();

  if (key === "MEDIUM") {
    return "#f59e0b";
  }

  return "#ef4444";
}

// 2. Component hiển thị các cụm khu vực suy giảm
function ClusterZoneLayer({
  clusters = [],
  visible = true,
  selectedCluster = null,
  onSelectCluster,
}) {
  // Không hiển thị khi người dùng tắt lớp
  // hoặc không có dữ liệu cụm suy giảm
  if (
    !visible ||
    !Array.isArray(clusters) ||
    clusters.length === 0
  ) {
    return null;
  }

  return (
    <>
      {clusters.map((cluster, index) => {
        // 3. Lấy tọa độ tâm cụm từ dữ liệu API
        const rawLat =
          cluster.position?.[0] ??
          cluster.center_lat ??
          cluster.latitude;

        const rawLng =
          cluster.position?.[1] ??
          cluster.center_lng ??
          cluster.longitude;

        // Kiểm tra dữ liệu tọa độ bị thiếu
        if (
          rawLat == null ||
          rawLng == null ||
          rawLat === "" ||
          rawLng === ""
        ) {
          return null;
        }

        const lat = Number(rawLat);
        const lng = Number(rawLng);

        // Kiểm tra tính hợp lệ của tọa độ
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          lat < -90 ||
          lat > 90 ||
          lng < -180 ||
          lng > 180
        ) {
          return null;
        }

        // 4. Xác định mức độ nguy cơ và màu sắc
        const risk =
          cluster.risk_level || cluster.risk || "HIGH";

        const color = getClusterColor(risk);

        // 5. Lấy bán kính khoanh vùng từ API
        const radius = Number(cluster.radius_meters);

        const safeRadius =
          Number.isFinite(radius) && radius > 0
            ? radius
            : 1500;

        // 6. Lấy số lượng Cell bị ảnh hưởng
        const rawCount =
          cluster.degraded_cell_count ??
          cluster.error_cell_count ??
          cluster.cell_count ??
          cluster.cells?.length;

        const cellCount =
          rawCount != null &&
          Number.isFinite(Number(rawCount)) &&
          Number(rawCount) >= 0
            ? Number(rawCount)
            : "Chưa rõ";

        // 7. Kiểm tra cụm đang được lựa chọn
        const clusterId =
          cluster.id ?? cluster.cluster_id;

        const selectedId =
          selectedCluster?.id ??
          selectedCluster?.cluster_id;

        const isSelected =
          clusterId != null &&
          selectedId != null &&
          String(clusterId) === String(selectedId);

        // 8. Vẽ vòng khoanh vùng suy giảm
        return (
          <Circle
            key={`cluster-${clusterId ?? index}`}
            center={[lat, lng]}
            radius={safeRadius}
            pathOptions={{
              color: color,
              fillColor: color,
              fillOpacity: isSelected ? 0.22 : 0.08,
              weight: isSelected ? 4 : 2.5,
              opacity: 0.95,
              dashArray: "8 6",
              bubblingMouseEvents: false,
            }}
            eventHandlers={{
              click: () => {
                // Đồng bộ cụm đang chọn với App và Sidebar
                if (onSelectCluster) {
                  onSelectCluster(cluster);
                }
              },
            }}
          >
            {/* 9. Nhãn hiển thị khi rê chuột vào vùng cụm (tránh che phủ bản đồ) */}
            <Tooltip
              sticky
              direction="top"
              opacity={0.96}
              className="cluster-zone-label"
            >
              <div>
                <strong>
                  {cluster.name || "Khu vực suy giảm"}
                </strong>

                <div>
                  {cellCount} Cell bị ảnh hưởng
                </div>
              </div>
            </Tooltip>
          </Circle>
        );
      })}
    </>
  );
}

export default ClusterZoneLayer;