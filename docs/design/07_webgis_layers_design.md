
# 07. Thiết kế các lớp bản đồ Web GIS

| Thông tin | Nội dung |
|---|---|
| Dự án | VNPT NetGuard AIOps – N3.2 |
| Đề tài | Dự báo khu vực có nguy cơ suy giảm chất lượng mạng |
| Phụ trách | Võ Ngọc Quý – Web GIS Engineer & QA |
| Giai đoạn | Tuần 7 – 14/12/2026 |
| Phiên bản | 1.3 – Đã merge PR #52 |
| PR Tuần 5 | #39 – `feature/quy-degraded-zone-layer` |
| PR Tuần 7 | #52 – `feature/quy-domino-flow-layer` |


## 1. Mục tiêu và phạm vi

Thiết kế bản đồ giám sát mạng 4G LTE theo mô hình 1 trạm – 3 Cell, trực quan hóa mức rủi ro từng Cell và khu vực suy giảm tập trung Tầng 3. Frontend tiếp nhận kết quả đánh giá KPI, nguyên nhân gốc Tầng 2 (A4) và gom cụm không gian từ Backend; không tự thay thế thuật toán nghiệp vụ hoặc mô hình AI.

## 2. Kiến trúc và luồng dữ liệu

```mermaid
flowchart TD
    DB[(PostgreSQL / PostGIS)] --> BE[Backend API - Port 5000]
    BE --> API[services/api.js]
    API --> APP[App.jsx - State và bộ lọc]
    MOCK[mockStations.js - Dự phòng] --> APP
    APP --> SB[Sidebar.jsx]
    APP --> MAP[MapContainer.jsx]
    MAP --> BASE[OpenStreetMap TileLayer]
    MAP --> HEAT[HeatmapLayer.jsx]
    MAP --> CLUSTER[ClusterZoneLayer.jsx]
    MAP --> CELL[CircleMarker và Popup]
    CELL -->|Yêu cầu dự báo| API
    BE --> AI[AI Service]
    AI --> BE
    MAP --> SOV[SovereigntyLayer.jsx]
    SB -->|Chọn Cell hoặc cụm| APP
```

Frontend sử dụng React/Vite, React Leaflet và Leaflet. Backend cung cấp dữ liệu GeoJSON; PostgreSQL/PostGIS xử lý dữ liệu không gian. App.jsx quản lý nguồn dữ liệu, trạng thái tải, lựa chọn và bộ lọc dùng chung.

## 3. Thiết kế component và hợp đồng Props

Các đường dẫn dưới đây tương đối với `frontend-webgis/src/`.

| Component | Trách nhiệm |
|---|---|
| `App.jsx` | Tải dữ liệu, quản lý state, đồng bộ Sidebar và bản đồ |
| `components/Map/MapContainer.jsx` | Khởi tạo bản đồ, điều phối lớp, điểm Cell, Popup, điều khiển khung nhìn |
| `components/Map/HeatmapLayer.jsx` | Hiển thị vòng tròn rủi ro theo Cell |
| `components/Map/ClusterZoneLayer.jsx` | Hiển thị vùng suy giảm tập trung theo dữ liệu cụm |
| `components/Map/SovereigntyLayer.jsx` | Lớp ghi chú địa danh chủ quyền Việt Nam |
| `components/Map/MapContainer.css` | Định dạng bản đồ, chú giải, nút điều khiển và nhãn cụm |
| `components/Sidebar.jsx` | Danh sách Cell, cụm, bộ lọc và thống kê A4 |
| `services/api.js` | Gọi API, chuẩn hóa dữ liệu GeoJSON |
| `data/mockStations.js` | Dữ liệu mẫu phục vụ chế độ dự phòng |

### 3.1. Hợp đồng Props giữa App.jsx và MapContainer.jsx

Đồng bộ với mục 3.2 của `06_ui_sidebar_design.md`. App.jsx là nguồn trạng thái tập trung; lớp bản đồ không tự gọi lại API gom cụm khi người dùng thay đổi bộ lọc.

| Tên Prop | Kiểu dữ liệu | Mục đích |
|---|---|---|
| `stations` | `Array<Object>` | Danh sách Cell/trạm sau lọc |
| `clusters` | `Array<Object>` | Danh sách cụm đã chuẩn hóa và lọc theo tỉnh |
| `selectedStation` | `Object \| null` | Cell đang chọn |
| `onSelectStation` | `Function` | Đồng bộ lựa chọn Cell về App.jsx |
| `selectedCluster` | `Object \| null` | Cụm đang chọn, làm nổi bật vùng tương ứng |
| `onSelectCluster` | `Function` | Đồng bộ lựa chọn cụm về App.jsx |
| `mapFocus` | `{ center, zoom, ts }` | Điều khiển khung nhìn; khi chọn cụm, zoom 14 theo hợp đồng Sidebar |
| `dataSource` | `String` | Trạng thái nguồn API hoặc MOCK |
| `loading` | `Boolean` | Trạng thái tải dữ liệu |
| `onRetryApi` | `Function` | Yêu cầu kết nối lại API |

Các props cụm và callback được mô tả theo hợp đồng bàn giao của tài liệu 06; cần đối chiếu phiên bản component cuối khi review.

### 3.2. Luồng đồng bộ lựa chọn cụm

```mermaid
sequenceDiagram
    participant SB as Sidebar.jsx
    participant APP as App.jsx
    participant MAP as MapContainer.jsx
    participant GIS as ClusterZoneLayer.jsx
    SB->>APP: onSelectCluster(cluster)
    APP->>MAP: selectedCluster, mapFocus
    MAP->>MAP: flyTo(center, zoom)
    MAP->>GIS: Cụm và trạng thái lựa chọn
    GIS-->>APP: onSelectCluster(cluster)
```

Sơ đồ thể hiện hợp đồng tương tác thiết kế, không khẳng định chữ ký props nội bộ của ClusterZoneLayer đã được kiểm tra đầy đủ.

---

## 4. Thiết kế các lớp bản đồ

