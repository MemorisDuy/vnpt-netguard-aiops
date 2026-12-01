# Thiết kế Truy vấn Không gian PostGIS Tầng 3 và Cầu nối API Web GIS

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả chi tiết thiết kế kỹ thuật cho **Tầng 3 (Phân tích Không gian Địa lý PostGIS)** trong hệ thống **VNPT NetGuard AIOps** và tầng cầu nối dịch vụ **Axios (`frontend-webgis/src/services/api.js`)** bàn giao cho giao diện Sidebar và Bản đồ Web GIS.

Trong kiến trúc xử lý 3 tầng theo quy chuẩn vận hành mạng 4G LTE của VNPT NET:
1. **Tầng 1 (A1 - Phát hiện suy giảm và phân nhóm điều hành)**: Xác định Cell bất thường (`Cell_Critical`) và gán nhóm xử lý `A1_rule_vh` (Phòng Vận hành) hoặc `A1_rule_kt` (Phòng Kỹ thuật).
2. **Tầng 2 (A4 - Chẩn đoán nguyên nhân gốc rễ)**: Gắn mảng cờ `a4_flags` (`TEXT[]`) từ 7 quy tắc báo hiệu RRC, S1, E-RAB và Handover trong khung giờ cao điểm 06:00-22:00.
3. **Tầng 3 (Spatial GIS - Gom cụm khu vực suy giảm và quét lân cận PostGIS)**: Chuyển đổi dữ liệu lỗi cấp Cell đơn lẻ sang cấp **Khu vực suy giảm chất lượng mạng** trên không gian địa lý, đồng thời cung cấp công cụ quét Cell 4G lân cận theo khoảng cách thực tế (mét) để kiểm tra ảnh hưởng chuyển vùng Handover và điều phối kỹ sư hiện trường gần nhất.

Phạm vi dữ liệu hiện tại đồng bộ trên bảng `network_cells` (mô hình 1 Trạm eNodeB - 3 Cell `11, 12, 13`) phủ 4 tỉnh miền Nam: Cần Thơ (`CTO`), Bến Tre (`BTE`), An Giang (`AGG`) và TP. Hồ Chí Minh (`HCM`), gồm 9 Cell chuẩn mẫu VNPT NET và 24 Cell mô phỏng (trong đó hai trạm `SIM-01` và `SIM-02` tại Cần Thơ cách nhau xấp xỉ 0,96 km phục vụ kiểm chứng gom cụm đa trạm).

---

## 2. Chuẩn hóa Hệ quy chiếu Không gian và Quy ước Trục tọa độ

### 2.1. Lưu trữ hình học và Chỉ mục không gian
- Toàn bộ điểm tọa độ trạm (`stations.geom`) và Cell 4G (`network_cells.geom`) sử dụng kiểu `GEOMETRY(Point, 4326)` theo hệ quy chiếu toàn cầu **WGS 84 (EPSG:4326)**.
- Trigger tự động (`trg_update_station_geom`, `trg_update_network_cell_geom`) luôn cập nhật cột `geom` ngay khi thêm hoặc sửa `longitude`, `latitude` bằng `ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)`.
- Hai chỉ mục không gian `GIST` (`idx_stations_geom`, `idx_network_cells_geom`) kết hợp chỉ mục thuộc tính (`idx_network_cells_province_code`, `idx_network_cells_a1_group`) đảm bảo tốc độ truy vấn bán kính và gom cụm ổn định khi mở rộng số lượng Cell.
- Trong mọi câu lệnh SQL của `spatialController.js`, cột hình học được bọc bằng `COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))` nhằm phòng ngừa trường hợp bản ghi nạp trực tiếp chưa kích hoạt trigger.

### 2.2. Phân tách kiểu `GEOMETRY` và `GEOGRAPHY` trong truy vấn
- **Kiểu `GEOMETRY` (đơn vị độ trên EPSG:4326)**: Dùng cho `ST_AsGeoJSON`, `ST_Intersects`, `ST_MakeEnvelope` (lọc khung nhìn `bbox`) và `ST_ClusterDBSCAN` (quy đổi tham số bán kính mét sang độ bằng công thức `radius_meters / 111320.0`).
- **Kiểu `GEOGRAPHY` (đơn vị mét trên mặt cầu Trái Đất)**: Dùng cho `ST_DWithin(geom::geography, point::geography, radius_meters)` và `ST_Distance(geom::geography, point::geography)` để đo khoảng cách thực tế theo mét chính xác tuyệt đối, không bị sai lệch theo vĩ độ.

