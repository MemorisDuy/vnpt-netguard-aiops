# Thiết kế Truy vấn Không gian PostGIS Tầng 3, Quạt Phủ sóng và Cầu nối API Web GIS

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả chi tiết thiết kế kỹ thuật cho **Tầng 3 (Phân tích Không gian Địa lý PostGIS)** trong hệ thống **VNPT NetGuard AIOps**, bao gồm:
- Các truy vấn PostGIS đang vận hành: gom cụm khu vực suy giảm (`degraded-clusters`), quét Cell lân cận (`nearby-cells`), xuất GeoJSON trạm/Cell và **tính năng #6: sinh đa giác GeoJSON quạt phủ sóng 3 cánh (`GET /api/spatial/sectors`)**.
- Tầng cầu nối dịch vụ **Axios (`frontend-webgis/src/services/api.js`)** kèm dữ liệu dự phòng Offline (`getSectors`, `getDiagnosis`, `getPriorityRanking`) bàn giao cho giao diện Sidebar (Minh Trường) và Bản đồ Web GIS (Võ Ngọc Quý).
- Thiết kế kiến trúc và thuật toán không gian (chưa triển khai mã nguồn) cho hai tính năng nâng cao giai đoạn tiếp theo: **#1 Cảnh báo Hiệu ứng Domino lan truyền nghẽn sóng (Tuần 7)** và **#9 SON San tải sang trạm hàng xóm dư tải — so sánh Trước / Sau (Tuần 8)**.

Phạm vi dữ liệu đồng bộ trên bảng `network_cells` (lược đồ v2 trong `database/init.sql`, mô hình 1 Trạm eNodeB - 3 Cell `11, 12, 13`) gồm **33 Cell / 11 trạm eNodeB** tại 4 tỉnh/thành miền Nam: Cần Thơ (`CTO`), Bến Tre (`BTE`), An Giang (`AGG`) và TP. Hồ Chí Minh (`HCM`), bổ sung đầy đủ 5 cột vô tuyến v2: `azimuth_deg`, `beamwidth_deg` (`65` độ), `cqi_avg`, `cqi_bad_ratio` và `coverage_issue` (`COVERAGE_HOLE`, `CONGESTION`, `NONE`).

---

## 2. Chuẩn hóa Hệ quy chiếu Không gian và Quy ước Trục tọa độ

### 2.1. Lưu trữ hình học và Chỉ mục không gian
- Toàn bộ điểm tọa độ trạm (`stations.geom`) và Cell 4G (`network_cells.geom`) sử dụng kiểu `GEOMETRY(Point, 4326)` theo hệ quy chiếu toàn cầu **WGS 84 (EPSG:4326)**.
- Trigger tự động (`trg_update_station_geom`, `trg_update_network_cell_geom`) luôn cập nhật cột `geom` ngay khi thêm hoặc sửa `longitude`, `latitude` bằng `ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)`.
- Các chỉ mục `GIST` (`idx_stations_geom`, `idx_network_cells_geom`) kết hợp chỉ mục thuộc tính (`idx_network_cells_province_code`, `idx_network_cells_a1_group`, `idx_network_cells_coverage_issue`) bảo đảm tốc độ truy vấn bán kính, gom cụm và lọc vùng phủ ổn định.
- Mọi câu lệnh SQL trong `spatialController.js` đều dùng `COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))` làm lớp bảo vệ khi bản ghi được nạp trực tiếp chưa kích hoạt trigger.

### 2.2. Phân tách kiểu `GEOMETRY` và `GEOGRAPHY` trong truy vấn
- **Kiểu `GEOMETRY` (EPSG:4326)**: Dùng cho `ST_AsGeoJSON`, `ST_MakeLine`, `ST_MakePolygon`, `ST_Intersects`, `ST_MakeEnvelope` (lọc khung nhìn `bbox`) và `ST_ClusterDBSCAN` (quy đổi bán kính mét sang độ bằng `radius_meters / 111320.0`).
- **Kiểu `GEOGRAPHY` (trên mặt cầu Trái Đất, đơn vị mét và radian)**: Dùng cho `ST_DWithin`, `ST_Distance`, `ST_Project` (chiếu cung tròn quạt phủ sóng) và `ST_Azimuth` (tính góc phương vị giữa 2 trạm cho bài toán Domino) để đạt độ chính xác địa lý thực tế theo mét.

