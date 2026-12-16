# Thiết kế Truy vấn Không gian PostGIS Tầng 3, Quạt Phủ sóng và Cầu nối API Web GIS

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả chi tiết thiết kế kỹ thuật cho **Tầng 3 (Phân tích Không gian Địa lý PostGIS)** trong hệ thống **VNPT NetGuard AIOps**, bao gồm:
- Các truy vấn PostGIS đang vận hành: gom cụm khu vực suy giảm (`degraded-clusters`), quét Cell lân cận (`nearby-cells`), xuất GeoJSON trạm/Cell, **tính năng #6: sinh đa giác GeoJSON quạt phủ sóng 3 cánh (`GET /api/spatial/sectors`)**, **tính năng #1: cảnh báo Hiệu ứng Domino lan truyền nghẽn sóng (`GET /api/spatial/domino`) — Đã triển khai Tuần 7** và **tính năng #9: đề xuất phương án san tải SON Before vs After (`GET /api/spatial/son-plan/:cellName`) — Đã triển khai Tuần 8**.
- Tầng cầu nối dịch vụ **Axios (`frontend-webgis/src/services/api.js`)** kèm dữ liệu dự phòng Offline 33 Cell (`getSectors`, `getDiagnosis`, `getPriorityRanking`, `getDominoFlow`, `getTimeToBreach`, `getSonPlan`, `getAutoScanAlerts`, `dispatchAlertWebhook`, `getXaiExplain`, `runWhatIfSimulation`) bàn giao cho Nguyễn Ngọc Duy (`App.jsx`), Minh Trường (Sidebar UI) và Võ Ngọc Quý (Bản đồ Web GIS).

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
- Toàn bộ thao tác đảo trục được tập trung tại `frontend-webgis/src/services/api.js` (`extractStationCoordinates`, `extractHeatmapCoordinates`, `extractClusterZonesForMap`, `extractSectorPolygonsForMap`, `extractDominoArrowsForMap`, `extractSonOffloadArrowForMap`) để các component giao diện không lặp lại logic xử lý hình học.

---

## 3. Thiết kế Chi tiết các API Không gian PostGIS (`backend-service`)

Các tuyến đường không gian được đăng ký tập trung tại `backend-service/routes/spatialRoutes.js` dưới tiền tố `/api/spatial` và xử lý tại `backend-service/controllers/spatialController.js`.

| Phương thức và Endpoint | Hàm xử lý | Chức năng chính |
|---|---|---|
| `GET /api/spatial/son-plan/:cellName` (alias `/son-rebalance/:cellName`) | `getSonPlan` | Tính năng #9 (Đã triển khai Tuần 8): Dùng PostGIS `ST_DWithin` tìm hàng xóm rảnh tải (`< 50%`, trong `3000 m`), gọi `POST /predict/son-rebalance` (có fallback Node.js) trả về `before` vs `after` + `positions` và GeoJSON `LineString` |
| `GET /api/spatial/domino` (alias `/domino-flow`) | `getDominoFlow` | Tính năng #1 (Đã triển khai Tuần 7): Phân tích hiệu ứng Domino lan truyền nghẽn sóng bằng PostGIS `ST_DWithin` + `ST_Azimuth`, tính `impact_score` (`0..1`), `predicted_load_delta_pct` và GeoJSON `LineString` nguồn -> đích (có fallback offline 33 Cell) |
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

### 4.3. Hai hàm dịch vụ mới có dữ liệu dự phòng Offline (Tuần 7)

| Tên hàm xuất (Export) | Endpoint gọi tới | Người tiếp nhận (Đợt 3) | Cơ chế Dự phòng khi tắt Backend |
|---|---|---|---|
| `getDominoFlow(province = 'ALL', options = {})` | `GET /api/spatial/domino` | Võ Ngọc Quý (`DominoFlowLayer.jsx`) | Giữ nguyên lỗi `400` khi sai tham số; khi tắt Backend, tự tính luồng lan truyền Domino trên bộ 33 Cell v2 (`OFFLINE_VNPT_CELLS_V2`) với cùng công thức Haversine + góc đối diện (`data_source: "Fallback_Offline_Frontend"`, `is_fallback: true`). Kèm helper `extractDominoArrowsForMap()` chuẩn hóa tọa độ `[[source_lat, source_lng], [target_lat, target_lng]]` cho Leaflet `<Polyline />` |
| `getTimeToBreach(cellName)` | `GET /api/analytics/time-to-breach/:cellName` (dùng `encodeURIComponent`) | Minh Trường (Biểu đồ xu hướng 12h & Đồng hồ Time-to-Breach) | Giữ nguyên mã lỗi nghiệp vụ `400`, `404`, `422` khi Backend trực tuyến; khi tắt Backend hoặc lỗi kết nối/`500`, tự sinh chuỗi `series_12h` từ tập 33 Cell v2 và tính hồi quy tuyến tính (`t_plus_1h`, `t_plus_3h`, `hours_to_breach`, `breach_at`, `confidence`, `severity`, `thresholds`) đồng bộ 100% hợp đồng Backend |