### 2.3. Quy ước đảo trục tọa độ giữa PostGIS / GeoJSON và Leaflet
- **Backend PostGIS và chuẩn GeoJSON (RFC 7946)**: Bắt buộc theo trục tọa độ Đề-các `(X, Y)` tương ứng `[longitude, latitude]`.
- **Frontend React-Leaflet**: Component `<Circle />`, `<CircleMarker />` và `map.flyTo()` sử dụng thứ tự địa lý `[latitude, longitude]`.
- Toàn bộ thao tác tách `const [lng, lat] = feature.geometry.coordinates` và đảo sang `position: [lat, lng]` được tập trung tại tầng dịch vụ `frontend-webgis/src/services/api.js` (`extractStationCoordinates`, `extractHeatmapCoordinates`, `extractClusterZonesForMap`) để các component giao diện không lặp lại logic xử lý trục tọa độ.

---

## 3. Thiết kế Chi tiết các API Không gian PostGIS (`backend-service`)

Các tuyến đường không gian được đăng ký tập trung tại `backend-service/routes/spatialRoutes.js` dưới tiền tố `/api/spatial` và xử lý tại `backend-service/controllers/spatialController.js`.

| Phương thức và Endpoint | Hàm xử lý | Chức năng chính |
|---|---|---|
| `GET /api/spatial/degraded-clusters` (alias `/clusters-geojson`, `/vnpt-clusters`, `/clusters`) | `getDegradedClustersGeoJSON` | Gom cụm các Cell suy giảm gần nhau thành GeoJSON Khu vực suy giảm kèm tọa độ tâm, bán kính và danh sách Cell lỗi bên trong |
| `GET /api/spatial/nearby-cells` | `getNearbyCells` | Quét các Cell 4G xung quanh tâm sự cố trong bán kính mét (sắp xếp từ gần đến xa) bằng `ST_DWithin` và `ST_Distance` |
| `GET /api/spatial/cells-geojson` (alias `/vnpt-cells`) | `getVnptCellsGeoJSON` | Xuất GeoJSON chi tiết từng Cell 4G theo mô hình 1 Trạm - 3 Cell có lọc theo tỉnh, nhóm A1, mã trạm |
| `GET /api/spatial/stations-geojson` | `getStationsGeoJSON` | Xuất GeoJSON bảng `stations` truyền thống kèm lọc `risk_level`, `area`, `search`, `is_anomaly`, `bbox` |

---

### 3.1. API Gom cụm Khu vực suy giảm (`GET /api/spatial/degraded-clusters`)

#### Luồng truy vấn PostGIS (CTE 2 bước)
1. **CTE `filtered_cells`**: Lọc các bản ghi Cell từ bảng `network_cells` thỏa điều kiện suy giảm mặc định `(c.is_anomaly = TRUE OR c.a1_rule_group IN ('A1_rule_vh', 'A1_rule_kt'))` và các bộ lọc động sử dụng Parameterized Query (`$1, $2, ...`) để chống SQL Injection:
   - Lọc nhóm A1: `UPPER(c.a1_rule_group) = UPPER($n)`.
   - Lọc tỉnh / mã tỉnh 3 ký tự: `UPPER(c.province_code) = $n OR UPPER(RIGHT(c.cell_name, 3)) = $n OR c.province ILIKE $m`.
   - Lọc cờ nguyên nhân gốc Tầng 2 trong cột mảng `TEXT[]`: `$n = ANY(c.a4_flags)`.
2. **CTE `clustered_cells`**:
   - Phân cụm mật độ không gian: `ST_ClusterDBSCAN(fc.cell_geom, $1 / 111320.0, 1) OVER () AS cluster_id`.
   - Đếm mật độ Cell lỗi lân cận theo mét: `SELECT COUNT(*)::int FROM filtered_cells nb WHERE ST_DWithin(fc.cell_geom::geography, nb.cell_geom::geography, $1)`.
   - Chuyển hình học từng Cell sang JSON: `ST_AsGeoJSON(fc.cell_geom)::json AS geometry`.