### 2.3. Quy ước đảo trục tọa độ giữa PostGIS / GeoJSON và Leaflet
- **Backend PostGIS và chuẩn GeoJSON (RFC 7946)**: Bắt buộc theo trục tọa độ Đề-các `(X, Y)` tương ứng `[longitude, latitude]`.
- **Frontend React-Leaflet**: `<Circle />`, `<CircleMarker />`, `<Polygon />` và `map.flyTo()` sử dụng thứ tự địa lý `[latitude, longitude]`.
- Toàn bộ thao tác đảo trục được tập trung tại `frontend-webgis/src/services/api.js` (`extractStationCoordinates`, `extractHeatmapCoordinates`, `extractClusterZonesForMap`, `extractSectorPolygonsForMap`) để các component giao diện không lặp lại logic xử lý hình học.

---

## 3. Thiết kế Chi tiết các API Không gian PostGIS (`backend-service`)

Các tuyến đường không gian được đăng ký tập trung tại `backend-service/routes/spatialRoutes.js` dưới tiền tố `/api/spatial` và xử lý tại `backend-service/controllers/spatialController.js`.

| Phương thức và Endpoint | Hàm xử lý | Chức năng chính |
|---|---|---|
| `GET /api/spatial/sectors` (alias `/sectors-geojson`) | `getSectorsGeoJSON` | Tính năng #6: Sinh đa giác GeoJSON hình quạt 3 cánh từ tọa độ trạm, `azimuth_deg`, `beamwidth_deg` và bán kính 500 m (`ST_Project`, `ST_MakePolygon`) |
| `GET /api/spatial/degraded-clusters` (alias `/clusters-geojson`, `/vnpt-clusters`, `/clusters`) | `getDegradedClustersGeoJSON` | Gom cụm các Cell suy giảm gần nhau thành GeoJSON Khu vực suy giảm kèm tọa độ tâm (`center_lat`, `center_lng`), bán kính (`radius_meters`) và danh sách Cell lỗi |
| `GET /api/spatial/nearby-cells` | `getNearbyCells` | Quét các Cell 4G xung quanh tâm sự cố theo bán kính mét (sắp xếp từ gần đến xa) bằng `ST_DWithin` và `ST_Distance` |
| `GET /api/spatial/cells-geojson` (alias `/vnpt-cells`) | `getVnptCellsGeoJSON` | Xuất GeoJSON chi tiết từng Cell 4G theo mô hình 1 Trạm - 3 Cell có lọc theo tỉnh, nhóm A1, mã trạm |
| `GET /api/spatial/stations-geojson` | `getStationsGeoJSON` | Xuất GeoJSON bảng `stations` truyền thống kèm lọc `risk_level`, `area`, `search`, `is_anomaly`, `bbox` |

---

### 3.1. API Gom cụm Khu vực suy giảm (`GET /api/spatial/degraded-clusters`)

#### Luồng truy vấn PostGIS (CTE 2 bước)
1. **CTE `filtered_cells`**: Lọc các bản ghi Cell từ `network_cells` thỏa điều kiện suy giảm mặc định `(c.is_anomaly = TRUE OR c.a1_rule_group IN ('A1_rule_vh', 'A1_rule_kt'))` và các bộ lọc động sử dụng Parameterized Query (`$1, $2, ...`):
   - Lọc nhóm A1: `UPPER(c.a1_rule_group) = UPPER($n)`.
   - Lọc tỉnh / mã tỉnh 3 ký tự: `UPPER(c.province_code) = $n OR UPPER(RIGHT(c.cell_name, 3)) = $n OR c.province ILIKE $m`.
   - Lọc cờ nguyên nhân gốc Tầng 2 trong cột mảng `TEXT[]`: `$n = ANY(c.a4_flags)`.
2. **CTE `clustered_cells`**:
   - Phân cụm mật độ không gian: `ST_ClusterDBSCAN(fc.cell_geom, $1 / 111320.0, 1) OVER () AS cluster_id`.
   - Đếm mật độ Cell lỗi lân cận theo mét: `SELECT COUNT(*)::int FROM filtered_cells nb WHERE ST_DWithin(fc.cell_geom::geography, nb.cell_geom::geography, $1)`.
   - Chuyển hình học sang JSON: `ST_AsGeoJSON(fc.cell_geom)::json AS geometry`.

#### Chuẩn hóa Tâm cụm, Bán kính vùng và Số lượng Cell lỗi
Mỗi cụm trả về một GeoJSON `Feature` chứa rõ:
- Tọa độ tâm cụm: `geometry.coordinates: [center_lng, center_lat]` cùng thuộc tính `center_lat`, `center_lng` (và alias `center_latitude`, `center_longitude`).
- Bán kính vùng phủ: `radius_meters` tính từ độ trải Haversine thực tế (`max_spread_meters + 450m`) kết hợp giới hạn đầu vào để vòng tròn `<Circle />` luôn bao trọn cụm Cell lỗi.
- Số lượng Cell lỗi: `degraded_cell_count`, `error_cell_count`, `cell_count`, tách chi tiết `vh_cell_count` và `kt_cell_count`, kèm cờ cảnh báo liên đới `neighbor_handover_issue` và mảng `cells`.