| Lớp | Thành phần Leaflet | Nguồn dữ liệu | Chức năng |
|---|---|---|---|
| Bản đồ nền | TileLayer | OpenStreetMap | Đường giao thông, địa danh, nền địa lý |
| Vùng nhiệt | Circle | Danh sách Cell/trạm | Vùng rủi ro theo từng điểm |
| Vùng suy giảm Tầng 3 | Circle, nhãn | Danh sách cụm Backend | Khoanh vùng, số Cell ảnh hưởng |
| Điểm Cell/trạm | CircleMarker, Popup | GeoJSON đã chuẩn hóa | Vị trí, trạng thái và KPI |
| Ghi chú chủ quyền | CircleMarker, Tooltip | Danh sách địa danh cấu hình | Bổ sung nhãn địa danh |

### 4.1. Bản đồ nền và điều hướng

- Nền OpenStreetMap có attribution; sử dụng CSS của Leaflet.
- Tâm mặc định `[10.42, 106.08]`, zoom 9.
- `MapViewportController` sử dụng `useMap()` và `flyTo()` để di chuyển khi chọn Cell hoặc khu vực.
- Các khu vực truy cập nhanh: toàn miền Nam, Cần Thơ (CTO), Bến Tre (BTE), An Giang (AGG), TP.HCM (HCM).

### 4.2. Điểm Cell và Popup KPI

Mỗi Cell được hiển thị bằng `CircleMarker`, màu theo `risk_level`. Tọa độ được chuyển thành số và kiểm tra trước khi render. Khi chọn điểm, thông tin được đồng bộ với Sidebar.

| KPI | Trường dữ liệu | Đơn vị |
|---|---|---|
| CSSR | `cssr` | % |
| Rớt cuộc gọi | `service_drop_all` (fallback `packet_loss_rate`) | % |
| Lưu lượng | `traffic_gb` | GB |
| Thông lượng | `user_dl_avg_thput` (fallback `throughput_mbps`) | Mbps |
| Độ trễ | `latency_ms` | ms |
| Điểm AI/rủi ro | `risk_score` | /100 |

Popup bổ sung `a1_rule_group` (Vận hành, Kỹ thuật, Ổn định hoặc Thiếu lịch sử) và các cờ `a4_flags` nếu có. Giá trị thiếu hiển thị “Chưa có”. Điểm rủi ro không mặc nhiên chứng minh AI đã chạy thành công.

### 4.3. Dự báo AI trong Popup Cell

Theo phạm vi Task 2 đã được người phụ trách xác nhận hoàn thành, Popup cung cấp nút “Chạy AI Dự báo nguy cơ”. Khi người dùng yêu cầu dự báo, frontend gọi `predictVnptCellRisk(cellOrKpi, history12h)` trong `services/api.js` và hiển thị kết quả ngay trong Popup: xác suất suy giảm (%), bộ phận xử lý (Phòng Vận hành hoặc Phòng Kỹ thuật) và khuyến nghị hành động cho kỹ sư NOC. Thiết kế có cơ chế dự phòng khi Backend không khả dụng; kết quả dự phòng cần được phân biệt với kết quả AI thực.

Hàm API chuẩn hóa dữ liệu Cell hoặc GeoJSON properties, gửi `cell_name`, `traffic_gb`, `cssr`, `service_drop_all`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour` và `history_12h` qua POST `/analytics/predict-cell`. Lịch sử 12 giờ được lấy từ tham số truyền vào hoặc `source.history_12h`. Backend đóng vai trò gateway đến AI Service.

Luồng thiết kế: chọn Cell, mở Popup, yêu cầu dự báo, gửi KPI, nhận kết quả hoặc xử lý dự phòng, hiển thị kết quả cho kỹ sư NOC. Cần phân biệt xác suất dự báo với `risk_score` của dữ liệu giám sát. Tên trường phản hồi, cách triển khai fallback và trạng thái loading/error trong Popup cần đối chiếu mã nguồn cuối khi review; chưa có log kiểm thử Task 2 trong tài liệu này.

### 4.4. HeatmapLayer

Lớp vùng nhiệt hiện tại sử dụng các vòng tròn theo mức rủi ro từng Cell, không phải phép nội suy mật độ liên tục. HIGH dùng đỏ, MEDIUM dùng vàng/cam, LOW dùng xanh. Bán kính và màu được cấu hình theo mức rủi ro; không đại diện chính xác vùng phủ sóng vô tuyến. Người dùng có thể bật/tắt độc lập với lớp cụm Tầng 3.

### 4.5. ClusterZoneLayer – trọng tâm Tuần 5

Backend gom cụm các Cell suy giảm theo tọa độ bằng PostGIS (`ST_ClusterDBSCAN`, `ST_DWithin`). Phản hồi kiểm thử ghi nhận tham số `radius_meters = 3000`, `min_cells = 1`. Đây là tham số gom cụm, không phải bán kính vòng tròn hiển thị.

Frontend sử dụng tâm và `radius_meters` của từng cụm đã chuẩn hóa để vẽ vùng tròn có viền nét đứt, nền bán trong suốt và nhãn tên cụm/số Cell ảnh hưởng. Không tự gom cụm lại trên trình duyệt. Nút “Ẩn/Hiện vùng suy giảm” điều khiển lớp độc lập với vùng nhiệt. Khi lọc tỉnh, danh sách cụm và lớp bản đồ được cập nhật tương ứng.

Ví dụ kiểm thử: `CLUSTER_CTO_01` có tâm `[10.0353, 105.78835]`, bán kính hiển thị 1600 m và 2 Cell suy giảm. Vùng tròn là biểu diễn cảnh báo, không phải ranh giới suy giảm đo đạc chính xác.

### 4.6. SovereigntyLayer

Bổ sung nhãn địa danh Việt Nam dưới dạng lớp phủ riêng, không thay đổi tile nền. Lớp này không có khả năng xóa đường hoặc nhãn đã được vẽ sẵn trong ảnh tile; cần kiểm tra nguồn bản đồ và nội dung chủ quyền trước triển khai chính thức.

## 5. Hợp đồng dữ liệu API

Base URL môi trường local: `http://localhost:5000/api`.