### 4.4. Năm hàm dịch vụ mới cho Mốc Giữa kỳ có dữ liệu dự phòng Offline 33 Cell (Tuần 8)

| Tên hàm xuất (Export) | Endpoint gọi tới | Người tiếp nhận | Cơ chế Dự phòng khi tắt Backend |
|---|---|---|---|
| `getSonPlan(cellName, options = {})` | `GET /api/spatial/son-plan/:cellName` | Duy (`App.jsx`), Trường (Thẻ Before vs After), Quý (Mũi tên SON trên bản đồ) | Quét hàng xóm rảnh tải (`< 50%`, `<= 3000 m`) bằng Haversine trên tập 33 Cell + 4 cặp kịch bản giữa kỳ (`OFFLINE_SON_MIDTERM_OVERRIDES`), chạy thuật toán tối ưu khớp `son_optimizer.py`, trả `before`, `after`, `improvement`, `radio_action`, `positions` và `geojson`. Kèm helper `extractSonOffloadArrowForMap()` |
| `getAutoScanAlerts(params = {})` | `GET /api/alerts/auto-scan` | Duy (`App.jsx`), Trường (Chuông cảnh báo NOC #5a) | Quét toàn bộ 33 Cell chọn các Cell khẩn `P1 / CRITICAL` (gồm nhóm `SIM-02-11-CTO`, `SIM-04-12-BTE`, `SIM-06-12-AGG`), trả `alerts`, `data`, `total_alerts`, `unread_count`, `summary` và link GPS Google Maps |
| `dispatchAlertWebhook(payload)` | `POST /api/alerts/dispatch` | Duy (`App.jsx`), Trường (Nút bắn cảnh báo Discord / Viber) | Kiểm tra hợp lệ `cell_name` / `message`; khi tắt Backend hoặc chưa cấu hình Webhook trả xác nhận cục bộ kèm `ticket_code`, `channel`, `delivery_status: "SKIPPED_NO_WEBHOOK"` và `google_maps_url` |
| `getXaiExplain(cellName)` | `GET /api/analytics/xai/:cellName` | Duy (`App.jsx`), Trường (Biểu đồ cột ngang XAI #2b) | Chạy thuật toán giải thích khớp 100% `ai-service/xai_explainer.py` trên tập 33 Cell, trả `ai_risk_score`, `summary_vn` và 4 đặc trưng `contributions` có tổng `impact_pct = 100.0%` kèm `direction` (`risk_up` / `risk_down`) |
| `runWhatIfSimulation({ multiplier, province })` | `POST /api/analytics/what-if` | Duy (`App.jsx`), Trường (Bảng What-If Lễ Tết #3), Quý (Tô màu bản đồ) | Kiểm tra `multiplier` trong `[1.0, 10.0]`; khi tắt Backend chạy mô phỏng đột biến lưu lượng khớp `ai-service/what_if_simulator.py` trên 33 Cell trả `multiplier`, `province`, `summary` (`newly_degraded_count`, `high_risk_count`, `medium_risk_count`) và mảng `impacted_cells` |

---

## 5. Bàn giao Tích hợp và Kiểm thử Xác nhận Tuần 6 - Tuần 8

### 5.1. Hướng dẫn tiếp nhận cho Nguyễn Ngọc Duy, Minh Trường và Võ Ngọc Quý
1. **Nguyễn Ngọc Duy (`frontend-webgis/src/App.jsx` & Backend Gateway)**:
   - Import 5 hàm mới từ `./services/api`: `getSonPlan`, `getAutoScanAlerts`, `dispatchAlertWebhook`, `getXaiExplain`, `runWhatIfSimulation`.
   - Nối state điều phối tập trung cho Chuông cảnh báo tự động (`getAutoScanAlerts` theo chu kỳ + `dispatchAlertWebhook` khi kỹ sư bấm gửi Discord/Viber), Panel SON (`getSonPlan`), Panel XAI (`getXaiExplain`) và kịch bản What-If (`runWhatIfSimulation`).
2. **Võ Ngọc Quý (`frontend-webgis/src/components/Map/SectorFanLayer.jsx`, `DominoFlowLayer.jsx` và `MapContainer.jsx`)**:
   - **Quạt phủ sóng (#6)**: Import `getSectors` và `extractSectorPolygonsForMap` từ `../../services/api`.
   - **Mũi tên Domino (#1 - Tuần 7)**: Import `getDominoFlow` và `extractDominoArrowsForMap` từ `../../services/api`.
   - **Mũi tên San tải SON (#9 - Tuần 8)**: Import `getSonPlan` và `extractSonOffloadArrowForMap` từ `../../services/api`; dùng `positions: [[srcLat, srcLng], [tgtLat, tgtLng]]` vẽ đường san tải xanh lá từ Cell nghẽn sang Cell rảnh tải kèm Tooltip hiển thị `offload_pct`, `transfer_gb` và `before -> after`.
3. **Minh Trường (`frontend-webgis/src/components/Sidebar.jsx`)**:
   - **Ưu tiên (#4), Chẩn đoán (#8), Time-to-Breach (#7)**: Tiếp tục dùng `getPriorityRanking`, `getDiagnosis`, `getTimeToBreach`.
   - **SON (#9), XAI (#2b), What-If (#3) & Chuông cảnh báo (#5a - Tuần 8)**: Hiển thị thẻ so sánh Before vs After từ `getSonPlan(cellName)`, biểu đồ cột ngang Recharts từ `getXaiExplain(cellName)`, kịch bản đột biến `x1.5 / x3 / x5` từ `runWhatIfSimulation({ multiplier, province })` và danh sách cảnh báo P1 từ `getAutoScanAlerts()` kèm nút gửi cảnh báo `dispatchAlertWebhook()`.

### 5.2. Kiểm thử tự động trong `backend-service/test_api.js`
Toàn bộ **45/45 ca kiểm thử Backend** đều PASS 100%, trong đó mục spatial gồm:
- **Kiểm thử Quạt phủ sóng (#6)**:
  - `GET /api/spatial/sectors` trả HTTP 200, GeoJSON `FeatureCollection` gồm 33 đa giác `Polygon` khép kín (`ring[0]` trùng `ring[last]`) và đủ 5 thuộc tính `cell_name`, `azimuth_deg`, `a1_rule_group`, `cqi_bad_ratio`, `coverage_issue`.
  - `GET /api/spatial/sectors?province=CTO` lọc đúng 9 Cell Cần Thơ kèm nhãn `COVERAGE_HOLE`; `province=BTE&coverage_issue=CONGESTION` lọc đúng 3 Cell nghẽn tải Bến Tre.
  - Bắt lỗi HTTP 400 khi `radius <= 0` hoặc `coverage_issue` không hợp lệ.
- **Kiểm thử Hiệu ứng Domino (#1 - Tuần 7)**:
  - `GET /api/spatial/domino?radius=3000` trả HTTP 200, GeoJSON `FeatureCollection` dạng `LineString` gồm 7 luồng Domino trên 4 tỉnh với `impact_score` nằm trong `[0, 1]`, `predicted_load_delta_pct > 0`, tọa độ nguồn -> đích hợp lệ và sắp xếp giảm dần theo `impact_score`.
  - `GET /api/spatial/domino?province=HCM&radius=3000` phát hiện đúng luồng Domino mức `HIGH` (`impact_score = 0.8074`, `#ff3b5c`) từ `SIM-07-12-HCM` sang `SIM-08-13-HCM`.
  - `GET /api/spatial/domino?province=CTO&radius=3000` lọc đúng 2 luồng Domino đối diện giữa `SIM-01-11-SMA` và `SIM-02-12-CTO`.
  - Bắt lỗi HTTP 400 khi `radius <= 0`, `max_angle_diff > 180` hoặc `min_impact > 1`.
- **Kiểm thử SON San tải Before vs After (#9 - Tuần 8)**:
  - `GET /api/spatial/son-plan/SIM-08-12-HCM` đề xuất đúng hàng xóm rảnh tải `SIM-07-13-HCM`, `offload_pct` trong `[10, 30]`, `after.source_load_pct < before.source_load_pct`, `after.source_cssr > before.source_cssr`, `after.target_load_pct <= 75`, kèm `positions` 2 điểm và `geojson` `LineString`.
  - `GET /api/spatial/son-plan/SIM-02-12-CTO?radius=3000&max_load=50` tìm đúng `SIM-01-13-SMA` (tải `< 50%`, khoảng cách `<= 3000 m`).
  - `GET /api/spatial/son-plan/4G-CRA032M11-CTO?radius=3000` xử lý an toàn khi không có hàng xóm khác trạm trong `3000 m` (`recommended_target_cell: null`, `offload_pct: 0`, `positions: []`, `before === after`).
  - Bắt lỗi HTTP `404` khi không tìm thấy Cell và HTTP `400` khi `cellName`, `radius` hoặc `max_load` không hợp lệ.

---

## 6. Tính năng #1: Cảnh báo Hiệu ứng Domino Lan truyền Nghẽn sóng (Đã triển khai Tuần 7)

- **Trạng thái**: **Đã triển khai Tuần 7** trên nhánh `feature/lan-domino-api`.
- **Endpoint chính thức**: `GET /api/spatial/domino?province=...&radius=3000` (alias `GET /api/spatial/domino-flow`).
- **Tệp triển khai**: `backend-service/controllers/spatialController.js` (`getDominoFlow`, `evaluateDominoFlowPair`), `backend-service/routes/spatialRoutes.js`, `frontend-webgis/src/services/api.js` (`getDominoFlow`, `extractDominoArrowsForMap`), `backend-service/test_api.js`.

### 6.1. Bài toán nghiệp vụ
Trong mạng vô tuyến 4G LTE đô thị, các trạm eNodeB đặt cách nhau từ `500 m` đến `3.000 m` với các cánh quạt phủ sóng giao nhau tại vùng biên (cell edge). Khi một Cell nguồn `A` đang ở trạng thái nghẽn tải (`coverage_issue = 'CONGESTION'`) hoặc suy giảm nghiêm trọng nhóm Vận hành (`a1_rule_group = 'A1_rule_vh'`), thuê bao tại vùng giao phủ sẽ tự động chuyển kết nối (Handover / Reselection) sang Cell hàng xóm `B` khác trạm có hướng quạt đối diện. Nếu `B` đã có tải nền cao hoặc khoảng cách gần, lưu lượng tràn sang sẽ kéo `B` suy giảm theo phản ứng dây chuyền (**Domino Effect**).

### 6.2. Điều kiện hình học PostGIS (`ST_DWithin` + Hướng quạt đối diện)
Một Cell hàng xóm `B` (`UPPER(B.node_name) <> UPPER(A.node_name)`) được xác định là **mục tiêu chịu ảnh hưởng Domino** từ Cell nguồn `A` (`CONGESTION` hoặc `A1_rule_vh`) khi thỏa đồng thời 3 điều kiện:

1. **Điều kiện khoảng cách địa lý (`ST_DWithin`)**:
   ```sql
   ST_DWithin(a.cell_geom::geography, b.cell_geom::geography, $1)
   AND ST_Distance(a.cell_geom::geography, b.cell_geom::geography) > 0
   ```
   Ngưỡng mặc định `$1 = 3000` m (cấu hình hợp lệ trong `(0, 50000]` m).
2. **Điều kiện tia chiếu từ `A` hướng về `B` (`ST_Azimuth`)**:
   - Góc phương vị thực từ tâm `A` tới tâm `B`:
     `bearing_ab = DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography))`
   - Độ lệch góc vòng tròn của quạt nguồn `A`:
     `source_angle_diff = ABS(MOD((MOD((a.azimuth_deg - bearing_ab)::numeric, 360) + 540), 360) - 180)`
   - Điều kiện quạt `A` chiếu về vùng hành lang hướng `B`: `source_angle_diff <= $2` (mặc định `$2 = 65` độ, ứng với cung chia `±60` độ của trạm 3 cánh cộng biên chuyển giao `5` độ).
3. **Điều kiện quạt của `B` hướng ngược đối diện về `A` (Opposing Sector Check)**:
   - Độ lệch góc vòng tròn của quạt đích `B` so với hướng ngược `bearing_ab + 180`:
     `target_angle_diff = ABS(MOD((MOD((b.azimuth_deg - (bearing_ab + 180))::numeric, 360) + 540), 360) - 180)`
   - Điều kiện quạt đối diện: `target_angle_diff <= $2` (mặc định `65` độ).
   - Độ lệch góc trung bình giữa hai búp sóng đối đầu: `azimuth_diff_deg = (source_angle_diff + target_angle_diff) / 2`.

### 6.3. Truy vấn SQL PostGIS đã triển khai (`spatialController.js`)
```sql
WITH source_cells AS (
    SELECT
        c.id, c.node_name, c.cell_name, c.province,
        COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
        c.latitude, c.longitude,
        COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
        COALESCE(c.beamwidth_deg, 65.0) AS beamwidth_deg,
        COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
        c.cssr, c.service_drop_all, c.traffic_gb, c.traffic_percent_hour,
        COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
        COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
        COALESCE(c.is_anomaly, FALSE) AS is_anomaly,
        COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom
    FROM network_cells c
    WHERE (
        UPPER(COALESCE(c.coverage_issue, 'NONE')) = 'CONGESTION'
        OR UPPER(COALESCE(c.a1_rule_group, 'NORMAL')) = 'A1_RULE_VH'
    )
    -- Bộ lọc động theo province / cell_name (Parameterized Query $3, $4, ...)
),
target_cells AS (
    SELECT
        c.id, c.node_name, c.cell_name, c.province,
        COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
        c.latitude, c.longitude,
        COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
        COALESCE(c.beamwidth_deg, 65.0) AS beamwidth_deg,
        COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
        c.traffic_gb, c.traffic_percent_hour,
        COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
        COALESCE(c.is_anomaly, FALSE) AS is_anomaly,
        COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom
    FROM network_cells c
),
neighbor_pairs AS (
    SELECT
        a.cell_name AS source_cell, a.node_name AS source_node,
        a.latitude AS source_lat, a.longitude AS source_lng,
        a.azimuth_deg AS source_azimuth_deg,
        b.cell_name AS target_cell, b.node_name AS target_node,
        b.latitude AS target_lat, b.longitude AS target_lng,
        b.azimuth_deg AS target_azimuth_deg,
        ROUND(ST_Distance(a.cell_geom::geography, b.cell_geom::geography)::numeric, 1) AS distance_m,
        ROUND(DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography))::numeric, 1) AS bearing_ab,
        ROUND(ABS(MOD((MOD((a.azimuth_deg - DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography)))::numeric, 360) + 540), 360) - 180), 1) AS source_angle_diff,
        ROUND(ABS(MOD((MOD((b.azimuth_deg - (DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography)) + 180))::numeric, 360) + 540), 360) - 180), 1) AS target_angle_diff,
        ST_AsGeoJSON(ST_MakeLine(a.cell_geom, b.cell_geom))::json AS geometry
    FROM source_cells a
    JOIN target_cells b
      ON UPPER(b.node_name) <> UPPER(a.node_name)
     AND ST_DWithin(a.cell_geom::geography, b.cell_geom::geography, $1)
     AND ST_Distance(a.cell_geom::geography, b.cell_geom::geography) > 0
)
SELECT *
FROM neighbor_pairs
WHERE source_angle_diff <= $2
  AND target_angle_diff <= $2
ORDER BY distance_m ASC, source_cell ASC, target_cell ASC;
```

Khi môi trường kiểm thử chưa khởi động PostgreSQL/PostGIS, controller tự động chuyển sang tập dự phòng 33 Cell đồng bộ (`Fallback_Seed_Dataset`) sử dụng Haversine và góc phương vị mặt cầu WGS 84 tương đương `ST_DWithin` / `ST_Azimuth`.

### 6.4. Công thức tính `impact_score` (`0..1`), `predicted_load_delta_pct` và Tham số truy vấn

#### Tham số truy vấn (`GET /api/spatial/domino`)
| Tham số | Bắt buộc | Mặc định | Mô tả và Xác thực (HTTP 400 nếu sai) |
|---|---|---|---|
| `province` (alias `province_code`, `area`) | Không | `ALL` | Lọc Cell nguồn theo mã tỉnh (`CTO`, `BTE`, `AGG`, `HCM`) hoặc tên tỉnh (tối đa 80 ký tự) |
| `radius` | Không | `3000` | Bán kính quét hàng xóm tính bằng mét, phải thuộc `(0, 50000]` |
| `max_angle_diff` | Không | `65` | Độ lệch góc phương vị tối đa mỗi bên quanh trục Azimuth (độ), phải thuộc `(0, 180]` *(xem ghi chú nghiệp vụ vùng chồng lấn bên dưới)* |
| `cell_name` | Không | rỗng | Lọc các luồng Domino xuất phát từ một Cell nguồn cụ thể |
| `min_impact` | Không | `0` | Ngưỡng điểm tác động tối thiểu trong `[0, 1]` |
| `limit` | Không | `100` | Số lượng luồng Domino tối đa trả về (`1..200`) |

> **Ghi chú nghiệp vụ về ngưỡng `max_angle_diff = 65°` (so với nửa búp sóng `32.5°`):**  
> Trên bản đồ `SectorFanLayer`, `beamwidth_deg = 65°` biểu diễn **độ rộng nửa công suất (-3 dB)** nên mỗi bên cánh quạt mở `±32.5°`. Tuy nhiên trong thực tế vận hành 4G LTE, ngoài ranh `-3 dB` vẫn tồn tại **vùng phủ chồng lấn / vùng chuyển giao (handover spillover)** ra tới `±65°` quanh hướng phương vị. Kiểm thử thực tế trên 33 Cell (14/12/2026) cho thấy nếu siết về `32.5°` sẽ chỉ còn 1 luồng ở HCM (mất sạch An Giang, Cần Thơ, Bến Tre), còn giữ `65°` phát hiện đủ **7 luồng** (1 `HIGH`, 6 `MEDIUM`) trên cả 4 tỉnh. Vì vậy API giữ mặc định `65°` (cho phép override qua query `?max_angle_diff=32.5` nếu cần lọc chặt trong lõi cánh quạt).

#### Công thức chấm điểm `impact_score` (thang `0..1`)
- `proximity_factor = clamp(1 - distance_m / radius_meters, 0, 1)` (trọng số `0.35`).
- `alignment_factor = clamp(1 - azimuth_diff_deg / max_angle_diff_deg, 0, 1)` (trọng số `0.30`).
- `source_severity_factor` (trọng số `0.20`):
  - Với Cell `CONGESTION`: `min(1, max(0.65, source_traffic_percent_hour / 500))`.
  - Với Cell `A1_rule_vh`: `min(1, max(0.55, (100 - cssr) / 15 + service_drop_all / 20) + (0.15 nếu COVERAGE_HOLE))`.
- `handover_pressure_factor` (trọng số `0.15`):
  - Có cờ `A4_hoprepfailure` hoặc `A4_hoexefailure`: `min(1, 0.55 + 0.45 * min(1, target_traffic_percent_hour / 120))`.
  - Không có cờ Handover: `min(1, 0.40 * min(1, target_traffic_percent_hour / 120) + (0.35 nếu target_is_anomaly ngược lại 0.10))`.
- Tổng hợp: `impact_score = clamp(0.35 * proximity + 0.30 * alignment + 0.20 * severity + 0.15 * handover_pressure, 0, 1)`.
- **Phân mức hiển thị Web GIS** (đồng bộ với `07_webgis_layers_design.md` Mục 10.2):
  - `HIGH` (`impact_score >= 0.75`, màu đỏ `#ff3b5c`): Nguy cơ lan truyền cao, ưu tiên kích hoạt san tải SON (#9).
  - `MEDIUM` (`0.40 <= impact_score < 0.75`, màu cam `#f59e0b`): Nguy cơ lan truyền trung bình, cần theo dõi áp lực chuyển giao.
  - `LOW` (`impact_score < 0.40`, màu xanh dương `#38bdf8`): Nguy cơ lan truyền thấp.
- **Dự báo tăng tải sang Cell đích (`predicted_load_delta_pct`)**:
  - `spillover_ratio = (0.30 nếu CONGESTION ngược lại 0.22) * impact_score`.
  - `predicted_spillover_gb = source_traffic_gb * spillover_ratio`.
  - `predicted_load_delta_pct = min(100, (predicted_spillover_gb / max(1.0, target_traffic_gb)) * 100)`.

### 6.5. Response mẫu (`GET /api/spatial/domino?province=HCM&radius=3000`)

```json
{
  "status": "success",
  "message": "Phân tích hiệu ứng Domino thành công: phát hiện 1 luồng lan truyền nghẽn sóng trong bán kính 3000 m",
  "data_source": "PostgreSQL_PostGIS",
  "domino_params": {
    "algorithm": "PostGIS ST_DWithin + ST_Azimuth Opposing Sector Alignment",
    "radius_meters": 3000,
    "max_angle_diff_deg": 65,
    "source_criteria": "coverage_issue = CONGESTION OR a1_rule_group = A1_rule_vh"
  },
  "filters": {
    "province": "HCM",
    "cell_name": "",
    "min_impact": 0,
    "limit": 100
  },
  "summary": {
    "total_flows": 1,
    "high_impact_count": 1,
    "medium_impact_count": 0,
    "low_impact_count": 0,
    "affected_source_cells": 1,
    "affected_target_cells": 1,
    "max_impact_score": 0.8074,
    "avg_predicted_load_delta_pct": 37.8
  },
  "total_features": 1,
  "flows": [
    {
      "id": "SIM-07-12-HCM__TO__SIM-08-13-HCM",
      "source_cell": "SIM-07-12-HCM",
      "source_node": "SIM-07",
      "source_province": "TP. HO CHI MINH",
      "source_province_code": "HCM",
      "source_lat": 10.776,
      "source_lng": 106.7,
      "source_azimuth_deg": 42,
      "source_coverage_issue": "CONGESTION",
      "source_a1_rule_group": "A1_rule_kt",
      "source_traffic_gb": 9.2,
      "source_traffic_percent_hour": 510,
      "target_cell": "SIM-08-13-HCM",
      "target_node": "SIM-08",
      "target_province": "TP. HO CHI MINH",
      "target_province_code": "HCM",
      "target_lat": 10.782,
      "target_lng": 106.707,
      "target_azimuth_deg": 209,
      "target_coverage_issue": "NONE",
      "target_a1_rule_group": "NORMAL",
      "target_traffic_gb": 5.9,
      "target_traffic_percent_hour": 98,
      "target_is_anomaly": false,
      "distance_m": 1014.8,
      "distance_meters": 1014.8,
      "bearing_ab": 48.9,
      "source_angle_diff": 6.9,
      "target_angle_diff": 19.9,
      "azimuth_diff_deg": 13.4,
      "opposing_azimuth_diff_deg": 13,
      "has_handover_flag": true,
      "impact_score": 0.8074,
      "impact_level": "HIGH",
      "impact_label_vn": "Nguy cơ lan truyền cao",
      "impact_color": "#ff3b5c",
      "predicted_load_delta_pct": 37.8,
      "predicted_spillover_gb": 2.23,
      "predicted_target_traffic_gb": 8.13,
      "predicted_target_load_pct": 135.8,
      "source": {
        "cell_name": "SIM-07-12-HCM",
        "node_name": "SIM-07",
        "province_code": "HCM",
        "latitude": 10.776,
        "longitude": 106.7,
        "position": [10.776, 106.7],
        "azimuth_deg": 42,
        "coverage_issue": "CONGESTION",
        "a1_rule_group": "A1_rule_kt"
      },
      "target": {
        "cell_name": "SIM-08-13-HCM",
        "node_name": "SIM-08",
        "province_code": "HCM",
        "latitude": 10.782,
        "longitude": 106.707,
        "position": [10.782, 106.707],
        "azimuth_deg": 209,
        "coverage_issue": "NONE",
        "a1_rule_group": "NORMAL"
      },
      "positions": [
        [10.776, 106.7],
        [10.782, 106.707]
      ],
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [106.7, 10.776],
          [106.707, 10.782]
        ]
      }
    }
  ],
  "data": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "id": "SIM-07-12-HCM__TO__SIM-08-13-HCM",
        "geometry": {
          "type": "LineString",
          "coordinates": [
            [106.7, 10.776],
            [106.707, 10.782]
          ]
        },
        "properties": {
          "id": "SIM-07-12-HCM__TO__SIM-08-13-HCM",
          "source_cell": "SIM-07-12-HCM",
          "target_cell": "SIM-08-13-HCM",
          "source_lat": 10.776,
          "source_lng": 106.7,
          "target_lat": 10.782,
          "target_lng": 106.707,
          "distance_m": 1014.8,
          "azimuth_diff_deg": 13.4,
          "impact_score": 0.8074,
          "impact_level": "HIGH",
          "impact_color": "#ff3b5c",
          "predicted_load_delta_pct": 37.8
        }
      }
    ]
  }
}
```

```mermaid
flowchart LR
    SRC["Cell nguồn A (CONGESTION / A1_rule_vh)"] --> DWITHIN["Lọc láng giềng khác trạm bằng ST_DWithin (<= 3000 m)"]
    DWITHIN --> AZIMUTH["Tính ST_Azimuth(A, B) và góc đối diện bearing_BA"]
    AZIMUTH --> CHECK{"source_angle_diff <= 65° VÀ target_angle_diff <= 65°?"}
    CHECK -->|Không| SKIP["Bỏ qua (không đối diện biên phủ sóng)"]
    CHECK -->|Có| SCORE["Tính impact_score (0..1) và predicted_load_delta_pct"]
    SCORE --> OUT["Xuất GeoJSON LineString & mảng flows nguồn -> đích cho Web GIS"]
```

---

## 7. Tính năng #9: SON San tải sang Trạm Hàng xóm Rảnh tải — So sánh Trước / Sau (Đã triển khai Tuần 8)

- **Trạng thái**: **Đã triển khai Tuần 8** trên nhánh `feature/lan-son-and-midterm-apijs`.
- **Endpoint chính thức**: `GET /api/spatial/son-plan/:cellName?radius=3000&max_load=50` (alias `GET /api/spatial/son-rebalance/:cellName`).
- **Tệp triển khai**: `backend-service/controllers/spatialController.js` (`getSonPlan`, `computeSonRebalanceFallback`), `backend-service/routes/spatialRoutes.js`, `frontend-webgis/src/services/api.js` (`getSonPlan`, `extractSonOffloadArrowForMap`), `backend-service/test_api.js`.

### 7.1. Bài toán nghiệp vụ và 4 cặp kịch bản giữa kỳ
Khi một Cell nguồn `A` bị nghẽn tải (`CONGESTION` hoặc tải giờ cao điểm cao khiến `CSSR` sụt giảm và `Service Drop` tăng), kỹ sư tối ưu vô tuyến cần phương án **SON Load-Balancing**: dùng PostGIS tìm các Cell hàng xóm khác trạm còn rảnh tải (`traffic_percent_hour < 50%`, `cssr >= 95%`, trạng thái `NORMAL`) trong bán kính `3.000 m`, chuyển danh sách ứng viên sang AI Service (`POST /predict/son-rebalance` do Lương Tâm Như triển khai) để tối ưu tỷ lệ chuyển tải (`10% - 30%`, giữ tải Cell đích sau san tải `<= 75%`) và hiển thị bảng so sánh định lượng **Before vs After** cùng mũi tên san tải trên bản đồ Web GIS.

Bốn cặp kịch bản kiểm thử giữa kỳ đồng bộ theo `docs/design/02_data_etl_design.md`:
- Cần Thơ (`CTO`): `SIM-02-12-CTO` -> `SIM-01-13-SMA` (tải `16.72%`, cách `~992 m`).
- Bến Tre (`BTE`): `SIM-04-12-BTE` -> `SIM-03-13-SMB` (tải `16.96%`, cách `~1.016 m`).
- An Giang (`AGG`): `SIM-06-12-AGG` -> `SIM-05-13-AGG` (tải `17.45%`, cách `~1.016 m`).
- TP. Hồ Chí Minh (`HCM`): `SIM-08-12-HCM` -> `SIM-07-13-HCM` (tải `18.03%`, cách `~1.015 m`).

### 7.2. Truy vấn PostGIS tìm hàng xóm rảnh tải (`ST_DWithin`)
```sql
WITH src AS (
    SELECT
        c.cell_name,
        c.node_name,
        COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS src_geom
    FROM network_cells c
    WHERE UPPER(c.cell_name) = UPPER($1)
    LIMIT 1
)
SELECT
    b.id, b.node_name, b.cell_name, b.province,
    COALESCE(NULLIF(b.province_code, ''), RIGHT(b.cell_name, 3)) AS province_code,
    b.latitude, b.longitude, b.cssr, b.service_drop_all,
    b.traffic_gb, b.traffic_percent_hour,
    ROUND(
        ST_Distance(
            src.src_geom::geography,
            COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography
        )::numeric,
        1
    ) AS distance_m,
    ST_AsGeoJSON(
        ST_MakeLine(
            src.src_geom,
            COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))
        )
    )::json AS geometry
FROM src
JOIN network_cells b
  ON UPPER(b.cell_name) <> UPPER(src.cell_name)
 AND UPPER(b.node_name) <> UPPER(src.node_name)
 AND ST_DWithin(
         src.src_geom::geography,
         COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography,
         $2
     )
 AND ST_Distance(
         src.src_geom::geography,
         COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography
     ) > 0
WHERE COALESCE(b.is_anomaly, FALSE) = FALSE
  AND UPPER(COALESCE(b.a1_rule_group, 'NORMAL')) = 'NORMAL'
  AND UPPER(COALESCE(b.coverage_issue, 'NONE')) = 'NONE'
  AND COALESCE(b.cssr, 0) >= 95.0
  AND COALESCE(b.traffic_percent_hour, 100.0) < $3
ORDER BY COALESCE(b.traffic_percent_hour, 100.0) ASC, distance_m ASC
LIMIT $4;
```

### 7.3. Luồng tích hợp AI Service và Dự phòng Node.js
1. **Tham số truy vấn (`GET /api/spatial/son-plan/:cellName`)**:
   - `cellName` (path, bắt buộc): `3..60` ký tự chữ, số, `-`, `_` (trả HTTP `400` nếu sai định dạng, HTTP `404` nếu không tồn tại).
   - `radius` (query, mặc định `3000` m, phạm vi `(0, 50000]`).
   - `max_load` (query, mặc định `50`%, phạm vi `(0, 100]`).
   - `limit` (query, mặc định `10`, phạm vi `1..50`).
2. **Gọi AI Service (`POST /predict/son-rebalance`)**:
   - Giới hạn thời gian chờ `3.000 ms` qua `AbortController`, chuẩn hóa `traffic_percent_hour` về đoạn `[0, 300]` khớp lược đồ Pydantic `SonRebalanceInput`.
   - Khi `ai-service` trực tuyến, trả `ai_source: "VNPT_AI_SON_FastAPI"`.
   - Khi `ai-service` ngoại tuyến hoặc quá thời gian chờ, tự chạy `computeSonRebalanceFallback()` trên Node.js (`ai_source: "Fallback_SON_Optimizer_Node"`) với cùng công thức chấm điểm `(100 - cand_load) * 0.6 + cand_cssr * 0.25 - (cand_dist / 3000) * 15` và giới hạn an toàn tải Cell đích `<= 75%`.
3. **Thông số vô tuyến khuyến nghị (`radio_action`)**:
   - Nếu `offload_pct <= 20%`: Tăng CIO `+2 dB`, tăng downtilt `+1` độ.
   - Nếu `offload_pct > 20%`: Tăng CIO `+3 dB`, tăng downtilt `+2` độ; gắn cờ `guardrail_passed: after.target_load_pct <= 75`.

### 7.4. Response mẫu (`GET /api/spatial/son-plan/SIM-08-12-HCM`)

```json
{
  "status": "success",
  "message": "Lập phương án san tải SON cho Cell SIM-08-12-HCM sang SIM-07-13-HCM thành công",
  "data_source": "PostgreSQL_PostGIS",
  "ai_source": "VNPT_AI_SON_FastAPI",
  "son_params": {
    "algorithm": "PostGIS ST_DWithin + AI SON Rebalance Optimizer",
    "radius_meters": 3000,
    "max_neighbor_load_pct": 50
  },
  "positions": [
    [10.782, 106.707],
    [10.776, 106.7]
  ],
  "data": {
    "cell_name": "SIM-08-12-HCM",
    "recommended_target_cell": "SIM-07-13-HCM",
    "offload_pct": 30,
    "transfer_gb": 3.75,
    "reason_vn": "Đề xuất chuyển 30% lưu lượng (3.75 GB) từ SIM-08-12-HCM sang hàng xóm rảnh tải SIM-07-13-HCM (cách 1015 m, tải 18%).",
    "radio_action": {
      "cio_offset_db": 3,
      "electrical_tilt_delta_deg": 2,
      "guardrail_passed": true
    },
    "before": {
      "source_load_pct": 142.84,
      "target_load_pct": 18.03,
      "source_cssr": 94.8,
      "source_drop": 3.2
    },
    "after": {
      "source_load_pct": 99.99,
      "target_load_pct": 27.97,
      "source_cssr": 98.4,
      "source_drop": 2.4
    },
    "improvement": {
      "source_load_delta_pct": -42.85,
      "source_cssr_delta": 3.6,
      "source_drop_delta": -0.8,
      "target_load_delta_pct": 9.94
    },
    "positions": [
      [10.782, 106.707],
      [10.776, 106.7]
    ],
    "distance_m": 1014.8,
    "candidates_count": 1,
    "geojson": {
      "type": "FeatureCollection",
      "features": [
        {
          "type": "Feature",
          "id": "SON__SIM-08-12-HCM__TO__SIM-07-13-HCM",
          "geometry": {
            "type": "LineString",
            "coordinates": [
              [106.707, 10.782],
              [106.7, 10.776]
            ]
          },
          "properties": {
            "source_cell": "SIM-08-12-HCM",
            "target_cell": "SIM-07-13-HCM",
            "distance_m": 1014.8,
            "offload_pct": 30,
            "transfer_gb": 3.75
          }
        }
      ]
    }
  }
}
```

```mermaid
flowchart TD
    IN["GET /api/spatial/son-plan/:cellName"] --> SCAN["Quét hàng xóm khác trạm trong 3.000 m bằng PostGIS ST_DWithin"]
    SCAN --> FILTER["Lọc ứng viên rảnh tải: NORMAL, coverage_issue = NONE, CSSR >= 95%, tải < 50%"]
    FILTER --> AI["Gọi AI Service POST /predict/son-rebalance (timeout 3s)"]
    AI -->|Trực tuyến| OUT["Xuất Before vs After + radio_action + positions + GeoJSON LineString"]
    AI -->|Ngoại tuyến| FB["Chạy computeSonRebalanceFallback trên Node.js (guardrail <= 75%)"]
    FB --> OUT
```
