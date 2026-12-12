# 07. Thiết kế các lớp bản đồ Web GIS

| Thông tin | Nội dung |
|---|---|
| Dự án | VNPT NetGuard AIOps – N3.2 |
| Đề tài | Dự báo khu vực có nguy cơ suy giảm chất lượng mạng |
| Phụ trách | Võ Ngọc Quý – Web GIS Engineer & QA |
| Giai đoạn | Tuần 5 – 03/12/2026 |
| Phiên bản | 1.2 – Chờ review |
| PR triển khai | #39 – `feature/quy-degraded-zone-layer` |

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
