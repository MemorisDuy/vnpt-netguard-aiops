// ==============================================================================
// COMPONENT: DOMINO FLOW LAYER - TUẦN 7, TÍNH NĂNG #1
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Dự án: VNPT NetGuard AIOps
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA)
// API và dữ liệu không gian: Ngọc Lân
//
// CHỨC NĂNG:
// - Trực quan hóa nguy cơ quá tải lan truyền giữa các Cell.
// - Phân loại mức độ ảnh hưởng theo impact_score.
// - Hiển thị đường lan truyền và mũi tên chỉ hướng.
// - Cập nhật hình học mũi tên khi thay đổi mức zoom.
// - Hiển thị Tooltip giải thích nghiệp vụ bằng tiếng Việt.
// - Đồng bộ dữ liệu với bộ lọc Cell hiện tại của bản đồ.
//
// LƯU Ý TÍCH HỢP:
// - Component tiếp nhận dữ liệu thông qua props flows.
// - Chưa gọi trực tiếp API do API Domino chưa được tích hợp vào main.
// - Không thay đổi SectorFanLayer, SovereigntyLayer và các lớp bản đồ khác.
// ==============================================================================

import { useMemo, useState } from "react";

import {
  Polyline,
  Polygon,
  Tooltip,
  Pane,
  useMap,
  useMapEvents,
} from "react-leaflet";

// ==============================================================================
// 1. KHAI BÁO HẰNG SỐ VÀ CẤU HÌNH DOMINO
// ==============================================================================

// Màu sắc biểu thị mức độ ảnh hưởng theo thiết kế Tuần 7.
const DOMINO_COLORS = {
  HIGH: "#ff3b5c",
  MEDIUM: "#f59e0b",
};

// Ngưỡng phân loại nguy cơ lan truyền.
const DOMINO_THRESHOLDS = {
  HIGH: 0.75,
  MEDIUM: 0.4,
};

// Cấu hình hình học mũi tên theo đơn vị pixel.
const ARROW_CONFIG = {
  MIN_LINE_LENGTH: 18,
  MAX_ARROW_LENGTH: 13,
  POSITION_RATIO: 0.75,
  WIDTH_RATIO: 0.45,
};

// Phụ trách: Võ Ngọc Quý - Web GIS Engineer.
// Tuần 7: Điều chỉnh thứ tự hiển thị lớp Domino.
// Đặt Domino trên vùng suy giảm để nhận sự kiện hover.
// Vẫn nằm dưới Marker và Tooltip mặc định của Leaflet.
const DOMINO_PANE_NAME = "domino-flow-pane";
const DOMINO_PANE_Z_INDEX = 410;

// Mảng mặc định dùng chung, tránh tạo mảng mới không cần thiết.
const EMPTY_ARRAY = [];

// ==============================================================================
// 2. CÁC HÀM HỖ TRỢ CHUẨN HÓA DỮ LIỆU
// ==============================================================================

/**
 * Chuẩn hóa tên Cell.
 * Loại bỏ khoảng trắng thừa và chuyển về chữ in hoa
 * để đồng bộ với bộ lọc Cell trên bản đồ.
 */
function normalizeCellName(value) {
  return String(value ?? "").trim().toUpperCase();
}

/**
 * Chuyển đổi dữ liệu thành số hợp lệ.
 * Không chuyển null, undefined hoặc chuỗi rỗng thành số 0.
 */