---

### 3.2. API Quét Cell 4G lân cận quanh tâm sự cố (`GET /api/spatial/nearby-cells`)

Dùng `ST_DWithin(cell_geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)` và `ST_Distance(...)::numeric` sắp xếp tăng dần theo `distance_meters ASC`, hỗ trợ kiểm tra lỗi chuyển vùng Handover (`A4_hoprepfailure`, `A4_hoexefailure`) sang các Cell kế cận và xác định Cell ổn định gần nhất (`summary.nearest_healthy_cell`) để điều phối kỹ sư hiện trường.

Tham số xác thực: `lat` (`[-90, 90]`), `lng` (`[-180, 180]`), `radius` (mặc định `3000` m, phạm vi `(0, 500000]`), `exclude_cell`, `only_anomaly` (`true`/`false`), `a1_rule_group`, `limit` (`1..200`).

---

### 3.3. Lọc khung nhìn bản đồ (`bbox`) trên `GET /api/spatial/stations-geojson`
Khi Frontend truyền `?bbox=minLng,minLat,maxLng,maxLat`, Backend dựng hình chữ nhật không gian bằng `ST_MakeEnvelope($1, $2, $3, $4, 4326)` và lọc đối tượng nằm trong khung nhìn bằng `ST_Intersects(geom, envelope)`.

---

### 3.4. API Quạt phủ sóng định hướng 3 cánh — Tính năng #6 (`GET /api/spatial/sectors`)

#### Bài toán nghiệp vụ
Ở quy chuẩn 1 trạm eNodeB - 3 Cell định hướng, biểu diễn trạm bằng 1 điểm tròn đơn lẻ không cho thấy hướng anten nào đang gặp sự cố và khó phân biệt giữa **Lõm sóng vật lý (`COVERAGE_HOLE`)** (tỷ lệ mẫu CQI yếu `cqi_bad_ratio >= 30%`, lưu lượng giảm) với **Nghẽn tải lưu lượng (`CONGESTION`)** (sóng CQI vẫn tốt nhưng lưu lượng tăng vọt làm sụt thông lượng). API `GET /api/spatial/sectors` dựng đa giác hình quạt cho từng Cell dựa trên góc phương vị `azimuth_deg`, góc mở `beamwidth_deg` (`65` độ) và bán kính mặc định `500 m`.

#### Thuật toán dựng hình quạt PostGIS (`ST_Project` + `ST_MakePolygon`)
1. Xác định điểm tâm trạm `bc.cell_geom` (thứ tự `seq = 0`).
2. Nội suy `13` điểm (`step = 0..12`, tạo thành `12` đoạn cung tròn mượt) chạy từ góc bắt đầu `azimuth_deg - beamwidth_deg / 2` đến góc kết thúc `azimuth_deg + beamwidth_deg / 2`.
3. Chuẩn hóa góc phương vị về đoạn `[0, 360)` bằng `MOD(MOD(angle, 360) + 360, 360)`, đổi sang radian bằng `RADIANS(...)` và chiếu điểm trên mặt cầu Trái Đất cách tâm `$1` mét (mặc định `500 m`) bằng `ST_Project(bc.cell_geom::geography, $1, RADIANS(...))::geometry`.
4. Khép kín đường bao về lại tâm trạm (`seq = 14`), nối thành `LineString` kín bằng `ST_MakeLine`, chuyển thành đa giác `Polygon` bằng `ST_MakePolygon` và xuất chuẩn GeoJSON qua `ST_AsGeoJSON(...)::json`.

```sql
ST_AsGeoJSON(
    ST_MakePolygon(
        ST_MakeLine(
            ARRAY(
                SELECT pt
                FROM (
                    SELECT 0 AS seq, bc.cell_geom AS pt
                    UNION ALL
                    SELECT
                        step + 1 AS seq,
                        ST_Project(
                            bc.cell_geom::geography,
                            $1::double precision,
                            RADIANS(
                                MOD(
                                    MOD(
                                        (bc.azimuth_deg - (bc.beamwidth_deg / 2.0)
                                         + (bc.beamwidth_deg * step / 12.0))::numeric,
                                        360
                                    ) + 360,
                                    360
                                )::double precision
                            )
                        )::geometry AS pt
                    FROM generate_series(0, 12) AS step
                    UNION ALL
                    SELECT 14 AS seq, bc.cell_geom AS pt
                ) ring_points
                ORDER BY seq ASC
            )
        )
    )
)::json AS geometry
```

