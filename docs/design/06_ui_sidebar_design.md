# Thiết kế Giao diện Điều hành Sidebar NOC v2, Đồng bộ Dashboard Web GIS và Wireframe Mở rộng

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả thiết kế kỹ thuật cho phân hệ **Giao diện Điều hành Sidebar NOC v2 (`Sidebar.jsx`, `Sidebar.css`)**, tầng **Điều phối Trạng thái Dashboard (`App.jsx`)** và **bộ Wireframe giao diện mở rộng Giai đoạn Tuần 7 đến Tuần 12 (`docs/design/assets/wireframes/`)** trong hệ thống **VNPT NetGuard AIOps**.

Phạm vi công việc đảm bảo hiển thị xuyên suốt mô hình xử lý 3 tầng của VNPT NET kết hợp hai tính năng nâng cao trọng tâm của Tuần 6:
1. **Tầng 1 (A1 - Phát hiện suy giảm và bộ lọc đèn LED)**: Hiển thị cấu trúc **1 Trạm eNodeB - 3 Cell (`11, 12, 13`)**, bộ lọc theo Tỉnh (`CTO`, `BTE`, `AGG`, `HCM`) và 4 đèn lọc trạng thái (`Tất cả`, `Vận hành - Đỏ`, `Kỹ thuật - Vàng`, `Ổn định - Xanh`).
2. **Tầng 2 (A4 - Thống kê nguyên nhân gốc rễ)**: Hiển thị bảng thống kê 7 cờ A4 đồng bộ với API `GET /api/stats/a4-breakdown` của Võ Anh Thao, phân biệt rõ số Cell có cờ A4 (`a4_error_cells`) và tổng lượt vi phạm (`total_violations`).
3. **Tầng 3 (Spatial GIS - Cụm khu vực suy giảm tập trung)**: Hiển thị danh sách cụm suy giảm từ PostGIS (`GET /api/spatial/clusters-geojson`), bấm chọn cụm bản đồ tự động `flyTo` tới tâm sự cố và bàn giao trực tiếp prop `clusters` sang `MapContainer.jsx`.
4. **Tính năng #4 - Bảng xếp hạng ưu tiên cứu hỏa P1 / P2 / P3**: Bổ sung Tab **Ưu tiên** trên Sidebar hiển thị danh sách Cell xếp hạng theo điểm ưu tiên thiệt hại thuê bao (`P1 - Đỏ`, `P2 - Cam`, `P3 - Vàng`), bấm vào Cell nào bản đồ tự động `flyTo` tới đúng tọa độ Cell đó.
5. **Tính năng #8 - Panel chẩn đoán nguyên nhân lỗi Cell (`RRC / S1 / E-RAB / NONE`)**: Tự động hiển thị khi kỹ sư NOC chọn bất kỳ Cell nào, thể hiện đầy đủ mã chẩn đoán, phòng phụ trách, phương án (`Fix từ xa` / `Đi hiện trường`), lý do tiếng Việt, số Cell ảnh hưởng cùng trạm và cảnh báo thiếu dữ liệu đồng bộ.

### 1.1. Danh sách tệp thuộc phạm vi quản lý
- `frontend-webgis/src/App.jsx`
- `frontend-webgis/src/components/Sidebar.jsx`
- `frontend-webgis/src/components/Sidebar.css`
- `docs/design/06_ui_sidebar_design.md`
- `docs/design/assets/wireframes/wireframe_01_time_to_breach_kpi12h.png`
- `docs/design/assets/wireframes/wireframe_02_xai_whatif.png`
- `docs/design/assets/wireframes/wireframe_03_war_room.png`

Nguyên tắc phân tách mã nguồn: Không chỉnh sửa thư mục `frontend-webgis/src/components/Map/` (Võ Ngọc Quý) và không chỉnh sửa `frontend-webgis/src/services/api.js` (Đỗ Ngọc Lân) nhằm đảm bảo không phát sinh xung đột khi kiểm thử tích hợp End-to-End.

---

## 2. Cấu trúc Phân khu Giao diện Sidebar NOC v2