function toValidNumber(value) {
  if (
    value == null ||
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

/**
 * Kiểm tra tọa độ địa lý.
 * Leaflet sử dụng thứ tự tọa độ [latitude, longitude].
 */
function normalizePosition(position) {
  if (!Array.isArray(position) || position.length < 2) {
    return null;
  }

  const lat = toValidNumber(position[0]);
  const lng = toValidNumber(position[1]);

  // Kiểm tra giới hạn tọa độ địa lý hợp lệ.
  if (
    lat === null ||
    lng === null ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }

  return [lat, lng];
}

/**
 * Phân loại mức độ ảnh hưởng theo impact_score.
 *
 * HIGH:   impact_score >= 0.75
 * MEDIUM: impact_score >= 0.40 và nhỏ hơn 0.75
 *
 * Các luồng dưới 0.40 tạm thời không hiển thị
 * nhằm hạn chế gây rối bản đồ.
 */
function getImpactLevel(score) {
  if (score >= DOMINO_THRESHOLDS.HIGH) {
    return "HIGH";
  }

  if (score >= DOMINO_THRESHOLDS.MEDIUM) {
    return "MEDIUM";
  }

  return null;
}

/**
 * Định dạng thông số số học trong Tooltip.
 * Không hiển thị NaN hoặc undefined cho người dùng.
 */
function formatNumber(value, unit = "", digits = 1) {
  const number = toValidNumber(value);

  if (number === null) {
    return "Chưa có dữ liệu";
  }

  return `${number.toFixed(digits)}${unit}`;
}

/**
 * Định dạng phần trăm thay đổi tải dự kiến.
 * Ví dụ: 15.5 thành +15.5%.
 */
function formatLoadDelta(value) {
  const number = toValidNumber(value);

  if (number === null) {
    return "Chưa có dữ liệu";
  }

  const sign = number > 0 ? "+" : "";

  return `${sign}${number.toFixed(1)}%`;
}

// ==============================================================================
// 3. CHUẨN HÓA VÀ KIỂM TRA DỮ LIỆU LUỒNG DOMINO
// ==============================================================================

/**
 * Chuẩn hóa một luồng Domino trước khi đưa lên bản đồ.
 *
 * Dữ liệu đầu vào dựa trên cấu trúc API của Ngọc Lân:
 * - source_cell, target_cell
 * - source_node, target_node
 * - source_lat, source_lng
 * - target_lat, target_lng
 * - positions
 * - distance_m
 * - azimuth_diff_deg
 * - impact_score
 * - predicted_load_delta_pct
 */
function normalizeFlow(flow) {
  // Loại bỏ dữ liệu không đúng cấu trúc.
  if (!flow || typeof flow !== "object") {
    return null;
  }

  // Chuẩn hóa tên Cell nguồn và Cell đích.
  const sourceCell = normalizeCellName(
    flow.source_cell ?? flow.source?.cell_name
  );

  const targetCell = normalizeCellName(
    flow.target_cell ?? flow.target?.cell_name
  );

  // Không hiển thị luồng thiếu tên Cell
  // hoặc luồng tự lan truyền đến chính Cell đó.
  if (!sourceCell || !targetCell || sourceCell === targetCell) {
    return null;
  }

  // Kiểm tra điểm ảnh hưởng.
  const impactScore = toValidNumber(flow.impact_score);

  // Điểm ảnh hưởng phải nằm trong khoảng từ 0 đến 1.
  if (
    impactScore === null ||
    impactScore < 0 ||
    impactScore > 1
  ) {
    return null;
  }

  // Xác định mức độ nguy cơ.
  const impactLevel = getImpactLevel(impactScore);

  // Không hiển thị các luồng dưới ngưỡng quy định.
  if (!impactLevel) {
    return null;
  }

  // Ưu tiên positions đã được chuẩn hóa từ API.
  // Nếu positions không hợp lệ, sử dụng tọa độ riêng.
  const sourcePosition =
    normalizePosition(flow.positions?.[0]) ??
    normalizePosition([
      flow.source_lat,
      flow.source_lng,
    ]);

  const targetPosition =
    normalizePosition(flow.positions?.[1]) ??
    normalizePosition([
      flow.target_lat,
      flow.target_lng,
    ]);

  // Loại bỏ luồng có tọa độ không hợp lệ.
  if (!sourcePosition || !targetPosition) {
    return null;
  }

  // Không vẽ đường lan truyền có hai tọa độ trùng nhau.
  if (
    sourcePosition[0] === targetPosition[0] &&
    sourcePosition[1] === targetPosition[1]
  ) {
    return null;
  }

  // Trả về dữ liệu đã chuẩn hóa để sử dụng trong Leaflet.
  return {
    ...flow,

    id: String(
      flow.id ?? `${sourceCell}__TO__${targetCell}`
    ),

    sourceCell,
    targetCell,
    impactScore,
    impactLevel,

    color: DOMINO_COLORS[impactLevel],

    positions: [
      sourcePosition,
      targetPosition,
    ],
  };
}

// ==============================================================================
// 4. TÍNH TOÁN HÌNH HỌC MŨI TÊN LAN TRUYỀN
// ==============================================================================

/**
 * Tính toán ba đỉnh của mũi tên chỉ hướng.
 *
 * Sử dụng map.project() và map.unproject() tại cùng mức zoom
 * để duy trì kích thước mũi tên theo pixel.
 *
 * Tham số zoom được sử dụng trực tiếp trong hàm,
 * bảo đảm dependency của useMemo hợp lệ.
 */
function createArrowPositions(map, positions, zoom) {
  // Chuyển tọa độ địa lý sang tọa độ pixel.
  const start = map.project(positions[0], zoom);
  const end = map.project(positions[1], zoom);

  // Tính vector từ Cell nguồn đến Cell đích.
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  // Tính chiều dài đường lan truyền theo pixel.
  const length = Math.hypot(dx, dy);

  // Không vẽ mũi tên khi đường quá ngắn trên màn hình.
  // Đường Polyline vẫn được giữ nguyên.
  if (
    !Number.isFinite(length) ||
    length < ARROW_CONFIG.MIN_LINE_LENGTH
  ) {
    return [];
  }

  // Chuẩn hóa vector hướng.
  const ux = dx / length;
  const uy = dy / length;

  // Đặt đầu mũi tên tại 75% chiều dài đường lan truyền.
  // Tránh che trực tiếp lên Cell đích.
  const tipX =
    start.x + dx * ARROW_CONFIG.POSITION_RATIO;

  const tipY =
    start.y + dy * ARROW_CONFIG.POSITION_RATIO;

  // Tính kích thước mũi tên.
  const arrowLength = Math.min(
    ARROW_CONFIG.MAX_ARROW_LENGTH,
    length * 0.25
  );

  const arrowWidth =
    arrowLength * ARROW_CONFIG.WIDTH_RATIO;

  // Xác định tâm đáy của mũi tên.
  const baseX = tipX - ux * arrowLength;
  const baseY = tipY - uy * arrowLength;

  // Chuyển đỉnh mũi tên về tọa độ địa lý.
  const tip = map.unproject(
    [tipX, tipY],
    zoom
  );

  // Chuyển góc trái về tọa độ địa lý.
  const left = map.unproject(
    [
      baseX - uy * arrowWidth,
      baseY + ux * arrowWidth,
    ],
    zoom
  );

  // Chuyển góc phải về tọa độ địa lý.
  const right = map.unproject(
    [
      baseX + uy * arrowWidth,
      baseY - ux * arrowWidth,
    ],
    zoom
  );

  // Trả về ba đỉnh để vẽ Polygon hình mũi tên.
  return [
    [tip.lat, tip.lng],
    [left.lat, left.lng],
    [right.lat, right.lng],
  ];
}

// ==============================================================================
// 5. HÀM XÂY DỰNG NỘI DUNG GIẢI THÍCH NGHIỆP VỤ
// ==============================================================================

/**
 * Xây dựng nội dung cảnh báo bằng tiếng Việt.
 * Giúp người vận hành hiểu ý nghĩa của luồng Domino.
 */
function getFlowDescription(flow) {
  const sourceName =
    flow.source_node ||
    flow.source?.node_name ||
    flow.sourceCell;

  const targetName =
    flow.target_node ||
    flow.target?.node_name ||
    flow.targetCell;

  const loadDelta = toValidNumber(
    flow.predicted_load_delta_pct
  );

  const description =
    `Nguy cơ quá tải từ trạm ${sourceName} ` +
    `tràn sang trạm ${targetName}`;

  // Xử lý trường hợp chưa có dữ liệu dự báo tải.
  if (loadDelta === null) {
    return (
      `${description}. ` +
      "Chưa có dữ liệu dự báo thay đổi tải."
    );
  }

  // Trường hợp tải dự kiến tăng.
  if (loadDelta > 0) {
    return (
      `${description} ` +
      `(dự kiến tăng ${formatLoadDelta(loadDelta)} tải).`
    );
  }

  // Trường hợp tải dự kiến giảm.
  if (loadDelta < 0) {
    return (
      `${description} ` +
      `(dự kiến giảm ${Math.abs(loadDelta).toFixed(1)}% tải).`
    );
  }

  // Trường hợp tải dự kiến không thay đổi.
  return (
    `${description}. ` +
    "Tải dự kiến không thay đổi."
  );
}

// ==============================================================================
// 6. COMPONENT HIỂN THỊ MỘT LUỒNG DOMINO
// ==============================================================================

/**
 * Hiển thị một luồng lan truyền gồm:
 * - Đường Polyline nét đứt.
 * - Mũi tên chỉ hướng nguồn đến đích.
 * - Tooltip thông tin nghiệp vụ.
 *
 * Mức zoom được truyền từ component cha để tránh đăng ký
 * sự kiện zoom riêng cho từng luồng Domino.
 */
function DominoFlowItem({ flow, zoom }) {
  const map = useMap();

  // Tính lại hình học mũi tên khi tọa độ
  // hoặc mức zoom của bản đồ thay đổi.
  const arrowPositions = useMemo(
    () => createArrowPositions(
      map,
      flow.positions,
      zoom
    ),
    [map, flow.positions, zoom]
  );

  // Nhãn nguy cơ hiển thị bằng tiếng Việt.
  const impactLabel =
    flow.impactLevel === "HIGH"
      ? "Nguy cơ lan truyền cao"
      : "Nguy cơ lan truyền trung bình";

  // Nội dung giải thích nghiệp vụ.
  const description = getFlowDescription(flow);

  return (
    <>
      {/* Đường nét đứt biểu diễn luồng lan truyền nguy cơ. */}
      <Polyline
        positions={flow.positions}
        pathOptions={{
          className: "domino-flow-line",
          color: flow.color,
          weight: flow.impactLevel === "HIGH" ? 4 : 3,
          opacity: 0.9,
          dashArray: "10 8",
          lineCap: "round",
          bubblingMouseEvents: false,
        }}
      >
        {/* Tooltip Domino - Võ Ngọc Quý.
    Tự chọn hướng hiển thị trái/phải theo vị trí chuột.
    Chỉ xuất hiện khi rê chuột lên đường lan truyền. */}
<Tooltip
  pane="tooltipPane"
  sticky={true}
  permanent={false}
  direction="auto"
  offset={[0, 0]}
  opacity={1}
  interactive={false}
  className="domino-flow-tooltip"
>
          <div className="domino-tooltip-content">

            {/* Tiêu đề mức độ nguy cơ. */}
            <div
              className="domino-tooltip-title"
              style={{ color: flow.color }}
            >
              {impactLabel}
            </div>

            {/* Thông tin Cell nguồn và Cell đích. */}
            <div className="domino-tooltip-route">
              <strong>{flow.sourceCell}</strong>
              {" đến "}
              <strong>{flow.targetCell}</strong>
            </div>

            {/* Bảng thông số nghiệp vụ Domino. */}
            <div className="domino-tooltip-grid">

              {/* Khoảng cách giữa hai Cell. */}
              <div>
                <span>Khoảng cách</span>

                <strong>
                  {formatNumber(
                    flow.distance_m ??
                    flow.distance_meters,
                    " m",
                    0
                  )}
                </strong>
              </div>

              {/* Điểm ảnh hưởng của luồng Domino. */}
              <div>
                <span>Điểm ảnh hưởng</span>

                <strong>
                  {formatNumber(
                    flow.impactScore,
                    "/1",
                    2
                  )}
                </strong>
              </div>

              {/* Chênh lệch hướng phủ sóng. */}
              <div>
                <span>Chênh lệch Azimuth</span>

                <strong>
                  {formatNumber(
                    flow.azimuth_diff_deg,
                    "°",
                    1
                  )}
                </strong>
              </div>

              {/* Phần trăm thay đổi tải dự kiến. */}
              <div>
                <span>Thay đổi tải dự kiến</span>

                <strong>
                  {formatLoadDelta(
                    flow.predicted_load_delta_pct
                  )}
                </strong>
              </div>

            </div>

            {/* Giải thích ý nghĩa cảnh báo cho người vận hành. */}
            <div className="domino-tooltip-description">
              {description}
            </div>

          </div>
        </Tooltip>
      </Polyline>

      {/* Mũi tên chỉ hướng từ Cell nguồn sang Cell đích. */}
      {arrowPositions.length === 3 && (
        <Polygon
          positions={arrowPositions}
          interactive={false}
          pathOptions={{
            className: "domino-flow-arrow",
            color: flow.color,
            fillColor: flow.color,
            fillOpacity: 1,
            opacity: 1,
            weight: 1,
          }}
        />
      )}
    </>
  );
}

// ==============================================================================
// 7. COMPONENT DOMINO FLOW LAYER CHÍNH
// ==============================================================================

/**
 * Quản lý toàn bộ lớp hiển thị Domino.
 *
 * Props:
 * - visible: Trạng thái bật hoặc tắt lớp Domino.
 * - flows: Danh sách luồng Domino từ nguồn dữ liệu.
 * - stations: Danh sách Cell thuộc bộ lọc bản đồ hiện tại.
 */
export default function DominoFlowLayer({
  visible = false,
  flows = EMPTY_ARRAY,
  stations = EMPTY_ARRAY,

  // Tuần 7 - Tiếp nhận bộ lọc từ MapContainer.
  // Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).
  selectedProvince = "ALL",
  selectedRisk = "ALL",
  selectedRuleGroup = "ALL",
  searchTerm = "",
}) {
  const map = useMap();

  // Lưu mức zoom hiện tại của bản đồ.
  const [zoom, setZoom] = useState(
    () => map.getZoom()
  );

  // Chỉ đăng ký một sự kiện zoom cho toàn bộ lớp Domino.
  // Các luồng con sử dụng chung mức zoom này.
  useMapEvents({
    zoomend: (event) => {
      setZoom(event.target.getZoom());
    },
  });

  // Chuẩn hóa và lọc dữ liệu trước khi hiển thị.
  const validFlows = useMemo(() => {
    // Không xử lý dữ liệu khi lớp đang tắt.
    if (!visible) {
      return [];
    }

    // Kiểm tra cấu trúc dữ liệu đầu vào.
    if (
      !Array.isArray(flows) ||
      !Array.isArray(stations)
    ) {
      return [];
    }

    // Tạo tập hợp tên Cell đang hiển thị trên bản đồ.
    const stationKeys = new Set(
      stations
        .map((station) =>
          normalizeCellName(station?.cell_name)
        )
        .filter(Boolean)
    ); 
    
    // Sử dụng Map để loại bỏ các luồng trùng lặp.
    const uniqueFlows = new Map();

    flows.forEach((item) => {
      // Chuẩn hóa từng luồng Domino.
      const flow = normalizeFlow(item);

      if (!flow) {
        return;
      }

      // Tuần 7 - Điều chỉnh nghiệp vụ Domino.
    // Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).
    // Chỉ yêu cầu Cell nguồn thuộc bộ lọc hiện tại.
    // Cell đích có thể là Cell hàng xóm ngoài danh sách
    // đang giám sát, sử dụng tọa độ do API cung cấp.
// Tuần 7 - Đồng bộ bộ lọc Domino theo tỉnh và Cell.
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).

// Lấy mã tỉnh của Cell nguồn từ dữ liệu API gốc.
const sourceProvinceCode = String(
  item.source_province_code ??
  item.source?.province_code ??
  ""
).trim().toUpperCase();

// Kiểm tra bộ lọc tỉnh hiện tại.
const provinceCode = String(
  selectedProvince
).trim().toUpperCase();

if (
  provinceCode !== "ALL" &&
  sourceProvinceCode !== provinceCode
) {
  return;
}

// Kiểm tra người dùng có đang lọc Cell hay không.
const hasCellFilters =
  selectedRisk !== "ALL" ||
  selectedRuleGroup !== "ALL" ||
  searchTerm.trim() !== "";

// Khi có bộ lọc Cell, chỉ hiển thị Domino
// có Cell nguồn thuộc danh sách đã lọc.
if (
  hasCellFilters &&
  !stationKeys.has(flow.sourceCell)
) {
  return;
}

      // Khóa phân biệt luồng theo hướng nguồn đến đích.
      const key =
        `${flow.sourceCell}__TO__${flow.targetCell}`;

      const existingFlow = uniqueFlows.get(key);

      // Nếu trùng luồng, ưu tiên điểm ảnh hưởng cao hơn.
      if (
        !existingFlow ||
        flow.impactScore > existingFlow.impactScore
      ) {
        uniqueFlows.set(key, flow);
      }
    });

    // Sắp xếp luồng trung bình trước, nguy cơ cao sau.
    // Mục đích: ưu tiên hiển thị luồng nguy cơ cao.
    return [...uniqueFlows.values()].sort(
      (a, b) => a.impactScore - b.impactScore
    );
  }, [
  visible,
  flows,
  stations,
  selectedProvince,
  selectedRisk,
  selectedRuleGroup,
  searchTerm,
]);
// Không render nếu lớp đang tắt hoặc không có luồng hợp lệ.
if (!visible || validFlows.length === 0) {
  return null;
}

  return (
    // Pane riêng của Domino nằm dưới overlay mặc định.
    // Hạn chế che khuất Cell, Sector và các lớp hiện có.
    <Pane
      name={DOMINO_PANE_NAME}
      style={{
        zIndex: DOMINO_PANE_Z_INDEX,
      }}
    >
      {validFlows.map((flow) => (
        <DominoFlowItem
          key={`${flow.sourceCell}__TO__${flow.targetCell}`}
          flow={flow}
          zoom={zoom}
        />
      ))}
    </Pane>
  );
}

// ==============================================================================
// KẾT THÚC COMPONENT DOMINO FLOW LAYER
// Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA)
// ==============================================================================