#### Tham số truy vấn và Cơ chế dự phòng
| Tham số | Bắt buộc | Mặc định | Mô tả và Xác thực (HTTP 400 nếu sai) |
|---|---|---|---|
| `province` (alias `province_code`, `area`) | Không | `ALL` | Lọc theo mã tỉnh (`CTO`, `BTE`, `AGG`, `HCM`) hoặc tên tỉnh (tối đa 80 ký tự) |
| `radius` | Không | `500` | Bán kính hình quạt tính bằng mét, phải nằm trong `(0, 10000]` |
| `coverage_issue` | Không | `ALL` | Lọc `COVERAGE_HOLE`, `CONGESTION`, `NONE` hoặc `ALL` |
| `a1_rule_group` (alias `group`) | Không | `ALL` | Lọc `A1_rule_vh`, `A1_rule_kt`, `NORMAL` hoặc `ALL` |
| `node_name` | Không | rỗng | Lọc theo mã trạm eNodeB cụ thể |

Khi môi trường kiểm thử cục bộ chưa bật Docker PostgreSQL/PostGIS, controller tự động chuyển sang tập dự phòng 33 Cell v2 (`Fallback_Seed_Dataset`) sử dụng phép chiếu cầu WGS 84 tương đương `ST_Project` để bảo đảm API và bộ kiểm thử tự động `test_api.js` luôn hoạt động ổn định.

#### Thuộc tính GeoJSON của mỗi Feature quạt phủ sóng
- **Thuộc tính bắt buộc**: `cell_name`, `azimuth_deg`, `a1_rule_group`, `cqi_bad_ratio`, `coverage_issue`.
- **Thuộc tính mở rộng hỗ trợ trực quan hóa**: `node_name`, `enodeb_id`, `cell_id`, `province`, `province_code`, `latitude`, `longitude`, `beamwidth_deg`, `radius_meters`, `cqi_avg`, `coverage_issue_vn`, `coverage_color`, `sector_color`, `cssr`, `service_drop_all`, `traffic_gb`, `user_dl_avg_thput`, `a4_flags`, `is_anomaly`.

---

## 4. Thiết kế Tầng cầu nối Dịch vụ Frontend (`frontend-webgis/src/services/api.js`)

Tất cả lời gọi HTTP từ giao diện React tới Backend (cổng `5000`) đi qua Axios instance `apiClient` (timeout 10 giây, hỗ trợ `VITE_API_BASE_URL` và hàm lọc tham số `normalizeFilterParams`).

### 4.1. Bốn hàm dịch vụ bàn giao từ Tuần 5
- `predictVnptCellRisk(cellOrKpi, history12h)` -> `POST /api/analytics/predict-cell`
- `getCellKpiHistory(cellNameOrObj, hours = 12)` -> `GET /api/analytics/cell-history/:cellName?hours=12`
- `getA4BreakdownStats(params = {})` -> `GET /api/stats/a4-breakdown`
- `getNearbyVnptCells(latOrOptions, lng, radius = 3000, options = {})` -> `GET /api/spatial/nearby-cells`

### 4.2. Ba hàm dịch vụ mới có dữ liệu dự phòng Offline (Tuần 6)

| Tên hàm xuất (Export) | Endpoint gọi tới | Người tiếp nhận (Đợt 3) | Cơ chế Dự phòng khi tắt Backend |
|---|---|---|---|
| `getSectors(provinceOrParams = {})` | `GET /api/spatial/sectors` | Võ Ngọc Quý (`SectorFanLayer.jsx`) | Tự sinh GeoJSON `FeatureCollection` đa giác quạt phủ sóng từ bộ 33 Cell v2 (`OFFLINE_VNPT_CELLS_V2`) với `data_source: "Fallback_Offline_Frontend"` và `is_fallback: true`. Kết hợp helper `extractSectorPolygonsForMap()` đảo `[lng, lat]` sang `[lat, lng]` cho `<Polygon />` |
| `getDiagnosis(cellName)` | `GET /api/diagnosis/:cellName` (dùng `encodeURIComponent`) | Minh Trường (`DiagnosisPanel`) | Giữ nguyên mã lỗi nghiệp vụ `400`, `404`, `422` khi Backend trực tuyến; khi tắt Backend hoặc lỗi kết nối/`500`, trả bảng dự phòng tĩnh đồng bộ 100% tên trường hợp đồng (`diagnosis`, `department`, `recommendation`, `reason`, `station_cells`, `complete_station_data`) |
| `getPriorityRanking(province = 'ALL', options = {})` | `GET /api/priority/ranking` | Minh Trường (Tab Ưu tiên `P1/P2/P3`) | Giữ nguyên lỗi `400` khi sai tham số `tier`/`limit`; khi tắt Backend, tính bảng xếp hạng dự phòng trên 33 Cell v2 theo đúng công thức trọng số `0.5 - 0.3 - 0.2 + 6.0` và ngưỡng `P1 >= 55`, `P2 >= 40` |

