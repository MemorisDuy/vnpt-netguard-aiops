# Thiết kế Giao diện Điều hành Sidebar NOC và Đồng bộ Dashboard Web GIS

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả thiết kế kỹ thuật cho phân hệ **Giao diện Điều hành Sidebar NOC (`Sidebar.jsx`, `Sidebar.css`)**, tầng **Điều phối Trạng thái Dashboard (`App.jsx`)** và **Dữ liệu Dự phòng Cụm suy giảm Tầng 3 (`mockStations.js`)** trong hệ thống **VNPT NetGuard AIOps**.

Phạm vi công việc đảm bảo hiển thị xuyên suốt mô hình xử lý 3 tầng của VNPT NET trên một màn hình điều hành duy nhất:
1. **Tầng 1 (A1 - Phát hiện suy giảm và phân nhóm điều hành)**: Hiển thị cấu trúc **1 Trạm eNodeB - 3 Cell (`11, 12, 13`)**, bộ lọc theo Tỉnh (`CTO`, `BTE`, `AGG`, `HCM`), nhóm lỗi (`A1_rule_vh` - Vận hành, `A1_rule_kt` - Kỹ thuật, `NORMAL` - Ổn định) và mức độ rủi ro (`HIGH`, `MEDIUM`, `LOW`).
2. **Tầng 2 (A4 - Thống kê nguyên nhân gốc rễ)**: Hiển thị bảng thống kê 7 cờ A4 đồng bộ với API `GET /api/stats/a4-breakdown` của Võ Anh Thao, phân biệt rõ số Cell có cờ A4 (`a4_error_cells`) và tổng lượt vi phạm (`total_violations`), kèm hướng xử lý NOC (`Can thiệp cấu hình từ xa` hoặc `Kiểm tra hiện trường`).
3. **Tầng 3 (Spatial GIS - Cụm khu vực suy giảm tập trung)**: Hiển thị danh sách cụm suy giảm từ PostGIS (`GET /api/spatial/clusters-geojson`), hỗ trợ bấm chọn cụm để bản đồ tự động di chuyển `flyTo` tới tâm vùng sự cố, đồng thời truyền trực tiếp danh sách cụm sang `MapContainer.jsx`.
4. **Tích hợp Dự báo AI theo yêu cầu**: Gắn nút **Dự báo AI** trên từng thẻ Cell để gọi `predictVnptCellRisk()` (`POST /api/analytics/predict-cell`) và hiển thị xác suất rủi ro, đơn vị phụ trách và khuyến nghị vận hành ngay tại thẻ Cell.

### 1.1. Danh sách tệp thuộc phạm vi quản lý
- `frontend-webgis/src/App.jsx`
- `frontend-webgis/src/components/Sidebar.jsx`
- `frontend-webgis/src/components/Sidebar.css`
- `frontend-webgis/src/data/mockStations.js`
- `docs/design/06_ui_sidebar_design.md`

Nguyên tắc phân tách mã nguồn: Không chỉnh sửa bất kỳ tệp nào trong thư mục `frontend-webgis/src/components/Map/` do Võ Ngọc Quý phụ trách nhằm đảm bảo không phát sinh xung đột khi gộp nhánh (Merge Pull Request).

---

## 2. Cấu trúc Phân khu Giao diện Sidebar NOC

Thanh Sidebar được thiết kế theo tông màu tối chuẩn trung tâm điều hành mạng (NOC Dark Theme, rộng `390px` trên màn hình máy tính và tự động chuyển thành khung ngang `48vh` trên màn hình dưới `960px`). Bố cục chia thành 2 vùng: vùng lọc cố định phía trên và vùng cuộn chung `.sidebar-scroll-body` phía dưới.

| Thứ tự | Phân khu UI | Vùng bố cục | Chức năng chính |
|---|---|---|---|
| 1 | Header thương hiệu và bộ đếm | Cố định trên | Hiển thị tên hệ thống, số Cell đang lọc trên tổng số Cell/Trạm và nhãn trạng thái nguồn dữ liệu (`API Live` hoặc `Mẫu VNPT`) |
| 2 | Ô tìm kiếm nhanh | Cố định trên | Tìm kiếm theo `cell_name`, `node_name`, `station_name`, `station_code` hoặc mã tỉnh `province_code` |
| 3 | Thanh lọc Tỉnh | Cố định trên | Lọc nhanh `ALL`, `CTO`, `BTE`, `AGG`, `HCM` và đồng bộ di chuyển tâm bản đồ tới tỉnh đã chọn |
| 4 | Thanh lọc Nhóm lỗi Tầng 1 | Cố định trên | Lọc theo `ALL`, `A1_rule_vh`, `A1_rule_kt`, `NORMAL` |
| 5 | Thanh lọc Mức độ rủi ro | Cố định trên | Lọc theo `ALL`, `HIGH`, `MEDIUM`, `LOW` |
| 6 | Khu vực suy giảm tập trung (Tầng 3) | Vùng cuộn (có nút Thu gọn/Mở rộng) | Liệt kê các cụm suy giảm kèm mã cụm, tỉnh, số Cell lỗi tách `VH`/`KT`, bán kính vùng phủ `R (m)` và cảnh báo Handover lân cận |
| 7 | Thống kê nguyên nhân gốc A4 (Tầng 2) | Vùng cuộn (có nút Thu gọn/Mở rộng) | Hiển thị tóm tắt `Cell có cờ A4` và `Tổng lượt vi phạm`, cùng 7 dòng cờ A4 kèm số lượng và phân luồng NOC |
| 8 | Danh sách Trạm & 3 Cell 4G LTE | Vùng cuộn | Hiển thị từng thẻ Cell, 3 Cell con cùng trạm eNodeB, 3 chỉ số KPI chính và nút bấm **Dự báo AI** kèm hộp kết quả |

