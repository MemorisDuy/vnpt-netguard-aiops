
// ==============================================================================
// COMPONENT: SON TRANSFER LAYER - TRỰC QUAN HÓA PHƯƠNG ÁN SAN TẢI (#9)
// Đề tài N3.2: VNPT NetGuard AIOps
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA)
// ==============================================================================

import { useState } from "react";

import {
  Pane,
  Polyline,
  Polygon,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";

import { extractSonOffloadArrowForMap } from "../../services/api";

const SON_COLOR = "#10b981";

// Kiểm tra tọa độ Leaflet [latitude, longitude] trước khi vẽ.
function validPosition(position) {
  if (
    !Array.isArray(position) ||
    position.length !== 2 ||
    position.some((value) => value == null || value === "")
  ) {
    return false;
  }

  const [lat, lng] = position.map(Number);

  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

// ==============================================================================
// HÀM HỖ TRỢ: TẠO MŨI TÊN CHỈ HƯỚNG SAN TẢI
// Tính toán theo pixel để giữ kích thước khi thay đổi mức zoom.
// ==============================================================================
function createArrow(map, positions, zoom) {
  const start = map.project(positions[0], zoom);
  const end = map.project(positions[1], zoom);

  const dx = end.x - start.x;
  const dy = end.y - start.y;

  const length = Math.hypot(dx, dy);

  if (!Number.isFinite(length) || length < 8) {
    return [];
  }

  const ux = dx / length;
  const uy = dy / length;

  const size = Math.min(15, length * 0.3);

  const tipX = start.x + dx * 0.75;
  const tipY = start.y + dy * 0.75;

  const baseX = tipX - ux * size;
  const baseY = tipY - uy * size;

  const halfWidth = size * 0.48;

  return [
    [tipX, tipY],
    [baseX - uy * halfWidth, baseY + ux * halfWidth],
    [baseX + uy * halfWidth, baseY - ux * halfWidth],
  ].map((point) => {
    const latLng = map.unproject(point, zoom);

    return [latLng.lat, latLng.lng];
  });
}

// Định dạng giá trị KPI trong Tooltip.
function formatValue(value, unit = "%") {
  if (
    value == null ||
    value === "" ||
    !Number.isFinite(Number(value))
  ) {
    return "Chưa có";
  }

  return `${Number(value).toFixed(1)}${unit}`;
}

// ==============================================================================
// COMPONENT CHÍNH: HIỂN THỊ TIA SAN TẢI SON
// Chỉ hiển thị phương án được Sidebar chọn.
// Không trực tiếp điều khiển hoặc thay đổi thiết bị mạng.
// ==============================================================================
export default function SonTransferLayer({ plan = null }) {
  const map = useMap();

  const [zoom, setZoom] = useState(() => map.getZoom());

  useMapEvents({
    zoomend: (event) => setZoom(event.target.getZoom()),
  });

  // Chuẩn hóa dữ liệu SON từ API của nhóm.
  const flow = extractSonOffloadArrowForMap(plan);

  // Không vẽ nếu phương án hoặc tọa độ không hợp lệ.
  if (
    !flow ||
    !flow.source_cell ||
    !flow.target_cell ||
    flow.source_cell === flow.target_cell ||
    !Array.isArray(flow.positions) ||
    flow.positions.length !== 2 ||
    !flow.positions.every(validPosition) ||
    !Number.isFinite(Number(flow.offload_pct)) ||
    Number(flow.offload_pct) <= 0
  ) {
    return null;
  }

  const positions = flow.positions.map(
    (point) => point.map(Number)
  );

  // Không vẽ nếu Cell nguồn và Cell đích trùng vị trí.
  if (
    positions[0].every(
      (value, index) => value === positions[1][index]
    )
  ) {
    return null;
  }

  // Tạo mũi tên chỉ hướng từ Cell nguồn đến Cell đích.
  const arrow = createArrow(map, positions, zoom);

  return (
    <Pane
      name="son-transfer-pane"
      style={{ zIndex: 425 }}
    >
      {/* Tia san tải màu xanh ngọc, nét đứt chuyển động. */}
      <Polyline
        positions={positions}
        pathOptions={{
          className: "son-transfer-line",
          color: SON_COLOR,
          weight: 4,
          opacity: 0.95,
          dashArray: "10 8",
          lineCap: "round",
          bubblingMouseEvents: false,
        }}
      >
        {/* Tooltip tiếng Việt hiển thị thông tin san tải. */}
        <Tooltip
          sticky
          direction="auto"
          className="son-transfer-tooltip"
        >
          <div className="son-tooltip-content">
            <strong className="son-tooltip-title">
              Phương án san tải SON
            </strong>

            <div>
              {flow.source_cell} đến {flow.target_cell}
            </div>

            <div>
              Tải nguồn:{" "}
              {formatValue(flow.before?.source_load_pct)}
              {" đến "}
              {formatValue(flow.after?.source_load_pct)}
            </div>

            <div>
              Tải đích:{" "}
              {formatValue(flow.before?.target_load_pct)}
              {" đến "}
              {formatValue(flow.after?.target_load_pct)}
            </div>

            <div>
              Tỷ lệ dịch chuyển:{" "}
              {formatValue(flow.offload_pct)}
            </div>

            <div>
              Lưu lượng chuyển:{" "}
              {formatValue(flow.transfer_gb, " GB")}
            </div>

            <small>
              Phương án đề xuất, chưa áp dụng trên mạng thật.
            </small>
          </div>
        </Tooltip>
      </Polyline>

      {/* Mũi tên chỉ hướng san tải. */}
      {arrow.length === 3 && (
        <Polygon
          positions={arrow}
          interactive={false}
          pathOptions={{
            color: SON_COLOR,
            fillColor: SON_COLOR,
            fillOpacity: 1,
            weight: 1,
          }}
        />
      )}
    </Pane>
  );
}