---

## 5. Bàn giao Tích hợp Đợt 3 và Kiểm thử Xác nhận Tuần 6

### 5.1. Hướng dẫn tiếp nhận cho Đợt 3
1. **Võ Ngọc Quý (`frontend-webgis/src/components/Map/SectorFanLayer.jsx` và `MapContainer.jsx`)**:
   - Import `getSectors` và `extractSectorPolygonsForMap` từ `../../services/api`.
   - Gọi `const res = await getSectors(selectedProvince)` để nhận GeoJSON quạt phủ sóng 500 m; dùng `extractSectorPolygonsForMap(res)` để vẽ `<Polygon positions={sector.positions} />` phân biệt trực quan `COVERAGE_HOLE` (tím `#7c3aed`), `CONGESTION` (vàng cam `#f59e0b`) và ổn định (xanh `#22c55e`), kèm Tooltip/Popup hiển thị `cell_name`, `azimuth_deg`, `cqi_bad_ratio`, `coverage_issue`.
2. **Minh Trường (`frontend-webgis/src/components/Sidebar.jsx` và `App.jsx`)**:
   - Import `getPriorityRanking` và `getDiagnosis` từ `../services/api`.
   - Dùng `getPriorityRanking(selectedProvince)` để hiển thị Tab xếp hạng ưu tiên cứu hỏa `P1 / P2 / P3`, điểm thiệt hại thuê bao và thời hạn SLA (`2h / 4h / 8h`).
   - Khi người vận hành chọn một Cell trên Sidebar, gọi `getDiagnosis(cell.cell_name)` hiển thị Panel chẩn đoán (`RRC / S1 / E-RAB / NONE`), đơn vị phụ trách, đề xuất `Fix từ xa` hay `Đi hiện trường`, phạm vi `affected_cells / total_cells` và lưu ý rõ khi `complete_station_data === false`.

### 5.2. Kiểm thử tự động trong `backend-service/test_api.js`
Bổ sung các ca kiểm thử cho tính năng #6 vào `backend-service/test_api.js` (giữ nguyên 100% 22 ca kiểm thử cũ):
- Kiểm tra `GET /api/spatial/sectors` trả HTTP 200, GeoJSON `FeatureCollection` gồm 33 đa giác `Polygon` khép kín (`ring[0]` trùng `ring[last]`) và đủ 5 thuộc tính `cell_name`, `azimuth_deg`, `a1_rule_group`, `cqi_bad_ratio`, `coverage_issue`.
- Kiểm tra `GET /api/spatial/sectors?province=CTO` lọc đúng 9 Cell của Cần Thơ và nhận diện đúng các Cell `COVERAGE_HOLE`.
- Kiểm tra lọc kết hợp `GET /api/spatial/sectors?province=BTE&coverage_issue=CONGESTION`.
- Kiểm tra xác thực đầu vào HTTP 400 khi `radius <= 0` hoặc `coverage_issue` không hợp lệ.

---

## 6. Thiết kế Tính năng #1: Cảnh báo Hiệu ứng Domino Lan truyền Nghẽn sóng (Kế hoạch Tuần 7 - Chưa triển khai mã nguồn)

### 6.1. Bài toán nghiệp vụ
Trong mạng vô tuyến 4G LTE đô thị, các trạm eNodeB đặt cách nhau từ `500 m` đến `2.000 m` với các cánh quạt phủ sóng giao nhau tại vùng biên (cell edge). Khi một Cell nguồn `A` bị nghẽn nặng (`CONGESTION` / `A1_rule_kt`), mất phục vụ hoặc phát sinh lỗi chuyển giao (`A4_hoprepfailure`, `A4_hoexefailure`), thuê bao tại vùng giao phủ sẽ tự động chuyển kết nối sang Cell hàng xóm `B` nằm **đối diện trực tiếp hướng quạt** của `A`. Nếu `B` đã có mức tải trung bình-cao, lưu lượng tràn sang sẽ kéo `B` sập KPI theo phản ứng dây chuyền (**Domino Effect**).

### 6.2. Điều kiện hình học PostGIS (`ST_DWithin` + Hướng quạt đối diện)
Một Cell hàng xóm `B` (khác trạm `B.node_name <> A.node_name`) được xác định là **mục tiêu chịu ảnh hưởng Domino trực tiếp** từ Cell nguồn `A` khi thỏa đồng thời 3 điều kiện không gian:

1. **Điều kiện khoảng cách địa lý (`ST_DWithin`)**:
   ```sql
   ST_DWithin(a.geom::geography, b.geom::geography, $radius_m)
   ```
   Ngưỡng mặc định đề xuất `$radius_m = 2000` m (có thể cấu hình `1000..3000` m tùy mật độ đô thị; ví dụ cặp trạm `SIM-01` và `SIM-02` tại Cần Thơ cách nhau `~991 m`, hoặc `SIM-07` và `SIM-08` tại TP.HCM cách nhau `~1.015 m`).
2. **Điều kiện tia chiếu từ `A` hướng về `B` (`ST_Azimuth`)**:
   - Góc phương vị thực từ tâm `A` đến tâm `B` (tính theo độ, chiều kim đồng hồ từ hướng Bắc):
     `bearing_AB = DEGREES(ST_Azimuth(a.geom::geography, b.geom::geography))`
   - Độ lệch góc vòng tròn giữa hướng anten của `A` và đường nối `A -> B`:
     `diff_A = ABS(MOD((a.azimuth_deg - bearing_AB + 540)::numeric, 360) - 180)`
   - Điều kiện quạt của `A` chĩa về phía `B`:
     `diff_A <= (a.beamwidth_deg / 2.0) + tolerance_deg` (với `beamwidth_deg = 65` độ và biên dung sai tia biên `tolerance_deg = 15` độ -> ngưỡng `<= 47.5` độ).
3. **Điều kiện quạt của `B` chĩa ngược đối diện về `A` (Opposing Fan Check)**:
   - Hướng ngược từ `B` về `A`: `bearing_BA = MOD((bearing_AB + 180)::numeric, 360)`.
   - Độ lệch góc vòng tròn của quạt `B`:
     `diff_B = ABS(MOD((b.azimuth_deg - bearing_BA + 540)::numeric, 360) - 180)`
   - Điều kiện hai búp sóng đối đầu nhau (trực diện vùng biên):
     `diff_B <= (b.beamwidth_deg / 2.0) + tolerance_deg`.

### 6.3. Phác thảo truy vấn SQL PostGIS dự kiến (Tuần 7)
```sql
WITH source_cell AS (
    SELECT * FROM network_cells WHERE cell_name = $1
),
neighbor_pairs AS (
    SELECT
        a.cell_name AS source_cell,
        b.cell_name AS target_cell,
        b.node_name AS target_node,
        b.azimuth_deg AS target_azimuth,
        b.traffic_gb AS target_traffic_gb,
        b.traffic_percent_hour AS target_traffic_pct,
        b.cqi_avg AS target_cqi_avg,
        b.is_anomaly AS target_is_anomaly,
        ROUND(ST_Distance(a.geom::geography, b.geom::geography)::numeric, 1) AS distance_meters,
        DEGREES(ST_Azimuth(a.geom::geography, b.geom::geography)) AS bearing_ab,
        ABS(MOD((a.azimuth_deg - DEGREES(ST_Azimuth(a.geom::geography, b.geom::geography)) + 540)::numeric, 360) - 180) AS source_angle_diff,
        ABS(MOD((b.azimuth_deg - (DEGREES(ST_Azimuth(a.geom::geography, b.geom::geography)) + 180) + 540)::numeric, 360) - 180) AS target_angle_diff
    FROM source_cell a
    JOIN network_cells b
      ON b.node_name <> a.node_name
     AND ST_DWithin(a.geom::geography, b.geom::geography, $2)
)
SELECT *
FROM neighbor_pairs
WHERE source_angle_diff <= 47.5
  AND target_angle_diff <= 47.5
ORDER BY distance_meters ASC;
```

### 6.4. Công thức đánh giá Nguy cơ Domino và Hợp đồng API dự kiến
- **Điểm nguy cơ lan truyền (`domino_risk_score`, thang `0..100`)**:
  - `proximity_factor = MAX(0, 1 - distance_meters / radius_m)` (trọng số `35%`).
  - `facing_alignment_factor = MAX(0, 1 - (source_angle_diff + target_angle_diff) / 95.0)` (trọng số `25%`).
  - `target_load_pressure = MIN(1, target_traffic_pct / 150.0)` (trọng số `25%`).
  - `handover_trigger_bonus = 15` nếu Cell nguồn có cờ `A4_hoprepfailure` hoặc `A4_hoexefailure`, ngược lại `0` (trọng số `15%`).