#### Chuẩn hóa Tâm cụm, Bán kính vùng và Số lượng Cell lỗi
Sau khi gom nhóm theo `cluster_id` và áp dụng ngưỡng `min_cells`, mỗi cụm tạo thành một GeoJSON `Feature` với:
- **Tọa độ tâm cụm**: Tính trung bình cộng tọa độ các Cell lỗi trong cụm và trả rõ ở cả `geometry.coordinates: [center_lng, center_lat]` lẫn 4 trường thuộc tính `center_lat`, `center_lng` (và alias tương thích ngược `center_latitude`, `center_longitude`).
- **Bán kính vùng phủ (`radius_meters`)**: Tính khoảng cách Haversine lớn nhất từ tâm cụm tới Cell xa nhất (`max_spread_meters`), sau đó cộng vùng đệm bao phủ (`max_spread_meters + 450m`) và cân đối với `radius` đầu vào để vòng tròn `<Circle />` trên bản đồ luôn bao trọn toàn bộ các Cell suy giảm trong cụm.
- **Số lượng Cell lỗi trong cụm**: Cung cấp rõ `degraded_cell_count`, `error_cell_count`, `cell_count`, tách chi tiết `vh_cell_count` (Nhóm Vận hành) và `kt_cell_count` (Nhóm Kỹ thuật).
- **Cảnh báo liên đới và Khuyến nghị**: Tổng hợp mảng `a4_root_causes`, tự động bật `neighbor_handover_issue = true` khi xuất hiện `A4_hoprepfailure` hoặc `A4_hoexefailure`, kèm mảng `cells` chứa chi tiết từng Cell lỗi bên trong cụm.

#### Tham số truy vấn hỗ trợ
- `radius`: Bán kính gom cụm tính bằng mét, mặc định `3000` (phải lớn hơn `0`).
- `min_cells` (hoặc `minPoints`): Số Cell lỗi tối thiểu tạo thành 1 cụm, mặc định `1` (truyền `2` để chỉ lấy các điểm nóng đa Cell).
- `province_code` / `province` / `area`: Lọc theo mã tỉnh (`CTO`, `BTE`, `AGG`, `HCM`) hoặc tên tỉnh/trạm.
- `a1_rule_group` / `group`: Lọc theo `A1_rule_vh`, `A1_rule_kt`, `NORMAL` hoặc `ALL`.
- `a4_flag`: Lọc cụm chứa cờ A4 cụ thể (ví dụ `A4_rrcfailure`, `A4_hoprepfailure`).

#### Cấu trúc phản hồi mẫu
```json
{
  "status": "success",
  "clustering_params": {
    "algorithm": "PostGIS ST_ClusterDBSCAN + ST_DWithin",
    "radius_meters": 3000,
    "min_cells": 1
  },
  "total_clusters": 4,
  "total_degraded_cells": 12,
  "data": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "id": 1,
        "geometry": {
          "type": "Point",
          "coordinates": [105.748, 10.049]
        },
        "properties": {
          "cluster_id": 1,
          "cluster_code": "CLUSTER_CTO_01",
          "province": "CAN THO",
          "province_code": "CTO",
          "center_lat": 10.049,
          "center_lng": 105.748,
          "radius_meters": 1200,
          "max_spread_meters": 495.2,
          "cluster_type": "MULTI_CELL_HOTSPOT",
          "cell_count": 4,
          "degraded_cell_count": 4,
          "error_cell_count": 4,
          "vh_cell_count": 3,
          "kt_cell_count": 1,
          "dominant_rule_group": "A1_rule_vh",
          "neighbor_handover_issue": false,
          "a4_root_causes": ["A4_rrcfailure", "A4_erabrelabnormal", "A4_rrcincrease"],
          "cells": []
        }
      }
    ]
  }
}
```

---

### 3.2. API Quét Cell 4G lân cận quanh tâm sự cố (`GET /api/spatial/nearby-cells`)

#### Bài toán nghiệp vụ
Khi một Cell gặp sự cố (đặc biệt khi xuất hiện cờ Tầng 2 `A4_hoprepfailure` hoặc `A4_hoexefailure` báo hiệu chuyển giao sang Cell lân cận kém), kỹ sư điều hành NOC cần lập tức:
1. Kiểm tra danh sách các Cell 4G bao quanh tọa độ sự cố trong bán kính cấu hình (mặc định 3.000 mét) để xác định Cell kế cận đang bình thường (đủ điều kiện tiếp nhận tải Handover) hay cũng đang suy giảm.
2. Xác định chính xác khoảng cách từ tâm sự cố tới từng trạm/Cell theo thứ tự từ gần đến xa nhằm điều phối kỹ sư hiện trường gần nhất.

#### Câu truy vấn PostGIS cốt lõi
```sql
SELECT
    c.*,
    ROUND(
        ST_Distance(
            COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))::geography,
            ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
        )::numeric,
        1
    ) AS distance_meters,
    ST_AsGeoJSON(
        COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))
    )::json AS geometry
FROM network_cells c
WHERE ST_DWithin(
    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))::geography,
    ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
    $3
)
ORDER BY distance_meters ASC, c.id ASC
LIMIT $4;
```
Trong đó `$1 = lng`, `$2 = lat`, `$3 = radius` (mét).