| Method | Endpoint | Mục đích |
|---|---|---|
| GET | `/spatial/cells-geojson` | Danh sách Cell 4G LTE |
| GET | `/spatial/stations-geojson` | Danh sách trạm BTS |
| GET | `/spatial/clusters-geojson` | Cụm suy giảm Tầng 3 |
| POST | `/analytics/predict-cell` | Yêu cầu dự báo nguy cơ Cell |

GeoJSON sử dụng `[longitude, latitude]`; Leaflet sử dụng `[latitude, longitude]`. `extractStationCoordinates()` và `extractClusterZonesForMap()` thực hiện chuẩn hóa.

| Trường cụm | Ý nghĩa |
|---|---|
| `cluster_id`, `cluster_code`, `cluster_name` | Định danh và tên cụm |
| `center_lat`, `center_lng`, `position` | Tâm cụm sau chuẩn hóa |
| `radius_meters` | Bán kính hiển thị (m) |
| `province_code` | Mã khu vực |
| `risk_level`, `risk_color`, `risk_score` | Mức, màu và điểm rủi ro |
| `degraded_cell_count`, `cells` | Số lượng và danh sách Cell lỗi |
| `dominant_rule_group`, `vh_cell_count`, `kt_cell_count` | Phân nhóm lỗi |
| `a4_root_causes`, `neighbor_handover_issue` | Nguyên nhân gốc và cảnh báo Handover |

## 6. Quản lý trạng thái và xử lý lỗi

`loadStations()` gọi song song API Cell, trạm và cụm bằng `Promise.all`. Ưu tiên Cell, dùng danh sách trạm nếu không có Cell. `preferMode` mặc định AUTO; MOCK là chế độ mẫu hoặc dự phòng. `dataSource` thông báo nguồn dữ liệu, `loading` phản ánh quá trình tải.

Các bộ lọc gồm khu vực, mức rủi ro, nhóm lỗi A1 và từ khóa tìm kiếm. Header hiển thị thống kê tổng thể; Sidebar và bản đồ phản ánh phạm vi lọc.

Trong PR #39, lời gọi `loadStations()` từ `useEffect` được đưa vào `setTimeout(..., 0)` và dọn lịch bằng `clearTimeout` để xử lý lỗi ESLint `react-hooks/set-state-in-effect`. Đây là bản sửa lint, chưa hủy request đã bắt đầu.

## 7. Kết quả kiểm thử Tuần 5

| ID | Kịch bản | Kết quả ghi nhận |
|---|---|---|
| GIS-01 | Khởi động Docker/PostGIS và Backend | API phản hồi thành công |
| GIS-02 | Tải dữ liệu Cell | 3 trạm, 9 Cell |
| GIS-03 | Thống kê suy giảm | 5 Cell lỗi (VH: 3, KT: 2), 4 ổn định |
| GIS-04 | Hiển thị cụm | 3 cụm: Cần Thơ (2 Cell), Bến Tre (2 Cell), An Giang (1 Cell) |
| GIS-05 | Lọc Cần Thơ/Bến Tre | Hiển thị cụm theo khu vực |
| GIS-06 | Bật/tắt vùng suy giảm | Lớp cụm ẩn/hiện; vùng nhiệt vẫn hiển thị khi được bật |
| GIS-07 | `npx eslint src/App.jsx` | Exit code 0 |
| GIS-08 | `npm run build` | Thành công, 126 modules, 1.41 s |
| GIS-09 | Dự báo AI trong Popup khi Backend hoạt động | Task 2 được xác nhận hoàn thành; cần bổ sung log kiểm thử |
| GIS-10 | Dự báo dự phòng khi Backend tắt | Cần bổ sung bằng chứng kiểm thử |
| GIS-11 | Build phiên bản cuối sau Task 2 | Cần xác nhận lại |

Kết quả GIS-01 đến GIS-08 là kiểm thử local ngày 03/12/2026, không phải số liệu vận hành mạng thực tế hoặc chứng nhận toàn bộ hệ thống.

## 8. Hạn chế và hướng hoàn thiện

- `loadStations()` hiện dùng cụm mẫu khi `clusterItems` rỗng, kể cả khi Cell lấy từ API. Cần phân biệt API lỗi với kết quả hợp lệ không có cụm và hiển thị nguồn dữ liệu riêng để tránh cảnh báo giả.
- Cần chống phản hồi cũ ghi đè state khi chuyển API/Mock nhanh, bằng cơ chế hủy request hoặc kiểm tra phiên tải.
- Cần kiểm thử tọa độ thiếu/sai, API lỗi từng phần, dữ liệu rỗng, hiệu năng với nhiều Cell và độ tương phản/nhãn chồng lấn.
- Kiểm tra tính thống nhất màu rủi ro giữa API, marker, heatmap và Sidebar.
- Không khẳng định dự báo AI hoặc dữ liệu thời gian thực chỉ dựa vào nhãn API Live; cần kiểm tra nguồn và thời điểm dữ liệu.

## 9. Bàn giao và phối hợp

- Web GIS: Võ Ngọc Quý – lớp bản đồ, tích hợp hiển thị và QA.
- Backend/API không gian: phối hợp Ngọc Lân; thống kê A4 phối hợp Võ Anh Thao.
- Sidebar/Dashboard: phối hợp Minh Trường.
- Tech Lead: Nguyễn Ngọc Duy – review và tích hợp.
- PR triển khai: https://github.com/MemorisDuy/vnpt-netguard-aiops/pull/39
- Commit chức năng: `225a817`; commit sửa lint: `7705154`.

Nhóm trưởng thực hiện kiểm thử tích hợp End-to-End cả 4 phân hệ vào ngày 05/12/2026 và tổng hợp bộ tài liệu 01–07 trước mốc Tuần 6.