- **Phân mức cảnh báo Domino**:
  - `CRITICAL` (`>= 70`): Nguy cơ lan truyền nghẽn cao trong 1 giờ tới; vẽ đường mũi tên đứt đoạn đỏ từ tâm `A` sang `B` trên bản đồ.
  - `WATCH` (`45..69`): Cần theo dõi áp lực chuyển giao sang `B`.
  - `LOW` (`< 45`): Ít khả năng lan truyền.
- **Endpoint dự kiến (Tuần 7)**: `GET /api/spatial/domino-risk/:cellName?radius=2000&tolerance_deg=15` trả về GeoJSON `LineString` nối giữa `A` và từng `B` đối diện kèm `domino_risk_score`, `bearing_ab`, `source_angle_diff`, `target_angle_diff` và dự báo mức tải tràn.

```mermaid
flowchart LR
    SRC["Cell nguồn A suy giảm / nghẽn"] --> DWITHIN["Lọc láng giềng khác trạm bằng ST_DWithin (<= 2000 m)"]
    DWITHIN --> AZIMUTH["Tính ST_Azimuth(A, B) và góc đối diện bearing_BA"]
    AZIMUTH --> CHECK{"Quạt A hướng về B VÀ Quạt B đối diện A?"}
    CHECK -->|Không| SKIP["Bỏ qua (không cùng biên phủ sóng)"]
    CHECK -->|Có| SCORE["Tính domino_risk_score (khoảng cách + độ đối diện + tải B + cờ HO)"]
    SCORE --> OUT["Xuất GeoJSON mũi tên Domino và cảnh báo Web GIS"]
```

---

## 7. Thiết kế Tính năng #9: SON San tải sang Trạm Hàng xóm Dư tải — So sánh Trước / Sau (Kế hoạch Tuần 8 - Chưa triển khai mã nguồn)

### 7.1. Bài toán nghiệp vụ
Khi một Cell nguồn `A` bị nghẽn tải (`CONGESTION` hoặc `A1_rule_kt`, với `traffic_percent_hour >= 120%` và `user_dl_avg_thput` suy giảm mạnh trong khi vùng phủ sóng không bị lõm vật lý), kỹ sư tối ưu vô tuyến cần phương án **SON Load-Balancing (San tải tự động)**: xác định Cell hàng xóm `B` còn dư dung lượng gần nhất, đề xuất tỷ lệ chuyển tải và mô phỏng định lượng các chỉ số mạng **Trước khi san tải (Before)** so với **Sau khi san tải (After)** trước khi áp dụng cấu hình CIO (Cell Individual Offset) hoặc góc cụp anten (Electrical Tilt).

### 7.2. Tiêu chí truy vấn ứng viên hàng xóm dư tải bằng PostGIS
Sử dụng `ST_DWithin(a.geom::geography, b.geom::geography, 2500)` kết hợp lọc trạng thái vận hành và chất lượng sóng trên bảng `network_cells`:
1. **Phạm vi không gian**: `b.cell_name <> a.cell_name`, nằm trong bán kính `<= 2.500 m`; ưu tiên cao hơn cho các Cell có vùng quạt giao cắt (`ST_Intersects(sector_A, sector_B)`) hoặc hướng quạt chồng biên với `A`.
2. **Điều kiện trạng thái ổn định**: `b.is_anomaly = FALSE`, `b.a1_rule_group = 'NORMAL'`, `b.coverage_issue = 'NONE'`.
3. **Điều kiện còn dư tải (Spare Capacity)**:
   - `b.traffic_percent_hour <= 110.0` (chưa quá tải so với đường cơ sở 12 tuần).
   - `b.traffic_gb < 8.0` GB/giờ (còn khoảng trống dung lượng so với ngưỡng bão hòa tham chiếu `10.0` GB/giờ).
   - `b.cqi_avg >= 10.0` và `b.cqi_bad_ratio < 15.0` (chất lượng kênh vô tuyến tốt, bảo đảm thuê bao chuyển sang không bị rớt).
   - `b.user_dl_avg_thput >= 35.0` Mbps.
4. **Công thức chấm điểm ứng viên (`headroom_score`, thang `0..100`)**:
   - `spare_traffic_ratio = MAX(0, (10.0 - b.traffic_gb) / 10.0)` (trọng số `40%`).
   - `cqi_quality_factor = MIN(1, b.cqi_avg / 15.0)` (trọng số `25%`).
   - `distance_factor = MAX(0, 1 - distance_meters / 2500.0)` (trọng số `20%`).
   - `overlap_bonus = 15` nếu hai đa giác quạt phủ sóng giao nhau hoặc đối biên, ngược lại `5` (trọng số `15%`).