#### Tham số và Quy tắc xác thực đầu vào
| Tham số | Bắt buộc | Mặc định | Quy tắc kiểm tra hợp lệ (HTTP 400 nếu sai) |
|---|---|---|---|
| `lat` | Có | - | Số thực trong khoảng `[-90, 90]` |
| `lng` | Có | - | Số thực trong khoảng `[-180, 180]` |
| `radius` | Không | `3000` | Số thực dương, trong khoảng `(0, 500000]` mét |
| `exclude_cell` | Không | rỗng | Loại trừ mã Cell gốc khỏi kết quả lân cận (so sánh không phân biệt hoa thường) |
| `only_anomaly` | Không | `false` | Chỉ nhận `true` hoặc `false` |
| `a1_rule_group` | Không | `ALL` | Nhận `ALL`, `A1_rule_vh`, `A1_rule_kt`, `NORMAL` |
| `limit` | Không | `50` | Số nguyên dương, tối đa `200` |

#### Cấu trúc phản hồi
- `center_point`: `{ center_lat, center_lng, latitude, longitude }`.
- `radius_meters`, `total_found`, `filters`.
- `summary`: Tổng hợp nhanh `total_cells`, `anomaly_cells`, `normal_cells`, `vh_alert_cells`, `kt_alert_cells`, `handover_issue_cells`, `nearest_cell`, `nearest_healthy_cell` (Cell ổn định gần nhất có thể tiếp nhận san tải Handover) và `dispatch_recommendation`.
- `data`: Mảng Cell sắp xếp theo `distance_meters` tăng dần, mỗi phần tử gồm `distance_meters`, `distance_km`, `position: [lat, lng]`, các KPI Tầng 1, `a4_flags`, `a4_diagnoses`, `has_handover_issue`, `handover_candidate`.
- `geojson`: Đối tượng `FeatureCollection` tương ứng để vẽ nhanh lên lớp bản đồ.

---

### 3.3. Lọc khung nhìn bản đồ (`bbox`) trên `GET /api/spatial/stations-geojson`
Khi Frontend truyền `?bbox=minLng,minLat,maxLng,maxLat`, Backend dựng khung hình chữ nhật không gian bằng `ST_MakeEnvelope($1, $2, $3, $4, 4326)` và lọc các đối tượng nằm trong khung nhìn bằng `ST_Intersects(geom, envelope)`, giảm tải dữ liệu truyền qua mạng khi người vận hành phóng to vào từng tỉnh.

---

## 4. Thiết kế Tầng cầu nối Dịch vụ Frontend (`frontend-webgis/src/services/api.js`)

Tất cả lời gọi HTTP từ giao diện React tới Backend (cổng `5000`) đi qua Axios instance `apiClient` (timeout 10 giây, hỗ trợ biến môi trường `VITE_API_BASE_URL` và bộ chuẩn hóa tham số `normalizeFilterParams`).

### 4.1. Bốn hàm dịch vụ mới bàn giao ở Đợt 2 - Tuần 5