Tài liệu mô tả thiết kế theo mã nguồn và kết quả kiểm thử đã chia sẻ; cần đối chiếu phiên bản cuối trên GitHub khi review.

---

## 10. Thiết kế Tuần 6: Lớp Quạt phủ sóng Sector (#6) và Lớp Mũi tên Domino (#1)

### 10.1. Lớp Quạt phủ sóng 3 cánh (`SectorFanLayer.jsx` — Tính năng #6, Code Tuần 6)

- **Nguồn dữ liệu:** Gọi `getSectors()` trong `src/services/api.js` (API thật `GET /api/spatial/sectors`, tự động dùng fallback 33 Cell đồng bộ khi Backend offline) và chuẩn hóa qua `extractSectorPolygonsForMap()`.
- **Ngưỡng hiển thị theo mức thu phóng (`SECTOR_MIN_ZOOM = 14`):**
  - Khi `zoom < 14` hoặc chưa bật nút `"Quạt phủ sóng"`: ẩn hình quạt, giữ nguyên các chấm tròn `CircleMarker` để quan sát toàn vùng miền Nam không bị rối mắt.
  - Khi bật `"Quạt phủ sóng"` và `zoom >= 14`: hiển thị đa giác quạt 3 cánh 120 độ (tâm tại trạm eNodeB, hướng theo `azimuth_deg`, độ mở `beamwidth_deg = 65` độ, bán kính `500 m`) và ẩn chấm tròn tương ứng của Cell đó.
- **Quy ước màu sắc & viền chẩn đoán vùng phủ sóng:**

| Thuộc tính | Giá trị | Cách hiển thị trên bản đồ | Ý nghĩa nghiệp vụ |
|---|---|---|---|
| `a1_rule_group` | `A1_RULE_VH` / `HIGH` | Nền đỏ (`#ff3b5c`, opacity `0.48`) | Cảnh báo mức Vận hành |
| `a1_rule_group` | `A1_RULE_KT` / `MEDIUM` | Nền vàng (`#ffb020`, opacity `0.48`) | Cảnh báo mức Kỹ thuật |
| `a1_rule_group` | `NORMAL` / `LOW` | Nền xanh ngọc (`#00e5a0`, opacity `0.48`) | Cell hoạt động ổn định |
| `coverage_issue` | `COVERAGE_HOLE` | Viền nét đứt tím (`#a855f7`, `dashArray: "6 4"`, `weight: 3`) | Lõm sóng vật lý (cần chỉnh góc nghiêng / công suất ăng-ten) |
| `coverage_issue` | `CONGESTION` | Viền nét liền cam đậm (`#ea580c`, `weight: 3`) | Nghẽn tải vùng phủ (cần san tải sang trạm lân cận) |
| `coverage_issue` | `NONE` | Viền trùng màu nền (`weight: 2`) | Không ghi nhận bất thường phủ sóng |

- **Tương tác Tooltip & Popup:** Rê chuột nổi sáng vùng quạt (`fillOpacity: 0.72`), hiện Tooltip chứa `cell_name`, nhãn tiếng Việt (`"Lõm sóng vật lý"` / `"Nghẽn tải"`) và `cqi_avg`; click mở Popup chi tiết (`cqi_avg`, `cqi_bad_ratio`, `azimuth_deg`) và đồng bộ chọn Cell sang Sidebar.
- **Chủ quyền bản đồ:** Bảo toàn hoàn toàn `SovereigntyLayer` (Quần đảo Hoàng Sa, Quần đảo Trường Sa, Đảo Phú Quốc, Côn Đảo) ở mọi mức zoom.

### 10.2. Thiết kế Lớp Mũi tên lan truyền Domino (`DominoFlowLayer` — Tính năng #1, Code Tuần 7)