### 7.3. Mô hình mô phỏng định lượng Trước / Sau (Before vs After SON Offload)
Giả sử Cell nguồn `A` đang gánh lưu lượng `T_A` (GB/h) với `traffic_percent_hour = P_A`, cần san tải một phần `delta_T = T_A * offload_ratio` sang ứng viên tốt nhất `B` (hoặc chia tỷ lệ theo `headroom_score` cho tối đa 2 ứng viên `B1, B2`), trong đó:
- `offload_ratio` mặc định trong khoảng `15% .. 30%`, giới hạn bởi **ngưỡng an toàn (Guardrail)**:
  - Lưu lượng sau san tải của `B` không vượt quá `8.5` GB/h và `traffic_percent_hour_after(B) <= 115%`.
  - `cssr_after(B) >= 97.0%` và `service_drop_all_after(B) <= 2.0%`.
- **Ước lượng tham số vô tuyến đề xuất**:
  - `offload_ratio` từ `15% - 20%`: Tăng CIO chuyển giao sang `B` thêm `+2 dB` và tăng góc cụp điện (downtilt) của `A` thêm `+1` độ.
  - `offload_ratio` từ `21% - 30%`: Tăng CIO sang `B` thêm `+3 dB` đến `+4 dB` và điều chỉnh downtilt của `A` thêm `+2` độ.

#### Bảng so sánh Trước / Sau dự kiến (Minh họa kịch bản nghẽn `SIM-07-12-HCM` -> san tải `25%` sang `SIM-08-13-HCM`)

| Chỉ số đánh giá | Cell nguồn `A` (Trước) | Cell nguồn `A` (Sau SON) | Cell hàng xóm `B` (Trước) | Cell hàng xóm `B` (Sau SON) |
|---|---|---|---|---|
| Lưu lượng `traffic_gb` (GB/h) | `9.20` | `6.90` (`-25.0%`) | `5.90` | `8.20` (`+2.30 GB`) |
| Tỷ lệ tải giờ `traffic_percent_hour` (%) | `510.0%` | `382.5%` | `98.0%` | `112.4%` (trong ngưỡng an toàn `<= 115%`) |
| Thông lượng người dùng `user_dl_avg_thput` (Mbps) | `15.0` | `23.5` (`+56.7%`) | `52.4` | `44.8` (vẫn đạt chuẩn tốt) |
| Tỷ lệ thiết lập cuộc gọi `cssr` (%) | `97.4%` | `98.8%` | `99.7%` | `99.1%` |
| Tỷ lệ rớt dịch vụ `service_drop_all` (%) | `1.9%` | `0.9%` | `0.3%` | `0.6%` |
| Nhãn vùng phủ `coverage_issue` | `CONGESTION` | `NONE` (giảm nghẽn) | `NONE` | `NONE` |

### 7.4. Phác thảo Hợp đồng API dự kiến (Tuần 8)
- **Endpoint dự kiến**: `POST /api/spatial/son-offload-plan` (hoặc `GET /api/spatial/son-candidates/:cellName?radius=2500&offload_ratio=0.25`).
- **Phản hồi chuẩn**:
  - `source_cell`: Trạng thái trước và sau san tải (`before`, `after`, `improvement_summary`).
  - `recommended_neighbors`: Mảng tối đa 3 ứng viên hàng xóm dư tải xếp theo `headroom_score` giảm dần, mỗi ứng viên gồm `distance_meters`, `headroom_score`, `allocated_offload_gb`, `before`, `after`, `radio_action` (gợi ý CIO / Electrical Tilt) và `guardrail_passed: true`.
  - `geojson`: `FeatureCollection` gồm đa giác quạt của Cell nguồn, đa giác quạt các Cell tiếp nhận và đường `LineString` biểu diễn luồng chuyển tải để lớp Web GIS hiển thị trực tiếp ở chế độ So sánh Trước / Sau.

```mermaid
flowchart TD
    IN["Chọn Cell nghẽn tải A (CONGESTION / A1_rule_kt)"] --> SCAN["Quét hàng xóm trong 2.500 m bằng PostGIS ST_DWithin"]
    SCAN --> FILTER["Lọc ứng viên: NORMAL, coverage_issue = NONE, CQI >= 10, tải <= 110%"]
    FILTER --> RANK["Chấm điểm headroom_score theo dư tải + CQI + khoảng cách + giao phủ quạt"]
    RANK --> SIM["Mô phỏng chia tải 15% - 30% và kiểm tra Guardrail an toàn của Cell B"]
    SIM --> DIFF["Xuất bảng so sánh Trước / Sau (CSSR, Drop, Throughput, Traffic) + GeoJSON luồng san tải"]
```