| Tên hàm xuất (Export) | Endpoint gọi tới | Tham số đầu vào | Dữ liệu trả về và Mục đích sử dụng |
|---|---|---|---|
| `predictVnptCellRisk(cellOrKpi, history12h)` | `POST /api/analytics/predict-cell` | Object Cell (chứa `cell_name`, `traffic_gb`, `cssr`, `service_drop_all`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`) và mảng `history_12h` tùy chọn | Kết quả dự báo AI Gateway (`data_source`, `prediction.risk_probability`, `prediction.a1_rule_group`, `prediction.department`, `prediction.recommendation`) cho nút Dự báo AI trên Popup và Sidebar |
| `getCellKpiHistory(cellNameOrObj, hours = 12)` | `GET /api/analytics/cell-history/:cellName?hours=12` | Chuỗi `cellName` (ví dụ `SIM-01-11-SMA`) hoặc object Cell, cùng số giờ `hours` (1-72) | Chuỗi bản ghi KPI theo thứ tự thời gian tăng dần để vẽ biểu đồ xu hướng 12 giờ trên Sidebar/Panel chi tiết |
| `getA4BreakdownStats(params = {})` | `GET /api/stats/a4-breakdown` | Bộ lọc tùy chọn `{ province_code, node_name, a1_rule_group }` | Bảng phân rã tần suất 7 cờ nguyên nhân gốc Tầng 2 (A4) từ module thống kê của Võ Anh Thao phục vụ biểu đồ/bảng thống kê NOC |
| `getNearbyVnptCells(latOrOptions, lng, radius = 3000, options = {})` | `GET /api/spatial/nearby-cells` | Tọa độ `(lat, lng, radius, options)` hoặc object `{ lat, lng, radius, exclude_cell, only_anomaly, limit }` | Danh sách Cell 4G lân cận sắp xếp theo `distance_meters ASC` kèm `summary.nearest_healthy_cell` và `dispatch_recommendation` |

### 4.2. Các hàm dịch vụ không gian cụm suy giảm hiện hữu đã chuẩn hóa
- `getDegradedClustersGeoJSON(params)` và `getDegradedClustersWithMeta(params)`: Gọi `GET /api/spatial/clusters-geojson`.
- `extractClusterZonesForMap(clusterGeoJSON)`: Đảm bảo mỗi vùng cụm trả ra đầy đủ `center_lat`, `center_lng`, `position: [center_lat, center_lng]`, `radius_meters`, `degraded_cell_count`, `cell_count` và danh sách `cells` có `position` riêng.
- `getVnptClusterMapData(params)`: Gọi một lần trả về trọn gói `{ geojson, clusters, degradedCells, heatmapPoints, summary, clusteringParams }`.
- `getVnptCellsGeoJSON(params)`, `getVnptCellHealth()`, `getCellErrorStats(params)`, `getNetworkSummary()`, `getVnptDashboardOverview(params)`.

---

## 5. Bàn giao Tích hợp Đợt 3 và Kế hoạch Kiểm thử

### 5.1. Hướng dẫn tiếp nhận cho Đợt 3
1. **Minh Trường (`frontend-webgis/src/components/Sidebar.jsx` và UI Dashboard)**:
   - Import `getCellKpiHistory`, `getA4BreakdownStats`, `getNearbyVnptCells`, `predictVnptCellRisk` từ `../services/api`.
   - Khi người vận hành chọn một Cell lỗi trên Sidebar: gọi `getCellKpiHistory(cell.cell_name, 12)` để vẽ biểu đồ xu hướng 12 giờ, gọi `getNearbyVnptCells(cell.latitude, cell.longitude, 3000, { exclude_cell: cell.cell_name })` để hiển thị bảng Cell lân cận hỗ trợ điều phối kỹ sư, và gọi `getA4BreakdownStats({ province_code })` cho bảng phân rã nguyên nhân gốc A4.
2. **Võ Ngọc Quý (`frontend-webgis/src/components/Map/MapContainer.jsx` và `HeatmapLayer.jsx`)**:
   - Import `getVnptClusterMapData`, `getNearbyVnptCells`, `predictVnptCellRisk` từ `../../services/api`.
   - Vẽ lớp vùng cụm suy giảm bằng `<Circle center={[cluster.center_lat, cluster.center_lng]} radius={cluster.radius_meters} />` kèm nhãn hiển thị `cluster.degraded_cell_count` Cell lỗi.
   - Trên Popup của từng Cell, gắn nút Dự báo AI gọi `predictVnptCellRisk(station)` và nút Quét lân cận 3 km gọi `getNearbyVnptCells(...)` để tô nổi các Cell lân cận theo khoảng cách tăng dần.

### 5.2. Tiêu chí kiểm thử xác nhận
- **Xác thực đầu vào (`HTTP 400`)**:
  - `GET /api/spatial/nearby-cells` thiếu `lat`/`lng`, tọa độ ngoài miền `[-90, 90]` / `[-180, 180]`, `radius <= 0` hoặc `only_anomaly` sai kiểu boolean.
  - `GET /api/spatial/degraded-clusters` với `radius <= 0`, `min_cells < 1` hoặc `a1_rule_group` không hợp lệ.
- **Kiểm thử tích hợp End-to-End**:
  - Xác nhận `/api/spatial/degraded-clusters` gom đúng cụm `SIM-01` và `SIM-02` tại Cần Thơ (cách nhau khoảng 0,96 km) khi `radius = 3000`, trả đầy đủ `center_lat`, `center_lng`, `radius_meters`, `degraded_cell_count` và danh sách `cells`.
  - Xác nhận `/api/spatial/nearby-cells?lat=10.045&lng=105.746&radius=3000` trả đúng thứ tự khoảng cách `distance_meters` tăng dần, xác định đúng `nearest_healthy_cell` và `dispatch_recommendation`.
  - Xác nhận cả 4 hàm trong `frontend-webgis/src/services/api.js` (`predictVnptCellRisk`, `getCellKpiHistory`, `getA4BreakdownStats`, `getNearbyVnptCells`) gửi đúng phương thức HTTP, đường dẫn, tham số và phân tích kết quả thành công.
  - Xác nhận bộ kiểm thử tự động nền tảng `node backend-service/test_api.js` đạt 100% không hồi quy.