Thanh Sidebar giữ thiết kế nền tối chuẩn trung tâm điều hành (NOC Dark Theme), rộng `342px` trên màn hình máy tính và tự chuyển sang khung ngang `48vh` trên màn hình dưới `960px`. Vùng điều khiển phía trên cố định; vùng hiển thị bên dưới chia thành 4 Tab độc lập kèm Panel chẩn đoán nổi ở đầu vùng cuộn khi có Cell đang chọn.

| Thứ tự | Thành phần UI | Vùng bố cục | Chức năng chính |
|---|---|---|---|
| 1 | Header thương hiệu & nguồn dữ liệu | Cố định trên | Hiển thị tổng số Cell đang lọc, tổng số Trạm eNodeB và nhãn trạng thái (`API Live` / `Mẫu VNPT`) |
| 2 | Ô tìm kiếm nhanh | Cố định trên | Tìm kiếm theo `cell_name`, `node_name`, `station_name`, `station_code` hoặc mã tỉnh `province_code` |
| 3 | Thanh lọc Tỉnh | Cố định trên | Lọc nhanh `ALL`, `CTO`, `BTE`, `AGG`, `HCM`, đồng bộ di chuyển bản đồ và lọc lại bảng Ưu tiên + A4 + Cụm |
| 4 | Thanh 4 đèn LED trạng thái | Cố định trên | Lọc theo `Tất cả`, `Vận hành (A1_rule_vh)`, `Kỹ thuật (A1_rule_kt)`, `Ổn định (NORMAL)` kèm bộ đếm |
| 5 | Thanh chuyển 4 Tab (2x2) | Cố định trên | Chuyển nhanh giữa `Ưu tiên`, `Cell & AI`, `Cụm Tầng 3`, `Lỗi A4` |
| 6 | Panel chẩn đoán Cell (#8) | Đầu vùng cuộn (hiện khi chọn Cell) | Hiển thị mã `RRC / S1 / E-RAB / NONE`, phòng xử lý, `Fix từ xa / Đi hiện trường`, lý do tiếng Việt, số Cell ảnh hưởng cùng trạm, mốc KPI và nút Đóng |
| 7 | Tab Ưu tiên P1/P2/P3 (#4) | Vùng cuộn | Bộ lọc `Tất cả / P1 Đỏ / P2 Cam / P3 Vàng`, danh sách Cell xếp hạng giảm dần theo điểm ưu tiên; bấm vào bản đồ bay `flyTo` |
| 8 | Tab Cell & AI / Cụm Tầng 3 / Lỗi A4 | Vùng cuộn | Hiển thị thẻ 1 Trạm - 3 Cell kèm nút Dự báo AI, danh sách Cụm suy giảm PostGIS và bảng 7 cờ A4 |

---

## 3. Luồng Thao tác, Tích hợp API và Xử lý Trạng thái Loading / Lỗi

`App.jsx` quản lý tập trung toàn bộ trạng thái lọc, danh sách Cell, Cụm Tầng 3, Thống kê A4, Bảng ưu tiên P1/P2/P3 và kết quả Chẩn đoán Cell.

```mermaid
flowchart LR
    API["services/api.js (Đỗ Ngọc Lân)"] --> APP["App.jsx (Điều phối State)"]
    MOCK["Mock chuẩn Hợp đồng Tài liệu 04"] --> APP
    APP -->|"priorityList, diagnosisData, diagnosisLoading, stations, clusters, a4Stats"| SB["Sidebar.jsx"]
    SB -->|"onSelectPriorityCell / onSelectStation / onSelectCluster"| APP
    SB -->|"predictVnptCellRisk(station)"| API
    APP -->|"stations, clusters, selectedStation, mapFocus"| MAP["MapContainer.jsx (Võ Ngọc Quý)"]
```

### 3.1. Luồng thao tác Tab Ưu tiên P1/P2/P3 (#4)
1. **Kích hoạt tải dữ liệu:** Khi khởi tạo Dashboard hoặc khi người vận hành đổi Tỉnh (`ALL`, `CTO`, `BTE`, `AGG`, `HCM`), `useEffect` tại `App.jsx` kích hoạt tải bảng xếp hạng ưu tiên.
2. **API gọi tới và chuyển đổi Mock -> API:**
   - Tự kiểm tra `typeof apiService.getPriorityRanking === "function"` (qua `import * as apiService from "./services/api"`).
   - Khi Đỗ Ngọc Lân bàn giao `getPriorityRanking(params)` trong `services/api.js`, hệ thống gọi `GET /api/priority/ranking?province=<MA_TINH>`.
   - Trước mốc 11/12 hoặc ở chế độ `MOCK`, hệ thống dùng `buildMockPriorityRanking()` tính điểm chuẩn theo công thức Mục 8.4 tài liệu `04` (`0.40*S_sub + 0.30*S_vip + 0.20*S_risk + 0.10*S_scope`), phân hạng `P1 >= 75` (Đỏ), `45 <= P2 < 75` (Cam), `P3 < 45` (Vàng).
3. **Trạng thái Loading / Rỗng / Lỗi:**
   - **Đang tải (`loading = true`):** Bảng dữ liệu chính đồng bộ song song, giữ giao diện ổn định không bị chớp trắng.
   - **Lỗi kết nối hoặc API trả rỗng (`400 / 500 / Network Error`):** Khối `catch` trong `App.jsx` tự động chuyển về `buildMockPriorityRanking()` từ danh sách `allStations` hiện có để bảng ưu tiên không bị gián đoạn ca trực.
   - **Không khớp bộ lọc (`filteredPriorityList.length === 0`):** Hiển thị thông báo *"Không có Cell ưu tiên khớp điều kiện lọc hiện tại."*
4. **Tương tác chọn Cell ưu tiên:** Khi kỹ sư bấm vào 1 thẻ `P1 / P2 / P3`, `Sidebar.jsx` gọi `onSelectPriorityCell(item)` -> `App.jsx` đồng thời chọn Cell đó (`setSelectedStation`) để bật **Panel Chẩn đoán** và cập nhật `mapFocus = { center: [lat, lng], zoom: 15 }` giúp bản đồ tự bay `flyTo` tới đúng tọa độ Cell.

### 3.2. Luồng thao tác Panel Chẩn đoán lỗi Cell (#8)
1. **Kích hoạt chẩn đoán:** Khi kỹ sư chọn bất kỳ Cell nào (từ Tab `Ưu tiên`, Tab `Cell & AI`, hoặc bấm trực tiếp chấm tròn Cell trên Bản đồ), `selectedStation` thay đổi và kích hoạt `useEffect` chẩn đoán trong `App.jsx`.
2. **API gọi tới và chuyển đổi Mock -> API:**
   - Tự kiểm tra `typeof apiService.getDiagnosis === "function"`.
   - Khi Đỗ Ngọc Lân bàn giao `getDiagnosis(cellName)` trong `services/api.js`, hệ thống gọi `GET /api/diagnosis/:cellName`.
   - Trước mốc 11/12 hoặc khi ở chế độ `MOCK`, hệ thống dùng `buildMockDiagnosis()` chạy đúng cây quyết định `S1 -> RRC -> E-RAB -> NONE` theo Mục 7 tài liệu `04`.
3. **Trạng thái Loading / Lỗi và trường hợp biên (Mục 10.4 tài liệu 04):**
   - **Đang tải (`diagnosisLoading = true`):** Panel hiển thị dòng trạng thái *"Đang chạy cây chẩn đoán nguyên nhân Cell..."* ngay dưới tiêu đề Cell.
   - **Lỗi API (`400 / 404 / 422 / 500` hoặc mất mạng):** Khối `catch` chuyển sang dự phòng `buildMockDiagnosis()` và luôn giải phóng trạng thái `setDiagnosisLoading(false)` trong `finally` để không treo giao diện.
   - **Thiếu dữ liệu so sánh trạm (`complete_station_data === false`):** Hiển thị hộp cảnh báo vàng *"Chưa đủ dữ liệu so sánh phạm vi ảnh hưởng (trạm chưa đủ 3 Cell cùng khung giờ)."*
   - **Suy giảm nhưng chưa rõ nguyên nhân (`diagnosis === "NONE"` và `is_anomaly === true`):** Hiển thị nhãn *"Chưa xác định nguyên nhân"* và trạng thái *"Cần theo dõi thêm"*, không báo nhầm là mạng bình thường.
4. **Đóng Panel:** Người vận hành bấm nút **Đóng** gọi `onClearSelectedStation()` để ẩn Panel và giải phóng không gian cuộn.

---

## 4. Quy ước Màu sắc Trực quan NOC v2

| Phân loại | Hạng / Mã | Mã màu quy chuẩn | Ý nghĩa vận hành |
|---|---|---|---|
| Bảng ưu tiên (#4) | `P1` | Đỏ (`#ef4444`) | Cứu hỏa khẩn cấp, SLA phản hồi 15 phút / xử lý 2 giờ |
| Bảng ưu tiên (#4) | `P2` | Cam (`#f97316`) | Ưu tiên cao, SLA phản hồi 30 phút / xử lý 4 giờ |
| Bảng ưu tiên (#4) | `P3` | Vàng (`#eab308`) | Theo dõi và tối ưu tham số, SLA xử lý 8 giờ |
| Chẩn đoán (#8) | `S1` | Đỏ (`#ef4444`) | Nghi sự cố truyền dẫn chung cấp trạm -> Đi hiện trường |
| Chẩn đoán (#8) | `RRC` | Cam (`#f97316`) | Nghi sự cố cục bộ hướng phát sóng / ăng-ten -> Đi hiện trường |
| Chẩn đoán (#8) | `E-RAB` | Vàng (`#eab308`) | Lỗi rớt kênh lưu lượng -> Fix từ xa |

---

## 5. Thiết kế Wireframe và Luồng Thao tác Màn hình Tuần 7 trở đi

### 5.1. Lý do lựa chọn thư viện biểu đồ Recharts cho giai đoạn Tuần 7–10
Cho các biểu đồ xu hướng KPI 12 giờ (`LineChart` + đường ngưỡng cảnh báo `ReferenceLine`) và biểu đồ giải thích AI XAI (`BarChart` ngang), phân hệ Frontend lựa chọn thư viện **Recharts** vì 4 lý do kỹ thuật:
1. **Tương thích trực tiếp với React + Vite:** Recharts xây dựng hoàn toàn theo mô hình Component khai báo bằng JSX (`<LineChart>`, `<BarChart>`, `<ReferenceLine>`, `<Tooltip>`), đồng bộ tự nhiên với React 19 đang dùng trong `frontend-webgis` mà không cần thao tác DOM thủ công.
2. **Tự co giãn khung nhìn (`ResponsiveContainer`):** Phù hợp cho bố cục chia cột của giao diện NOC (Sidebar hẹp, Panel chi tiết hoặc Modal War-Room) mà không bị vỡ trục hay tràn chữ.
3. **Hỗ trợ trực tiếp đường ngưỡng và vùng dự báo:** Component `<ReferenceLine>` và `<ReferenceArea>` cho phép vẽ nhanh ngưỡng cảnh báo CSSR 95% và vùng dự báo `T+1h..T+3h` trên cùng một đồ thị.
4. **Dễ tùy biến NOC Dark Theme & nhẹ hơn D3 thuần:** Dựng đồ họa SVG sắc nét, dễ đồng bộ bảng màu tối (`#0b1220`, `#38bdf8`, `#ef4444`) và rút ngắn thời gian triển khai so với viết D3.js thủ công.

---

### 5.2. Màn hình Đồng hồ Time-to-Breach và Biểu đồ KPI 12 giờ (#7 - Tuần 7)

![Wireframe 01 - Đồng hồ Time-to-Breach và Biểu đồ xu hướng KPI 12 giờ](assets/wireframes/wireframe_01_time_to_breach_kpi12h.png)

**Luồng thao tác của kỹ sư NOC:**
1. Từ Tab **Ưu tiên (P1/P2/P3)** hoặc trên bản đồ Web GIS, kỹ sư chọn một Cell đang có xu hướng suy giảm (ví dụ `4G-CRA032M11-CTO`).
2. Hệ thống gọi song song `GET /api/analytics/cell-history/:cellName?hours=12` và `POST /predict/time-to-breach`.
3. Đồng hồ **Time-to-Breach** hiển thị thời gian đếm ngược còn lại trước khi chỉ số `CSSR` hoặc `Service Drop` chạm ngưỡng sập KPI (ví dụ `01:48:00`), kèm độ tin cậy của mô hình `LSTM`.
4. Biểu đồ đường KPI 12 giờ (vẽ bằng `Recharts LineChart`) biểu diễn dữ liệu lịch sử (`T-11h` đến `T0`) bằng nét liền xanh dương, vùng dự báo (`T+1h` đến `T+3h`) bằng nét đứt đỏ và đường ngưỡng cảnh báo ngang `95%` (`ReferenceLine`).
5. Từ màn hình này, kỹ sư có thể chuyển ngay sang phân tích **XAI Giải thích AI** hoặc bấm **Tạo Phiếu điều phối SLA P1**.

---

### 5.3. Màn hình Biểu đồ Giải thích AI (XAI) và Giả lập What-If (#2b, #3 - Tuần 10)

![Wireframe 02 - Biểu đồ XAI giải thích AI và Giả lập What-If lưu lượng](assets/wireframes/wireframe_02_xai_whatif.png)

**Luồng thao tác của kỹ sư NOC:**
1. Khi bấm **Mở panel XAI Giải thích AI** trên thẻ Cell hoặc màn hình Time-to-Breach, khung bên trái vẽ biểu đồ cột ngang (`Recharts BarChart layout="vertical"`) biểu diễn tỷ lệ phần trăm đóng góp (SHAP) của từng nhóm chỉ số (`CSSR`, `Service Drop`, `CQI Bad Ratio`, `Handover Fail`, `Traffic Surge`) vào quyết định cảnh báo.
2. Dưới biểu đồ có hộp tóm tắt 3 gạch đầu dòng bằng tiếng Việt giúp kỹ sư hiểu ngay nguyên nhân chính mà không cần đọc log mô hình.
3. Ở khung bên phải (**Giả lập What-If**), kỹ sư chọn kịch bản tăng đột biến lưu lượng (`x1.5 Cao điểm`, `x3.0 Lễ Tết`, `x5.0 Sự kiện lớn`).
4. Bảng so sánh cập nhật tức thì sự thay đổi của `Traffic (GB/giờ)`, `User DL Throughput` và `Xác suất rủi ro AI`, đồng thời cảnh báo các Cell lân cận có nguy cơ tràn tải Domino và gợi ý chuyển sang **Phòng Tác Chiến War-Room**.

---

### 5.4. Màn hình Phòng Tác Chiến Digital Twin War-Room và SON San tải (#10, #9, #11 - Tuần 11-12)

![Wireframe 03 - Phòng tác chiến Digital Twin War-Room và SON San tải](assets/wireframes/wireframe_03_war_room.png)

**Luồng thao tác của kỹ sư NOC:**
1. **Cột 1 (Điều khiển giả lập và điều phối):** Kỹ sư chọn trạm mục tiêu để giả lập sự cố đứt trạm trong bán kính quét Domino (`3.000m`), xem danh sách trạm hàng xóm còn dư dung lượng và bấm nút **Áp dụng AI SON San tải**; bên dưới hiển thị mã phiếu sự cố (`INC-...`), trạng thái gửi Telegram và tọa độ dẫn đường GPS.
2. **Cột 2 (Sa bàn Web GIS và So sánh SON Trước vs Sau):** Bản đồ hiển thị vòng ảnh hưởng Domino quanh trạm sự cố và mũi tên hướng san tải sang trạm hàng xóm rảnh tải; bảng phía dưới đặt cạnh nhau hai thẻ **TRƯỚC KHI SAN TẢI** (đỏ) và **SAU KHI ÁP DỤNG SON** (xanh lá) để đối chiếu trực quan mức phục hồi `CSSR`, `Service Drop` và số thuê bao được khôi phục.
3. **Cột 3 (Đồng hồ SLA và Hậu kiểm tự động 2 giờ):** Theo dõi thời gian phản hồi, đếm ngược thời hạn xử lý theo hạng `P1/P2/P3` và tự động hậu kiểm KPI tại mốc `T+1h`, `T+2h` để chốt trạng thái `RESOLVED` (Đóng cảnh báo) hoặc `REOPENED` (Mở lại nếu KPI tái suy giảm).

---

## 6. Kiểm thử Xác nhận và Bàn giao End-to-End

### 6.1. Tiêu chí kiểm thử
- Chạy `npm run lint` tại `frontend-webgis/`: 0 lỗi ESLint (đảm bảo không vi phạm `react-hooks/set-state-in-effect` và `no-unused-vars`).
- Chạy `npm run build` tại `frontend-webgis/`: 0 lỗi biên dịch sản phẩm.
- Kiểm thử tương tác thực tế trên trình duyệt:
  - Tab **Ưu tiên** hiển thị đủ 3 hạng màu `P1 (Đỏ)`, `P2 (Cam)`, `P3 (Vàng)`, lọc theo hạng hoạt động chính xác, bấm Cell bản đồ tự bay `flyTo`.
  - Chọn bất kỳ Cell nào trên Tab Ưu tiên, Tab Cell & AI hoặc trên Bản đồ đều bật **Panel chẩn đoán** đúng định dạng tài liệu `04` (bao gồm kiểm tra `complete_station_data === false` và `diagnosis === "NONE"` khi `is_anomaly === true`).
- Kiểm tra toàn bộ tài liệu và 3 ảnh wireframe PNG trong `docs/design/assets/wireframes/`: 0 icon/emoji.

### 6.2. Bàn giao cho bước tiếp theo
- Mở Pull Request từ nhánh `feature/truong-priority-diagnosis-ui` sang `main` để **Nguyễn Ngọc Duy** kiểm thử End-to-End ngày 12/12 và đồng bộ khi **Đỗ Ngọc Lân** bàn giao `getPriorityRanking()`, `getDiagnosis()` trong `services/api.js`.

---

## 7. Cập nhật Triển khai Thực tế Tuần 7 (Nhánh `feature/truong-ttb-chart-playbook`)

### 7.1. Component Đồng hồ Time-to-Breach và Biểu đồ KPI 12 giờ (`TimeToBreachCard.jsx`)
- **Tệp triển khai:** `frontend-webgis/src/components/TimeToBreachCard.jsx` và `TimeToBreachCard.css` (sử dụng thư viện `recharts`).
- **Tích hợp API:** Khi người dùng chọn một Cell bất kỳ trên Sidebar hoặc Bản đồ, hệ thống gọi `getTimeToBreach(cellName)` (`GET /api/analytics/time-to-breach/:cellName`, tự động sử dụng dự phòng 12 giờ từ `services/api.js` khi tắt Backend).
- **Đồng hồ và màu trạng thái (`severity`):**
  - `CRITICAL` (Đỏ): `hours_to_breach <= 2` giờ hoặc đã chạm ngưỡng `0 giờ`.
  - `WARNING` (Cam): `2 < hours_to_breach <= 6` giờ.
  - `SAFE` (Xanh lá): `hours_to_breach` là `null` hoặc lớn hơn 6 giờ.
- **Biểu đồ Recharts 12 giờ và Dự báo `T+1h`, `T+3h`:** Dùng `ResponsiveContainer`, `LineChart`, `ReferenceLine` và `Tooltip` vẽ chuỗi lịch sử 12 giờ (nét liền xanh dương), nhánh dự báo `T+1h`, `T+3h` (nét đứt đỏ) và đường ngưỡng cảnh báo ngang (`95%` với CSSR, `5%` với Service Drop), hỗ trợ chuyển nhanh giữa hai biểu đồ `CSSR` và `Service Drop`.

### 7.2. Phác đồ Xử lý 4 Bước và Nút Chỉ đường Google Maps trên Panel Chẩn đoán (`#2a`)
- Tích hợp trực tiếp các trường `playbook_steps`, `estimated_minutes`, `action_mode` và `google_maps_url` từ API `GET /api/diagnosis/:cellName` của Võ Anh Thao (có bộ dự phòng 4 bước và liên kết Google Maps theo tọa độ Cell khi chạy Offline).
- Hiển thị đầy đủ Tỉnh/Thành (`Cần Thơ (CTO)`, `Bến Tre (BTE)`, `An Giang (AGG)`, `TP. Hồ Chí Minh (HCM)`), tọa độ trạm (`latitude, longitude`), thời gian xử lý dự kiến (`60 phút` / `90 phút` / `30 phút`), danh sách **4 bước xử lý đánh số 1-4** và nút **Mở Google Maps chỉ đường tới trạm** (mở tab mới tới `google_maps_url` với `rel="noopener noreferrer"`).

### 7.3. Chuẩn hóa Giải thích Tiếng Việt Phổ thông trên Giao diện (Đợt 3)
Nhằm giúp thành viên kiểm thử và giảng viên ngoài ngành viễn thông đọc hiểu trực quan mà vẫn giữ nguyên mã kỹ thuật VNPT NET, toàn bộ `TimeToBreachCard` và `Panel Chẩn đoán` áp dụng quy ước hiển thị song song:

| Mã chuyên môn VNPT | Giải thích tiếng Việt phổ thông hiển thị kèm trên UI |
|---|---|
| `CSSR` | `(Tỷ lệ kết nối thành công, chuẩn >= 95%)` |
| `Service Drop` | `(Tỷ lệ rớt mạng giữa chừng, chuẩn <= 5%)` |
| `Time-to-Breach` | Câu kết luận cụ thể: `"Dự kiến còn ~X giờ nữa chỉ số ... sẽ vượt ngưỡng sự cố nếu không xử lý."` hoặc `"KPI đang ổn định, chưa có nguy cơ chạm ngưỡng."` |
| `RRC` | `Lỗi sóng cục bộ tại 1 hướng ăng-ten` |
| `S1` | `Nghi đứt truyền dẫn hoặc lỗi nguồn cả trạm` |
| `E-RAB` | `Quá tải kết nối người dùng, có thể chỉnh cấu hình từ xa` |

### 7.4. Kiểm thử Xác nhận Tuần 7 và Bàn giao
- Không chỉnh sửa `MapContainer.jsx` hay bất kỳ tệp nào trong `components/Map/`.
- Chạy `npm run lint` tại `frontend-webgis/`: 0 lỗi, 0 cảnh báo.
- Chạy `npm run build` tại `frontend-webgis/`: thành công (`736 modules transformed`, `built in 1.41s`, 0 lỗi).
- Bàn giao: Mở Pull Request từ nhánh `feature/truong-ttb-chart-playbook` về `main` để **Nguyễn Ngọc Duy** kiểm thử End-to-End ngày 19/12.

---

## 8. Cập nhật Triển khai Midterm UI Suite (Nhánh `feature/truong-midterm-ui-suite`)

### 8.1. Chuông Cảnh báo Khẩn NOC và Gửi Cảnh báo Discord (`#5a` - `NotificationBell.jsx`)
- **Tệp triển khai:** `frontend-webgis/src/components/NotificationBell.jsx` và `NotificationBell.css`, gắn trực tiếp tại thanh Header của `Sidebar.jsx`.
- **Chức năng chính:**
  - Hiển thị nút chuông kèm badge đếm màu đỏ tổng hợp các Cell hạng `P1` hoặc mức độ `CRITICAL`.
  - Bấm mở dropdown liệt kê danh sách Cell khẩn cấp; bấm vào bất kỳ dòng nào sẽ gọi `onSelectPriorityCell` / `onSelectStation` để bản đồ tự bay `flyTo` tới đúng tọa độ trạm và mở Panel Chẩn đoán.
  - Bấm nút **Gửi cảnh báo Discord** gửi gói tin cảnh báo qua hàm dịch vụ `sendDiscordAlert` hoặc `POST /api/alerts/discord`, có trạng thái đang gửi và thông báo phản hồi an toàn khi chưa cấu hình `DISCORD_WEBHOOK_URL` (`SKIPPED_NO_WEBHOOK`).

### 8.2. Bảng Đề xuất San tải AI SON Before vs After (`#9` - Trong Panel Chẩn đoán)
- Bổ sung mục **Đề xuất San tải AI (SON - #9)** ngay bên dưới Phác đồ 4 bước trong Panel Chẩn đoán của `Sidebar.jsx`, đồng bộ 100% cấu trúc dữ liệu của `ai-service/son_optimizer.py` (Lương Tâm Như).
- Hiển thị lý do tiếng Việt, Cell hàng xóm rảnh tải (`recommended_target_cell`), tỷ lệ san tải (`offload_pct`, `transfer_gb`), bảng đối chiếu **Before vs After (SON)** trên 4 chỉ số (`Tải Cell nguồn`, `Tải Cell đích`, `CSSR nguồn`, `Service Drop nguồn`).
- Nút **Hiển thị tia san tải trên bản đồ** kích hoạt callback `onShowSonOnMap(sonData)` để sẵn sàng đồng bộ lớp tia san tải với bản đồ Web GIS của Võ Ngọc Quý mà không chỉnh sửa `components/Map/`.

### 8.3. Biểu đồ Giải thích Quyết định AI - Explainable AI (`#2b` - `XaiChartCard.jsx`)
- **Tệp triển khai:** `frontend-webgis/src/components/XaiChartCard.jsx` và `XaiChartCard.css`, gắn trong khu vực chi tiết Cell đang chọn ngay dưới `TimeToBreachCard`.
- Sử dụng thư viện **Recharts** (`ResponsiveContainer`, `BarChart layout="vertical"`, `Bar`, `Cell`, `Tooltip`) vẽ biểu đồ cột ngang thể hiện tỷ trọng `% đóng góp` (tổng 100%) của 4 nhóm yếu tố (`CSSR`, `Service Drop`, `Tải giờ cao điểm`, `Cờ A1/A4`) theo đúng hợp đồng `ai-service/xai_explainer.py`, phân biệt màu đỏ (kéo rủi ro tăng) và xanh lá (giữ mạng ổn định) kèm câu tóm tắt tiếng Việt `summary_vn`.

### 8.4. Thanh Giả lập Đột biến Lưu lượng Lễ Tết / Sự kiện (`#3` - `1x | x1.5 | x3 | x5`)
- Tích hợp thanh chọn nhanh **Giả lập Lễ Tết (`1x | x1.5 | x3 | x5`)** ngay trên Sidebar, đồng bộ công thức mô phỏng `ai-service/what_if_simulator.py` và hỗ trợ prop điều phối `surgeMultiplier`, `onSurgeMultiplierChange` cho kiểm thử End-to-End.
- Khi chọn `x1.5`, `x3` hoặc `x5`, hiển thị ngay khung kết quả gồm **số Cell mới bị quá tải (`newly_degraded_count`)**, số Cell `HIGH` / `MEDIUM` và danh sách **Top 5 Cell nguy cơ sập trước** (bấm vào từng Cell để di chuyển bản đồ tới trạm).

### 8.5. Kiểm thử Xác nhận và Bàn giao Trước Mốc Đóng băng Code 22/12
- Phạm vi tệp bàn giao: `NotificationBell.jsx/.css`, `XaiChartCard.jsx/.css`, `Sidebar.jsx/.css` và `docs/design/06_ui_sidebar_design.md` (0 chỉnh sửa `MapContainer.jsx` hay thư mục `components/Map/`, 0 icon/emoji).
- Đạt `npm run lint` (0 lỗi ESLint) và `npm run build` thành công.
- Mở Pull Request từ nhánh `feature/truong-midterm-ui-suite` về `main` để **Nguyễn Ngọc Duy** kiểm thử End-to-End và đồng bộ `onShowSonOnMap`, `surgeMultiplier` với bản đồ của Võ Ngọc Quý.