- **Mục tiêu nghiệp vụ:** Trực quan hóa hướng lan truyền sự cố từ trạm gốc bị suy giảm sang các trạm/Cell hàng xóm nằm trong vùng ảnh hưởng (kết hợp API Domino thiết kế ở `05_spatial_gis_design.md` dùng `ST_DWithin` và góc chiếu hướng quạt đối diện).
- **Thành phần hiển thị dự kiến (`frontend-webgis/src/components/Map/DominoFlowLayer.jsx`):**
  1. **Đường nối có hướng (`Polyline` + hoạt ảnh nét đứt chạy dọc chiều mũi tên):** Nối từ tọa độ `(source_lat, source_lng)` của trạm nguồn đang lỗi sang `(target_lat, target_lng)` của các trạm hàng xóm chịu áp lực dồn tải (`CONGESTION` / suy giảm nối tiếp).
  2. **Mã hóa màu theo mức độ lan truyền (`impact_score`):**
     - Đỏ (`#ff3b5c`): Nguy cơ lan truyền cao (`impact_score >= 0.75`), cần ưu tiên kích hoạt phương án san tải SON (#9).
     - Cam (`#f59e0b`): Nguy cơ lan truyền trung bình (`0.40 <= impact_score < 0.75`), đưa vào danh sách theo dõi.
  3. **Tooltip trên từng cung nối:** Hiển thị khoảng cách (`distance_m`), độ lệch góc đối diện (`azimuth_diff_deg`) và mức tăng tải dự kiến (`predicted_load_delta_pct`).
  4. **Nút điều khiển trên bản đồ:** Bổ sung nút bật/tắt `"Luồng Domino"` cạnh nút `"Quạt phủ sóng"` trong `.map-overlay-top`, mặc định tắt khi tải trang để giữ giao diện NOC sạch sẽ.

---

## 11. Kết quả triển khai Tuần 7: Domino Flow Layer

| Thông tin | Nội dung |
|---|---|
| Tính năng | #1 – Trực quan hóa luồng lan truyền Domino |
| Người phụ trách | Võ Ngọc Quý – Web GIS Engineer & QA |
| Ngày triển khai và kiểm thử | 14/12/2026 |
| Nhánh phát triển | `feature/quy-domino-flow-layer` |
| Trạng thái | Đã triển khai chức năng, chờ hoàn tất QA và review |

### 11.1. Mục tiêu triển khai

Trực quan hóa nguy cơ lan truyền suy giảm chất lượng mạng từ Cell nguồn sang các Cell thuộc trạm lân cận.

Hỗ trợ kỹ sư NOC nhận diện hướng lan truyền, mức độ ảnh hưởng và nguy cơ tăng tải dự kiến để phục vụ quá trình theo dõi và đề xuất phương án xử lý.

Frontend sử dụng kết quả tính toán từ Backend, không tự thay thế thuật toán phân tích không gian hoặc tính toán lại điểm ảnh hưởng Domino.

### 11.2. Phạm vi mã nguồn

Các đường dẫn tương đối với `frontend-webgis/src/`.

| File | Nội dung triển khai |
|---|---|
| `components/Map/DominoFlowLayer.jsx` | Chuẩn hóa dữ liệu, lọc luồng, vẽ đường nối, mũi tên và Tooltip |
| `components/Map/MapContainer.jsx` | Tích hợp API, quản lý trạng thái và điều khiển lớp Domino |
| `components/Map/MapContainer.css` | Hoạt ảnh nét đứt, Tooltip, chú giải và Responsive |
| `App.jsx` | Truyền thông tin bộ lọc dùng chung xuống MapContainer |

Việc bổ sung props trong App.jsx nằm ngoài phạm vi phân công ban đầu và cần được Tech Lead review trước khi tích hợp.

### 11.3. Kiến trúc và luồng dữ liệu Domino

```mermaid
flowchart TD
    DB[(PostgreSQL / PostGIS)] --> BE[Backend Spatial API]
    BE --> API[getDominoFlow]
    API --> EX[extractDominoArrowsForMap]
    EX --> MAP[MapContainer.jsx]
    APP[App.jsx] -->|Bộ lọc dùng chung| MAP
    MAP --> DOM[DominoFlowLayer.jsx]
    DOM --> LINE[Polyline và mũi tên]
    DOM --> TIP[Tooltip thông tin lan truyền]
    MAP --> LEGEND[Chú giải và nút điều khiển]
```

Luồng dữ liệu được thực hiện thông qua Backend API và các hàm chuẩn hóa trong services/api.js.

MapContainer quản lý trạng thái bật/tắt, tải dữ liệu và thông báo nguồn dữ liệu của lớp Domino.

DominoFlowLayer chịu trách nhiệm trực quan hóa dữ liệu đã được cung cấp.

### 11.4. Tích hợp Backend API

| Thông tin | Giá trị |
|---|---|
| Method | GET |
| Endpoint chính | `/api/spatial/domino` |
| Endpoint tương thích | `/api/spatial/domino-flow` |
| Hàm gọi API | `getDominoFlow()` |
| Hàm chuẩn hóa | `extractDominoArrowsForMap()` |
| Bán kính tìm kiếm mặc định | 3000 m |
| Ngưỡng lệch góc mặc định | 65 độ *(mỗi bên quanh Azimuth — vùng chồng lấn / chuyển giao)* |
| Nguồn PostgreSQL | `PostgreSQL_PostGIS` |
| Nguồn dự phòng | `Fallback_Seed_Dataset` |

> **Giải thích đối chiếu hình học với `SectorFanLayer`:** Cánh quạt phủ sóng vẽ theo `beamwidth = 65°` (`±32.5°` lõi -3 dB), còn API Domino dùng `max_angle_diff = 65°` để quét thêm vùng chồng lấn chuyển giao ngoài rìa cánh quạt (ví dụ luồng `SIM-06-12-AGG → 4G-CPH070M12-AGG` lệch ~`60.7°–60.8°`). Nhờ vậy hệ thống giữ đủ **7 luồng** trên cả 4 tỉnh thay vì tụt còn 1 luồng nếu siết về `32.5°`.

Backend sử dụng PostGIS ST_DWithin kết hợp ST_Azimuth để xác định các cặp Cell thuộc những trạm lân cận có nguy cơ lan truyền.

Điều kiện Cell nguồn theo cấu hình API:

- coverage_issue = CONGESTION.
- Hoặc a1_rule_group = A1_rule_vh.

Frontend sử dụng kết quả Backend cung cấp, không thay đổi điều kiện xác định luồng lan truyền.

### 11.5. Hợp đồng dữ liệu Domino

| Trường dữ liệu | Ý nghĩa |
|---|---|
| `source_cell` | Tên Cell nguồn |
| `target_cell` | Tên Cell đích |
| `source_node` | Tên trạm nguồn |
| `target_node` | Tên trạm đích |
| `source_lat`, `source_lng` | Tọa độ nguồn |
| `target_lat`, `target_lng` | Tọa độ đích |
| `source_province_code` | Mã khu vực nguồn |
| `target_province_code` | Mã khu vực đích |
| `distance_m` | Khoảng cách giữa hai Cell, đơn vị mét |
| `bearing_ab` | Hướng từ nguồn đến đích |
| `source_angle_diff` | Độ lệch hướng tại Cell nguồn |
| `target_angle_diff` | Độ lệch hướng tại Cell đích |
| `azimuth_diff_deg` | Độ lệch góc đối diện |
| `impact_score` | Điểm ảnh hưởng lan truyền |
| `impact_level` | Mức độ ảnh hưởng |
| `predicted_load_delta_pct` | Mức tăng tải dự kiến (%) |
| `positions` | Cặp tọa độ phục vụ hiển thị Leaflet |

### 11.6. Quy ước hiển thị

| Mức ảnh hưởng | Điều kiện | Màu hiển thị |
|---|---|---|
| Cao | impact_score >= 0.75 | Đỏ - #ff3b5c |
| Trung bình | 0.40 <= impact_score < 0.75 | Cam - #f59e0b |
| Thấp | impact_score < 0.40 | Không hiển thị theo phạm vi triển khai hiện tại |

Đường nối sử dụng Polyline nét đứt kết hợp mũi tên chỉ hướng từ Cell nguồn đến Cell đích.

CSS cung cấp hoạt ảnh nét đứt để trực quan hóa hướng lan truyền.

Các luồng có điểm ảnh hưởng cao được ưu tiên hiển thị phía trên các luồng có điểm ảnh hưởng trung bình.

Việc không hiển thị luồng mức thấp nhằm hạn chế mật độ đường nối trên bản đồ và cần được Tech Lead xác nhận khi review.

### 11.7. Thiết kế Tooltip

Khi rê chuột vào luồng Domino, Tooltip cung cấp:

- Mức độ nguy cơ lan truyền.
- Tên Cell nguồn và Cell đích.
- Khoảng cách giữa hai Cell.
- Điểm ảnh hưởng trên thang điểm 1.
- Độ lệch góc Azimuth.
- Mức tăng tải dự kiến.
- Nội dung giải thích nguy cơ bằng tiếng Việt.

Ví dụ:

"Nguy cơ quá tải từ trạm SIM-07 tràn sang trạm SIM-08 (dự kiến tăng +37.8% tải)."

Tooltip sử dụng lớp hiển thị riêng để hạn chế bị che khuất bởi đường nối và các lớp bản đồ khác.

### 11.8. Điều khiển và đồng bộ bộ lọc

Bổ sung nút "Luồng Domino" cạnh nút "Quạt phủ sóng".

Lớp Domino được thiết kế mặc định tắt khi tải trang và có thể bật/tắt độc lập.

Bổ sung các props đồng bộ từ App.jsx:

| Prop | Mục đích |
|---|---|
| `selectedProvince` | Đồng bộ bộ lọc khu vực |
| `selectedRisk` | Đồng bộ bộ lọc mức rủi ro |
| `selectedRuleGroup` | Đồng bộ bộ lọc nhóm lỗi |
| `searchTerm` | Đồng bộ từ khóa tìm kiếm |

Các trường hợp kết hợp nhiều bộ lọc cần tiếp tục kiểm thử trước khi xác nhận hoàn thành QA.

### 11.9. Tích hợp các lớp bản đồ và Responsive

Lớp Domino được tích hợp cùng các lớp hiện tại:

- HeatmapLayer.
- ClusterZoneLayer.
- SectorFanLayer.
- NetworkTelemetryLayer.
- SovereigntyLayer.
- Điểm Cell và Popup.

Điều chỉnh thứ tự hiển thị để hỗ trợ tương tác Tooltip khi bật nhiều lớp bản đồ.

Cải thiện Responsive:

- Thanh điều khiển tự xuống hàng khi không đủ chiều rộng.
- Giới hạn kích thước khung chú giải.
- Bổ sung thanh cuộn khi nội dung chú giải vượt chiều cao.
- Hạn chế chồng lấn giữa chú giải, thanh điều khiển và banner Cell đang giám sát.

Không chỉnh sửa trực tiếp thuật toán của SectorFanLayer hoặc SovereigntyLayer trong phạm vi tính năng Domino.

### 11.10. Đồng bộ môi trường PostgreSQL/PostGIS

Trong quá trình kiểm thử phát hiện cơ sở dữ liệu local chưa được đồng bộ với lược đồ Tuần 6.

Lỗi ghi nhận:

`column c.azimuth_deg does not exist`

Cơ sở dữ liệu ban đầu chỉ có 9 Cell thuộc 3 khu vực. API Domino chuyển sang nguồn dữ liệu dự phòng gồm 33 Cell, dẫn đến không đồng nhất giữa điểm Cell và đường nối Domino.

Sau khi đồng bộ lược đồ và dữ liệu local, Backend trả về nguồn PostgreSQL_PostGIS.

Kết quả dữ liệu:

| Khu vực | Số Cell |
|---|---:|
| Cần Thơ (CTO) | 9 |
| Bến Tre (BTE) | 9 |
| An Giang (AGG) | 9 |
| TP.HCM (HCM) | 6 |
| Tổng cộng | 33 |

Tổng số trạm: 11.

Đây là dữ liệu kiểm thử của dự án, không phải số liệu vận hành mạng thực tế.

### 11.11. Kết quả kiểm thử API Domino

| Chỉ số | Kết quả |
|---|---:|
| Tổng số luồng | 7 |
| Luồng nguy cơ cao | 1 |
| Luồng nguy cơ trung bình | 6 |
| Luồng nguy cơ thấp | 0 |
| Số Cell nguồn ảnh hưởng | 7 |
| Số Cell đích ảnh hưởng | 5 |
| Điểm ảnh hưởng cao nhất | 0.8066 |
| Mức tăng tải dự kiến trung bình | 30.2% |

Nguồn dữ liệu kiểm thử: PostgreSQL_PostGIS.

### 11.12. Kết quả QA Tuần 7

| ID | Kịch bản kiểm thử | Kết quả |
|---|---|---|
| DOM-01 | Kết nối Backend API Domino | PASS |
| DOM-02 | Đồng bộ PostgreSQL/PostGIS | PASS |
| DOM-03 | Hiển thị 33 Cell thuộc 11 trạm | PASS |
| DOM-04 | Nhận 7 luồng Domino hợp lệ | PASS |
| DOM-05 | Hiển thị luồng nguy cơ cao tại TP.HCM | PASS |
| DOM-06 | Hiển thị luồng nguy cơ trung bình | PASS |
| DOM-07 | Hiển thị hướng mũi tên nguồn đến đích | PASS |
| DOM-08 | Tooltip thông tin khoảng cách và điểm ảnh hưởng | PASS |
| DOM-09 | Tooltip mức tăng tải dự kiến | PASS |
| DOM-10 | Tích hợp với lớp Quạt phủ sóng | PASS |
| DOM-11 | Bật đồng thời nhiều lớp bản đồ | PASS tại cấu hình đã kiểm thử |
| DOM-12 | Responsive khi mở DevTools | PASS tại kích thước đã kiểm thử |
| DOM-13 | Chú giải có thanh cuộn | PASS |
| DOM-14 | Banner Cell không bị chú giải che khuất | PASS tại kích thước đã kiểm thử |
| DOM-15 | Chọn Cell và mở panel chẩn đoán | PASS |
| DOM-16 | Kiểm thử kết hợp bộ lọc và tìm kiếm | Chờ xác nhận đầy đủ |
| DOM-17 | Kiểm thử hoạt ảnh và hướng chuyển động | Chờ xác nhận đầy đủ |
| DOM-18 | Kiểm thử fallback sau khi đồng bộ DB | Chờ kiểm thử lại |
| DOM-19 | Kiểm tra ESLint phiên bản cuối | Chờ xác nhận |
| DOM-20 | Kiểm tra Vite Build | PASS |
| DOM-21 | Kiểm tra Issue trong DevTools | Chờ xác nhận |

Kết quả được ghi nhận trong môi trường local ngày 14/12/2026.

### 11.13. Kết quả Build

Lệnh kiểm tra:

`npm run build`

Kết quả:

- Build thành công.
- Thời gian Build: 204 ms.
- Dung lượng JavaScript: 546.83 kB.
- Dung lượng CSS: 52.07 kB.
- Cảnh báo bundle JavaScript vượt ngưỡng 500 kB.

Cảnh báo dung lượng bundle không làm thất bại quá trình Build. Việc tối ưu code splitting được đề xuất thực hiện trong giai đoạn tối ưu hiệu năng chung của Frontend.

### 11.14. Hạn chế và nội dung cần review

- Cần xác nhận nghiệp vụ ngưỡng lệch góc 65 độ so với độ mở beamwidth 65 độ của Sector.
- Luồng Domino biểu diễn nguy cơ lan truyền do Backend dự báo, không phải sự cố lan truyền đã được xác nhận ngoài thực tế.
- Cần hoàn tất QA bộ lọc kết hợp và tìm kiếm.
- Cần kiểm thử lại chế độ fallback khi Backend không khả dụng.
- Cần kiểm thử Responsive tại nhiều kích thước màn hình.
- Cần kiểm tra lại ESLint và Issue trong DevTools.
- Cần Tech Lead review phần bổ sung props trong App.jsx.
- Cần xác nhận việc giữ nguyên chức năng các lớp bản đồ hiện có trước khi merge.

### 11.15. Bàn giao và phối hợp

| Thành viên | Trách nhiệm |
|---|---|
| Võ Ngọc Quý | Triển khai Domino Flow Layer, tích hợp Frontend và QA |
| Đỗ Ngọc Lân | Backend Spatial API và thuật toán Domino |
| Minh Trường | Sidebar và các chức năng Dashboard liên quan |
| Nguyễn Ngọc Duy | Tech Lead, review và tích hợp hệ thống |

Nhánh bàn giao: `feature/quy-domino-flow-layer`.

Pull Request: Chờ tạo sau khi hoàn tất rà soát mã nguồn.

Trạng thái: Đã triển khai chức năng Domino Flow Layer và kiểm thử hiển thị với PostgreSQL/PostGIS; chưa xác nhận hoàn tất toàn bộ QA và chưa merge vào main.


## 12. Gộp Tuần 8-9: SonTransferLayer (#9) và bản đồ What-If (#3)

Phụ trách: Võ Ngọc Quý (Web GIS Engineer & QA).

Nhánh Git: feature/quy-son-and-whatif-map.

### 12.1. Mục tiêu triển khai

Bổ sung khả năng trực quan hóa phương án san tải SON
và mô phỏng sự suy giảm chất lượng mạng khi lưu lượng
tăng đột biến trong các dịp lễ Tết hoặc sự kiện lớn.

Giữ nguyên các lớp bản đồ và chức năng đã triển khai
trong các tuần trước.

### 12.2. Lớp tia san tải SON (SonTransferLayer)

File triển khai:

- frontend-webgis/src/components/Map/SonTransferLayer.jsx.
- frontend-webgis/src/components/Map/MapContainer.jsx.
- frontend-webgis/src/components/Map/MapContainer.css.

Nguồn dữ liệu:

- Phương án SON được truyền từ App.jsx thông qua
  thuộc tính activeSonPlan.
- Chuẩn hóa dữ liệu bằng hàm
  extractSonOffloadArrowForMap trong services/api.js.

Quy trình xử lý:

1. Kiểm tra phương án san tải và dữ liệu Cell nguồn,
   Cell đích.
2. Kiểm tra tính hợp lệ của tọa độ địa lý.
3. Kiểm tra tỷ lệ dịch chuyển lưu lượng.
4. Vẽ Polyline nối từ Cell nguồn đến Cell đích.
5. Tạo mũi tên chỉ hướng dịch chuyển bằng Polygon.
6. Hiển thị Tooltip tiếng Việt chứa thông tin san tải.

Quy định trực quan hóa:

| Thuộc tính | Giá trị |
|---|---|
| Màu sắc tia SON | #10b981 |
| Kiểu đường | Nét đứt |
| Độ dày | 4 pixel |
| Hiệu ứng | Chuyển động liên tục |
| Hướng | Cell nghẽn tải đến Cell rảnh tải |
| Lớp hiển thị | son-transfer-pane |
| Z-index | 425 |

Tooltip bao gồm:

- Tên Cell nguồn.
- Tên Cell đích.
- Tải Cell nguồn trước và sau san tải.
- Tải Cell đích trước và sau san tải.
- Tỷ lệ dịch chuyển lưu lượng.
- Lưu lượng được chuyển tính bằng GB.

Không hiển thị tia SON khi phương án không hợp lệ,
tọa độ bị thiếu hoặc tỷ lệ san tải không dương.

Phương án SON chỉ phục vụ trực quan hóa và hỗ trợ
ra quyết định, không trực tiếp thay đổi cấu hình mạng.

### 12.3. Chế độ bản đồ giả lập What-If

MapContainer tiếp nhận các thuộc tính:

| Thuộc tính | Ý nghĩa |
|---|---|
| surgeMultiplier | Hệ số nhân lưu lượng |
| whatIfResult | Kết quả giả lập từ Backend |
| onChangeSurgeMultiplier | Hàm thay đổi hệ số |
| activeSonPlan | Phương án san tải đang chọn |

Các hệ số hỗ trợ trên giao diện:

- 1x: Chế độ bình thường.
- x1.5: Giả lập tăng lưu lượng 1.5 lần.
- x3: Giả lập tăng lưu lượng 3 lần.
- x5: Giả lập tăng lưu lượng 5 lần.

MapContainer không gọi lại API What-If mà sử dụng
kết quả được App.jsx truyền xuống.

Kết quả giả lập chỉ được sử dụng khi hệ số và tỉnh
khớp với lựa chọn hiện tại.

### 12.4. Quy tắc thay đổi màu Cell

Kết quả mô phỏng được ghép với dữ liệu Cell hiện tại
thông qua tên Cell đã chuẩn hóa.

Sử dụng trường risk_after để xác định màu Marker.

| risk_after | Màu hiển thị | Ý nghĩa |
|---|---|---|
| HIGH | #ff3b5c | Rủi ro cao |
| MEDIUM | #ffb020 | Rủi ro trung bình |
| LOW | #00e5a0 | Rủi ro thấp |

Marker What-If được ưu tiên hiển thị khi có kết quả
giả lập, kể cả khi lớp Sector đang được bật.

Khi quay về hệ số 1x, hệ thống sử dụng trạng thái
và màu sắc gốc của Cell.

### 12.5. Vùng suy giảm sau giả lập

Cell mới suy giảm được xác định khi:

- Trước giả lập: CSSR từ 95% trở lên và tải dưới 85%.
- Sau giả lập: CSSR dưới 95% hoặc tải từ 85% trở lên.

Vùng suy giảm mới được hiển thị bằng hình tròn
màu đỏ, đường viền nét đứt và nền bán trong suốt.

Bán kính vùng suy giảm được tính theo tải sau giả lập:

Radius = min(1500, 500 + max(0, LoadAfter - 85) * 8).

Đơn vị bán kính: mét.

Đây là bán kính minh họa phục vụ Prototype,
không phải bán kính phủ sóng đo thực tế.

Lớp vùng suy giảm giả lập được xây dựng độc lập,
không thay đổi ClusterZoneLayer hiện có.

### 12.6. Banner và Popup giả lập

Khi hệ số lưu lượng lớn hơn 1, hiển thị banner:

CHẾ ĐỘ GIẢ LẬP LỄ TẾT x...

Banner cung cấp nút Quay về 1x để trở lại chế độ
bản đồ bình thường.

Popup của Cell hiển thị thêm:

- CSSR trước và sau giả lập.
- Tải lưu lượng trước và sau giả lập.
- Trạng thái Cell mới suy giảm nếu có.

Thông tin KPI giả lập phải được phân biệt rõ với
KPI gốc và không được ghi vào cơ sở dữ liệu.

### 12.7. Bảo toàn các lớp bản đồ hiện có

Giữ nguyên các component:

- DominoFlowLayer.
- SectorFanLayer.
- SovereigntyLayer.
- HeatmapLayer.
- ClusterZoneLayer.

Không thay đổi dữ liệu hoặc logic nghiệp vụ của
các lớp bản đồ do thành viên khác phụ trách.

Hiệu ứng tia SON hỗ trợ thiết lập giảm chuyển động
prefers-reduced-motion của thiết bị.

### 12.8. Kế hoạch kiểm thử

| STT | Nội dung kiểm thử | Kết quả yêu cầu |
|---|---|---|
| 1 | Hiển thị tia SON | Đúng hướng và màu xanh ngọc |
| 2 | Tooltip SON | Đủ tải trước/sau và tỷ lệ chuyển |
| 3 | Thu phóng bản đồ | Mũi tên giữ hướng và kích thước phù hợp |
| 4 | Giả lập x1.5 | Hiển thị đúng kết quả Backend |
| 5 | Giả lập x3 | Hiển thị đúng màu và vùng suy giảm |
| 6 | Giả lập x5 | Hiển thị đúng màu và vùng suy giảm |
| 7 | Quay về 1x | Khôi phục trạng thái bản đồ gốc |
| 8 | Lọc theo tỉnh | Không sử dụng kết quả giả lập sai tỉnh |
| 9 | Domino và Sector | Giữ nguyên chức năng hiện có |
| 10 | SovereigntyLayer | Giữ nguyên lớp chủ quyền |
| 11 | ESLint | Không phát sinh lỗi |
| 12 | Vite Build | Build thành công |

Lệnh kiểm thử:

    npm run lint

    npm run build

Kết quả thực tế cần được xác nhận trước khi mở
Pull Request.

### 12.9. Phối hợp tích hợp API

Frontend sử dụng kết quả What-If từ services/api.js
và App.jsx.

Cần phối hợp Đỗ Ngọc Lân và Nguyễn Ngọc Duy
thống nhất đường dẫn API What-If giữa Frontend
và Backend của Võ Anh Thao.

Không chỉnh sửa services/api.js ngoài phạm vi
nhiệm vụ được phân công.

Kiểm tra thêm trường hợp đổi tỉnh và chuyển nhanh
giữa các hệ số giả lập để tránh hiển thị kết quả cũ.

### 12.10. Bàn giao

Nhánh bàn giao:

feature/quy-son-and-whatif-map.

Bàn giao Nguyễn Ngọc Duy kiểm thử End-to-End
toàn bộ các lớp WebGIS cùng UI Sidebar của
Minh Trường.

Mục tiêu tích hợp: Chốt bản Demo Giữa Kỳ
tối ngày 22/12/2026.

Trạng thái: Đã chuẩn bị phần triển khai SON Transfer
Layer và bản đồ What-If. Kết quả ESLint, Vite Build
và kiểm thử trình duyệt cần được xác nhận trước
khi merge vào main.