---

## 3. Luồng Dữ liệu và Hợp đồng Props giữa App, Sidebar và MapContainer

`App.jsx` đóng vai trò nguồn dữ liệu tập trung (Single Source of Truth), quản lý toàn bộ trạng thái bộ lọc, danh sách Cell, danh sách Cụm Tầng 3, số liệu thống kê A4 và tọa độ điều khiển bản đồ `mapFocus`.

```mermaid
flowchart LR
    API["services/api.js (Đỗ Ngọc Lân)"] --> APP["App.jsx (Điều phối State)"]
    MOCK["data/mockStations.js (Dự phòng Offline)"] --> APP
    APP -->|"stations, clusters, a4Stats, selectedCluster"| SB["Sidebar.jsx"]
    SB -->|"onSelectCluster / onSelectStation / onProvinceChange"| APP
    SB -->|"predictVnptCellRisk(station)"| API
    APP -->|"stations, clusters, selectedCluster, mapFocus"| MAP["MapContainer.jsx (Võ Ngọc Quý)"]
```

### 3.1. Hợp đồng Props truyền từ `App.jsx` sang `Sidebar.jsx`

| Tên Prop | Kiểu dữ liệu | Ý nghĩa sử dụng |
|---|---|---|
| `stations` | `Array<Object>` | Danh sách Cell sau khi lọc theo 4 điều kiện (Rủi ro, Tỉnh, Nhóm A1, Từ khóa) |
| `allStations` | `Array<Object>` | Toàn bộ danh sách Cell dùng để gom đủ 3 Cell con theo cùng `node_name` |
| `clusters` | `Array<Object>` | Danh sách Cụm suy giảm Tầng 3 đã lọc theo tỉnh đang chọn |
| `selectedCluster` | `Object \| null` | Cụm Tầng 3 đang được người vận hành chọn để đánh dấu viền nổi bật |
| `onSelectCluster` | `Function` | Hàm callback khi bấm vào cụm -> cập nhật `selectedCluster` và kích hoạt `mapFocus` (`flyTo`) |
| `a4Stats` | `Object \| null` | Dữ liệu thống kê 7 cờ A4 (`a4_error_cells`, `total_violations`, `data[]`) |
| `selectedStation` | `Object \| null` | Cell đang được chọn để đồng bộ highlight giữa Sidebar và bản đồ |
| `onSelectStation` | `Function` | Hàm callback khi bấm thẻ Cell hoặc 1 trong 3 Cell con cùng trạm |

### 3.2. Hợp đồng Props bàn giao từ `App.jsx` sang `MapContainer.jsx` (Võ Ngọc Quý)

| Tên Prop | Kiểu dữ liệu | Mục đích bàn giao cho lớp bản đồ |
|---|---|---|
| `clusters` | `Array<Object>` | Mảng cụm đã chuẩn hóa từ `extractClusterZonesForMap()` gồm `position: [lat, lng]`, `center_lat`, `center_lng`, `radius_meters`, `degraded_cell_count`, `vh_cell_count`, `kt_cell_count`, `a4_root_causes`, `cells` |
| `selectedCluster` | `Object \| null` | Trạng thái cụm đang chọn để bản đồ làm nổi bật vùng khoanh cụm tương ứng |
| `onSelectCluster` | `Function` | Callback đồng bộ ngược khi người dùng bấm trực tiếp vào vùng cụm trên bản đồ |
| `mapFocus` | `{ center, zoom, ts }` | Tọa độ tâm `[lat, lng]` và mức phóng đại `zoom: 14` giúp `MapViewportController` tự động `flyTo` ngay khi bấm cụm ở Sidebar |

---

## 4. Tích hợp Tầng Dịch vụ API và Cơ chế Dự phòng Offline

Mọi lời gọi API đi qua `frontend-webgis/src/services/api.js` do Đỗ Ngọc Lân bàn giao. Để giao diện luôn vận hành liên tục khi Backend cổng `5000` hoặc Docker chưa khởi động, mỗi API đều có cơ chế dự phòng tương ứng:

| Nghiệp vụ | Hàm gọi từ `services/api.js` | Endpoint Backend | Cơ chế Dự phòng (Offline Fallback) |
|---|---|---|---|
| Danh sách Cell 1 Trạm - 3 Cell | `getVnptCellsGeoJSON()` + `extractStationCoordinates()` | `GET /api/spatial/cells-geojson` | Sử dụng mảng `mockStations` trong `data/mockStations.js` |
| Cụm khu vực suy giảm Tầng 3 | `getDegradedClustersGeoJSON()` + `extractClusterZonesForMap()` | `GET /api/spatial/clusters-geojson` | Sử dụng mảng `mockDegradedClusters` (4 cụm tại `CTO`, `BTE`, `AGG`, `HCM`) trong `data/mockStations.js` |
| Thống kê 7 cờ nguyên nhân gốc A4 | `getA4BreakdownStats({ province_code })` | `GET /api/stats/a4-breakdown` | Hàm `buildLocalA4Breakdown()` tại `App.jsx` tính toán từ `a4_flags` của `allStations`, giữ đủ 7 mục cố định |
| Dự báo rủi ro AI cho từng Cell | `predictVnptCellRisk(station)` | `POST /api/analytics/predict-cell` | Hàm `buildOfflinePrediction()` tại `Sidebar.jsx` đánh giá theo ngưỡng KPI VNPT và gắn nhãn `Dự phòng cục bộ (Offline)` |

---

## 5. Luồng Tương tác Điều hành NOC

1. **Chọn Tỉnh (`CTO`, `BTE`, `AGG`, `HCM`)**: Đồng thời lọc danh sách Cell, lọc danh sách Cụm Tầng 3, tải lại bảng thống kê 7 cờ A4 theo đúng mã tỉnh và di chuyển tâm bản đồ tới tỉnh đó.
2. **Chọn Cụm suy giảm Tầng 3**: Bấm vào bất kỳ thẻ cụm nào trong mục "Khu vực suy giảm tập trung (Tầng 3)", `App.jsx` gọi `handleSelectCluster()` đặt `mapFocus = { center: [center_lat, center_lng], zoom: 14 }`, giúp bản đồ tự động bay mượt (`flyTo`) tới đúng tâm vùng suy giảm.
3. **Chuyển nhanh giữa 3 Cell con trong cùng 1 Trạm eNodeB**: Bấm trực tiếp vào từng thẻ `CELL_NAME` (`11`, `12`, `13`) nằm trong hàng Cell cùng trạm để chọn nhanh Cell tương ứng trên bản đồ.
4. **Bấm nút "Dự báo AI" trên thẻ Cell**: Sự kiện bấm nút gọi `event.stopPropagation()` để không kích hoạt lại di chuyển bản đồ, chuyển nút sang trạng thái `Đang dự báo AI...`, gọi `predictVnptCellRisk(station)` và hiển thị kết quả gồm mức rủi ro tiếng Việt, phần trăm nguy cơ, phòng ban xử lý (`Phòng Vận hành` / `Phòng Kỹ thuật`), khuyến nghị chi tiết và nguồn dữ liệu AI.

---

## 6. Kiểm thử Xác nhận và Bàn giao Tích hợp

### 6.1. Các hạng mục đã kiểm thử
- Chạy biên dịch sản phẩm `npm run build` tại `frontend-webgis/` đảm bảo 0 lỗi cú pháp và 0 lỗi import.
- Kiểm thử chế độ **Mẫu VNPT (Offline)**: Xác nhận hiển thị đủ 4 cụm `mockDegradedClusters`, bảng thống kê 7 cờ A4 phân biệt đúng `a4_error_cells` và `total_violations`, bấm cụm bản đồ tự `flyTo`, bấm nút **Dự báo AI** trả kết quả dự phòng rõ ràng.
- Kiểm thử chế độ **Tự động (API Live)** khi bật Backend cổng `5000`: Xác nhận đồng bộ dữ liệu thật từ `/api/spatial/cells-geojson`, `/api/spatial/clusters-geojson`, `/api/stats/a4-breakdown` và `/api/analytics/predict-cell`.
- Rà soát sạch toàn bộ mã nguồn và tài liệu: Không chứa icon hoặc emoji, không chỉnh sửa thư mục `components/Map/`.

### 6.2. Bàn giao cho bước tiếp theo
- **Võ Ngọc Quý (Web GIS Engineer)**: Tiếp nhận trực tiếp các prop `clusters`, `selectedCluster`, `onSelectCluster` đã được truyền sẵn từ `App.jsx` vào `MapContainer.jsx` để hiển thị vòng tròn khoanh vùng Cụm suy giảm Tầng 3 trên bản đồ Leaflet.
- **Nguyễn Ngọc Duy (Tech Lead)**: Kiểm duyệt Pull Request từ nhánh `feature/truong-noc-cluster-predict` để gộp vào nhánh `main`.