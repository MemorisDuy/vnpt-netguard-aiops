# HỒ SƠ PHÂN TÍCH VÀ THIẾT KẾ GIẢI PHÁP TỔNG THỂ
## Đề tài N3.2: Hệ thống Dự báo Khu vực có Nguy cơ Suy giảm Chất lượng Mạng (VNPT NetGuard AIOps)

**Chương trình:** Học kỳ Doanh nghiệp UTH – VNPT NET  
**Thực hiện:** Nhóm 5 – VNPT 1 (7 thành viên)  
**Nhóm trưởng điều phối & Tổng hợp:** Nguyễn Ngọc Duy (MSSV: 052205011809)  
**Phiên bản:** v1.0 – Mốc Thiết kế Giải pháp Tuần 6 (06/12 – 12/12/2026)

---

## Chương 1. Tổng quan Đề tài và Phạm vi Giải pháp

### 1.1. Bối cảnh và Bài toán thực tế tại VNPT NET
Trong vận hành mạng truy nhập vô tuyến 4G LTE diện rộng với hàng nghìn Cell hoạt động liên tục 24/7, việc giám sát thủ công qua các bảng số liệu rời rạc khiến kỹ sư Trung tâm Điều hành Mạng (NOC) gặp ba thách thức lớn:
1. Khó phát hiện sớm xu hướng suy giảm âm ỉ theo chuỗi thời gian trước khi sự cố bùng phát diện rộng.
2. Mất nhiều thời gian khoanh vùng không gian khi nhiều Cell lân cận cùng suy giảm và khó phân biệt nhanh giữa hiện tượng **lõm sóng vật lý** với **nghẽn tải lưu lượng**.
3. Thiếu công cụ xếp hạng mức độ ưu tiên theo thiệt hại thuê bao thực tế và phân tách rõ trách nhiệm xử lý giữa **Phòng Vận hành** và **Phòng Kỹ thuật**.

### 1.2. Mục tiêu và Phạm vi hệ thống
Hệ thống **VNPT NetGuard AIOps** giải quyết trọn vẹn bài toán theo mô hình nghiệp vụ **3 Tầng của VNPT NET** trên quy chuẩn **1 Trạm eNodeB – 3 Cell định hướng (Sector 11, 12, 13)** tại 4 tỉnh/thành phía Nam (`TP. Hồ Chí Minh`, `Cần Thơ`, `Bến Tre`, `An Giang`):
- **Tầng 1 (Phát hiện suy giảm A1):** Giám sát 5 nhóm chỉ số KPI cốt lõi (`cssr`, `service_drop_all`, `traffic_down`, `traffic_up`, `user_dl_avg_thput`) kết hợp mô hình Học máy `XGBoost`.
- **Tầng 2 (Dự báo chuỗi & Chẩn đoán nguyên nhân gốc A4):** Phân tích cửa sổ trượt 12 giờ trên 7 cờ nguyên nhân gốc (`RRC`, `S1`, `E-RAB`, `Handover`) bằng mạng Học sâu `PyTorch LSTM` và Cây chẩn đoán lỗi liên phòng ban.
- **Tầng 3 (Khoanh vùng không gian & Điều phối cứu hỏa NOC):** Gom cụm không gian trên `PostGIS`, trực quan hóa quạt phủ sóng 3 cánh trên bản đồ `Web GIS`, chấm điểm ưu tiên `P1/P2/P3` và điều phối xử lý theo cam kết `SLA`.

### 1.3. Tổ chức hồ sơ thiết kế mô-đun
Hồ sơ tổng thể này hợp nhất và đồng bộ xuyên suốt 07 tài liệu thiết kế thành phần trong thư mục `docs/design/`:
- `01_architecture_and_db.md`: Kiến trúc Microservices, CSDL PostGIS v2, API Ưu tiên P1/P2/P3 & Thiết kế Ticket/Telegram (Nguyễn Ngọc Duy).
- `02_data_etl_design.md`: Thiết kế Pipeline ETL, Từ điển dữ liệu v2, phổ CQI & phân loại vùng phủ sóng (Nguyễn Thị Thanh Thúy).
- `03_ai_model_design.md`: Thiết kế mô hình AI kép (XGBoost + LSTM), Time-to-Breach, XAI & What-If (Lương Tâm Như).
- `04_api_contract_and_workflow.md`: Cây chẩn đoán lỗi, quy trình vận hành SLA & Hợp đồng RESTful API (Võ Anh Thao).
- `05_spatial_gis_design.md`: Truy vấn không gian PostGIS, hình học quạt phủ sóng 3 cánh, Domino & SON san tải (Đỗ Ngọc Lân).
- `06_ui_sidebar_design.md`: Thiết kế giao diện bảng điều khiển NOC, luồng tương tác & Wireframe mở rộng (Minh Trường).
- `07_webgis_layers_design.md`: Thiết kế các lớp bản đồ số Web GIS, lớp quạt sóng & lớp bảo vệ chủ quyền Việt Nam (Võ Ngọc Quý).

### 1.4. Phân rã Tác nhân và Sơ đồ Use Case Tổng thể

Hệ thống phục vụ 03 nhóm tác nhân chính trong quy trình vận hành mạng VNPT NET 2:

| Tác nhân (Actor) | Vai trò nghiệp vụ | Các Use Case chính |
|---|---|---|
| **Kỹ sư Vận hành NOC** | Giám sát 24/7 trên trung tâm điều hành Web GIS | Xem bản đồ cụm suy giảm & quạt phủ sóng 3 cánh; Lọc danh sách ưu tiên P1/P2/P3; Chẩn đoán lỗi RRC/S1/E-RAB; Chạy dự báo AI & What-If; Tạo/cập nhật Ticket điều phối |
| **Kỹ sư Kỹ thuật Hiện trường** | Tiếp nhận lệnh điều phối đi xử lý tại trạm BTS | Nhận cảnh báo Telegram/Ticket ưu tiên P1/P2; Xem phác đồ xử lý & mở dẫn đường GPS Google Maps tới trạm; Xác nhận hoàn thành để kích hoạt hậu kiểm SLA 2 giờ |
| **Hệ thống AI & Cảnh báo Tự động** | Tác nhân nền chạy định kỳ & phản hồi thời gian thực | Thu thập & chuẩn hóa KPI/CQI (ETL); Dự báo A1/A4 (XGBoost + LSTM) & Time-to-Breach; Phát hiện Domino & đề xuất san tải SON; Tự động hậu kiểm KPI sau 2 giờ |

```mermaid
flowchart LR
    NOC(["Kỹ sư Vận hành NOC"])
    FIELD(["Kỹ sư Hiện trường"])
    AISYS(["Hệ thống AI & Cảnh báo"])

    subgraph SYS["Hệ thống VNPT NetGuard AIOps"]
        UC1(("UC1: Giám sát WebGIS & Quạt sóng 3 cánh"))
        UC2(("UC2: Xem xếp hạng ưu tiên P1/P2/P3"))
        UC3(("UC3: Chẩn đoán lỗi RRC / S1 / E-RAB"))
        UC4(("UC4: Dự báo AI, Time-to-Breach & XAI"))
        UC5(("UC5: Cảnh báo Domino & San tải SON"))
        UC6(("UC6: Điều phối Ticket, Telegram & GPS"))
        UC7(("UC7: Hậu kiểm SLA tự động sau 2 giờ"))
    end

    NOC --> UC1
    NOC --> UC2
    NOC --> UC3
    NOC --> UC4
    NOC --> UC5
    NOC --> UC6
    FIELD --> UC6
    FIELD --> UC7
    AISYS --> UC4
    AISYS --> UC5
    AISYS --> UC7
```

---

## Chương 2. Kiến trúc Tổng thể Hệ thống (Microservices 4 Phân hệ)

```mermaid
flowchart TB
    subgraph FE["1. Phân hệ Giao diện NOC (frontend-webgis :5173)"]
        MAP["Bản đồ số React-Leaflet (Quạt sóng 3 cánh, Cụm Tầng 3, Heatmap, Chủ quyền VN)"]
        SIDE["Bảng điều khiển NOC (Xếp hạng P1/P2/P3, Chẩn đoán lỗi, Dự báo AI)"]
    end

    subgraph BE["2. Phân hệ Điều phối & API Gateway (backend-service :5000)"]
        GW["AI Gateway (Timeout 3s + Fallback Rule Engine)"]
        SPATIAL["Spatial & Sector Service (GeoJSON, ST_DWithin, Clusters)"]
        PRIO["Priority & Diagnosis Engine (P1/P2/P3, RRC/S1/E-RAB)"]
    end

    subgraph AISVC["3. Phân hệ Dữ liệu & Dự báo AI (ai-service :8000)"]
        ETL["Pipeline ETL Ericsson 4G & Phổ CQI 0..15"]
        XGB["Mô hình XGBoost (Phân loại Tầng 1 - A1)"]
        LSTM["Mô hình PyTorch LSTM (Chuỗi 12h Tầng 2 - A4)"]
        TTB["Mô-đun Time-to-Breach & XAI / What-If"]
    end

    subgraph DATA["4. Phân hệ CSDL Không gian (database :5432)"]
        PG[("PostgreSQL 15 + PostGIS 3.4 (stations, network_cells, cell_kpi_history)")]
    end

    FE <-->|"HTTP REST / JSON"| BE
    BE <-->|"HTTP POST /predict/*"| AISVC
    BE <-->|"SQL / PostGIS GiST"| DATA
    ETL -->|"CSV Handoff / Seed"| DATA
```

**Nguyên tắc thiết kế cốt lõi:**
- **Tách biệt trách nhiệm (Separation of Concerns):** Giao diện chỉ giao tiếp duy nhất với `backend-service (:5000)`, không gọi trực tiếp vào CSDL hay `ai-service (:8000)`.
- **Chịu lỗi cao (Fault Tolerance):** Cổng AI Gateway áp dụng giới hạn thời gian chờ `3.000 ms`; nếu dịch vụ AI quá tải hoặc đang bảo trì, Backend tự động chuyển sang bộ luật chuẩn VNPT (`Fallback_VNPT_Rule_Engine`) để phiên trực NOC không bao giờ bị gián đoạn.
- **Bảo mật dữ liệu doanh nghiệp:** Toàn bộ kho mã nguồn công khai chỉ sử dụng dữ liệu mô phỏng đã ẩn danh (`SIM-01..SIM-08`) và mẫu chuẩn hóa, tuyệt đối không lưu trữ dữ liệu thô nội bộ của doanh nghiệp.

---

## Chương 3. Thiết kế Dữ liệu, Pipeline ETL và CSDL Không gian v2

*(Chi tiết kỹ thuật xem tại `01_architecture_and_db.md` và `02_data_etl_design.md`)*

1. **Nguồn dữ liệu và quy mô mô phỏng:** 60.456 bản ghi theo giờ của 24 Cell mô phỏng trải đều 4 tỉnh miền Nam kết hợp 9 Cell mẫu chuẩn trong `database/init.sql` (tổng cộng **33 Cell / 11 trạm eNodeB**).
2. **Trích xuất chỉ số vô tuyến v2:**
   - Tính trung bình có trọng số `cqi_avg` (`0..15`) và tỷ lệ mẫu sóng yếu `cqi_bad_ratio` (`CQI 0..6`) từ 16 cột phân phối `pmRadioUeRepCqiDistr_0..15`.
   - Gán nhãn `coverage_issue` tách biệt rõ `COVERAGE_HOLE` (`cqi_bad_ratio >= 30%` và `traffic_percent_hour < 80%`) với `CONGESTION` (`traffic_percent_hour >= 120%` và thông lượng suy giảm).
   - Bổ sung góc phương vị `azimuth_deg` (3 sector lệch nhau `120` độ trên mỗi trạm) và độ mở búp sóng `beamwidth_deg = 65` độ.
3. **Cấu trúc bảng chính trong PostGIS:**
   - `stations`: Lưu thông tin tổng quan cấp trạm BTS/eNodeB và chỉ mục `idx_stations_geom`.
   - `network_cells`: Lưu trạng thái mới nhất của 33 Cell, tọa độ `geom`, cấu hình quạt sóng (`azimuth_deg`, `beamwidth_deg`), phổ `CQI`, nhóm lỗi `a1_rule_group` và mảng cờ `a4_flags`.
   - `cell_kpi_history`: Lưu lịch sử chuỗi thời gian theo giờ phục vụ biểu đồ xu hướng 12 giờ, mô hình `LSTM` và dự báo `Time-to-Breach`.

---

## Chương 4. Thiết kế Kiến trúc Mô hình AI Kép và Phân tích Dự báo

*(Chi tiết kỹ thuật xem tại `03_ai_model_design.md`)*

1. **Kiến trúc AI Kép đang vận hành (`POST /predict/vnpt-cell`):**
   - **Tầng 1 – XGBoost (`xgboost_vnpt_a1.joblib`):** Phân loại bất thường tức thời trên 26 đặc trưng KPI và counter vô tuyến, sử dụng `SimpleImputer` và cân bằng lớp `scale_pos_weight` (đạt `F1 = 1.0000` trên tập Test 4 tỉnh).
   - **Tầng 2 – PyTorch LSTM (`lstm_vnpt_a4.pt`):** Mạng hồi quy chuỗi thời gian cửa sổ 12 giờ liên tiếp `(batch, 12, 26)` dự báo sớm nguy cơ xuất hiện cờ nguyên nhân gốc A4 (đạt `F1 = 0.8713`, `Recall = 0.9778`, vượt xa Baseline `0.3385`).
2. **Mở rộng AI Giai đoạn 2 (Tuần 6 – Tuần 10):**
   - Đánh giá bổ sung đặc trưng `cqi_avg`, `cqi_bad_ratio` vào tập huấn luyện trên nguyên tắc tách biệt nghiêm ngặt thời gian `Train / Validation / Test`.
   - **Time-to-Breach (`POST /predict/time-to-breach`):** Hồi quy xu hướng suy giảm trên cửa sổ 12 giờ gần nhất để ước lượng số giờ còn lại trước khi `CSSR` hoặc `Service Drop` chạm ngưỡng cảnh báo (`T+1h`, `T+3h`).
   - **Explainable AI (XAI) & What-If Simulation:** Tính tỷ lệ phần trăm đóng góp của từng KPI vào quyết định cảnh báo (SHAP) và mô phỏng kịch bản tăng đột biến lưu lượng (`x1.5`, `x3`, `x5`) dịp lễ/sự kiện.

---

## Chương 5. Thiết kế Nghiệp vụ Chẩn đoán, Ưu tiên và Hợp đồng RESTful API

*(Chi tiết kỹ thuật xem tại `04_api_contract_and_workflow.md`)*

### 5.1. Cây chẩn đoán tách lỗi liên phòng ban và Xếp hạng cứu hỏa
- **Cây chẩn đoán lỗi (`RRC / S1 / E-RAB`):** Đối chiếu trạng thái của Cell đang xét với các Cell anh em cùng trạm `node_name`. Nếu cả 3 Cell cùng trạm suy giảm đồng thời kèm cờ `S1`, hệ thống khoanh vùng lỗi đứt truyền dẫn/lõi; nếu chỉ 1 hướng sector suy giảm, hệ thống khoanh vùng lỗi vô tuyến/ăng-ten cục bộ và gợi ý `Fix từ xa` hay `Đi hiện trường`.
- **Điểm ưu tiên thuê bao (`P1 / P2 / P3`):** Kết hợp lưu lượng `traffic_gb` (`50%`), mức suy giảm KPI (`30%`), tỷ lệ Cell lỗi cùng trạm (`20%`) và điểm cộng cảnh báo vùng phủ sóng để ấn định thời hạn `SLA` (`P1: 2h`, `P2: 4h`, `P3: 8h`).

### 5.2. Danh mục Hợp đồng RESTful API cốt lõi

| Phân hệ | Phương thức & Đường dẫn | Mục đích nghiệp vụ | Trạng thái Tuần 6 |
|---|---|---|---|
| Backend | `GET /api/health` | Kiểm tra trạng thái hoạt động của máy chủ điều phối | Đã vận hành |
| Backend | `GET /api/spatial/stations-geojson` | Xuất GeoJSON 33 Cell và gom cụm vùng suy giảm Tầng 3 | Đã vận hành |
| Backend | `GET /api/spatial/nearby-cells` | Quét các Cell lân cận trong bán kính chỉ định (`ST_DWithin`) | Đã vận hành |
| Backend | `GET /api/spatial/sectors` | Sinh đa giác GeoJSON quạt phủ sóng 3 cánh từ `azimuth_deg` | Triển khai Tuần 6 |
| Backend | `GET /api/stats/a4-breakdown` | Thống kê tần suất 7 nguyên nhân gốc Tầng 2 (`A4`) và khuyến nghị | Đã vận hành |
| Backend | `GET /api/analytics/cell-history/:cellName` | Truy xuất chuỗi lịch sử KPI 12 giờ của một Cell | Đã vận hành |
| Backend | `POST /api/analytics/predict-cell` | Cổng AI Gateway dự báo suy giảm Cell (kèm Fallback < 3s) | Đã vận hành |
| Backend | `GET /api/priority/ranking` | Xếp hạng ưu tiên cứu hỏa `P1/P2/P3` theo thiệt hại thuê bao | Triển khai Tuần 6 |
| Backend | `GET /api/diagnosis/:cellName` | Chẩn đoán tách lỗi `RRC / S1 / E-RAB` và gợi ý điều phối | Triển khai Tuần 6 |
| AI Service | `POST /predict/vnpt-cell` | Dự báo mô hình kép `XGBoost A1 + LSTM A4` | Đã vận hành |
| AI Service | `POST /predict/time-to-breach` | Ước lượng thời gian chạm ngưỡng sập KPI (`T+1h, T+3h`) | Triển khai Tuần 6 |

---

## Chương 6. Thiết kế Phân tích Không gian GIS, Quạt Phủ sóng và Tối ưu Mạng

*(Chi tiết kỹ thuật xem tại `05_spatial_gis_design.md`)*

1. **Đa giác quạt phủ sóng định hướng 3 cánh (`Sector Polygon`):** Từ tâm trạm `(longitude, latitude)`, góc phương vị `azimuth_deg`, góc mở `beamwidth_deg = 65` độ và bán kính phủ sóng `R = 500m`, PostGIS sử dụng `ST_Project` nội suy dãy điểm trên cung tròn `[azimuth - 32.5, azimuth + 32.5]` và đóng kín thành `Polygon` chuẩn GeoJSON.
2. **Khoanh vùng suy giảm Tầng 3 (`Cluster Zone`):** Gom nhóm các Cell suy giảm nằm trong ngưỡng khoảng cách lân cận thành vùng cảnh báo tập trung, tính tâm cụm và bán kính bao phủ thực tế.
3. **Phát hiện láng giềng Domino & SON San tải (Thiết kế cho Tuần 7 – 8):** Kết hợp khoảng cách không gian `ST_DWithin` với hướng chĩa đối diện của quạt sóng để cảnh báo nguy cơ tràn tải dây chuyền (`Domino Effect`) và đề xuất trạm hàng xóm còn dư dung lượng (`traffic_percent_hour` thấp, `cqi_avg` tốt) để san tải tự động (`SON Load-Balancing`).

---

## Chương 7. Thiết kế Giao diện Trung tâm Điều hành NOC và Bản đồ Web GIS

*(Chi tiết kỹ thuật xem tại `06_ui_sidebar_design.md` và `07_webgis_layers_design.md`)*

1. **Bố cục màn hình điều hành NOC:**
   - Thanh điều khiển trên cùng: Bộ lọc nhanh 4 tỉnh (`TP.HCM`, `Cần Thơ`, `Bến Tre`, `An Giang`), băng truyền chỉ số thời gian thực và nút chuyển đổi chế độ **Sa bàn 3D** / nền bản đồ Sáng – Tối.
   - Bảng điều khiển bên trái (`Sidebar`): Bộ lọc 4 đèn LED trạng thái (`Tất cả`, `Vận hành`, `Kỹ thuật`, `Ổn định`), các phân mục danh sách Cell & Dự báo AI, Cụm suy giảm Tầng 3, Thống kê lỗi A4, cùng mở rộng Tab **Ưu tiên P1/P2/P3** và **Panel Chẩn đoán lỗi**.
2. **Phân lớp bản đồ số (`Map Layers`) và thứ tự hiển thị:**
   - Sắp xếp thứ tự ưu tiên vẽ từ dưới lên (`Ổn định -> Kỹ thuật -> Vận hành`) để các điểm lỗi nghiêm trọng không bao giờ bị che khuất.
   - Lớp quạt phủ sóng `SectorFanLayer` phân biệt trực quan giữa **Lõm sóng vật lý** và **Nghẽn tải lưu lượng** khi phóng gần.
   - Lớp chủ quyền `SovereigntyLayer` che phủ toàn bộ nhãn ngoại ngữ trái phép trên Biển Đông và hiển thị trang trọng địa danh **Quần đảo Hoàng Sa (Đà Nẵng – Việt Nam)**, **Quần đảo Trường Sa (Khánh Hòa – Việt Nam)**.

---

## Chương 8. Lộ trình Triển khai 11 Tính năng Nâng cao (Tuần 6 – Tuần 16)

| Mã | Tên tính năng nâng cao | Phân hệ chính | Giai đoạn triển khai |
|---|---|---|---|
| #6 | Bản đồ Quạt phủ sóng định hướng 3 cánh 120 độ & phân biệt Lõm sóng vs Nghẽn tải | Data, GIS, WebGIS | Tuần 6 |
| #8 | Cây chẩn đoán tách lỗi liên phòng ban (`RRC / S1 / E-RAB`) | Backend, UI | Tuần 6 |
| #4 | Chấm điểm thiệt hại thuê bao & Xếp hạng ưu tiên cứu hỏa (`P1 / P2 / P3`) | Backend, UI | Tuần 6 |
| #7 | Đồng hồ đếm ngược thời điểm chạm ngưỡng (`Time-to-Breach`) & xu hướng KPI 12h | AI, Backend, UI | Tuần 6 – 7 |
| #1 | Cảnh báo hiệu ứng Domino lan truyền nghẽn sóng sang Cell hàng xóm | GIS, WebGIS | Tuần 7 |
| #2a | Phác đồ điều phối `Fix từ xa vs Đi hiện trường` kèm nút dẫn đường GPS Google Maps | Backend, UI | Tuần 7 |
| #9 | AI đề xuất phương án san tải sang trạm hàng xóm rảnh tải (`SON Before vs After`) | GIS, Backend, UI | Tuần 8 |
| #5a | Chuông thông báo khẩn Web NOC (`Auto-Scan P1/CRITICAL`) & bắn cảnh báo `Discord Webhook` (cổng chờ `Viber Bot`) | Backend, UI | Tuần 8 |
| #2b | Giải thích quyết định AI (`Explainable AI - % đóng góp từng KPI`) | AI, UI | Tuần 10 |
| #3 | Giả lập đột biến lưu lượng Lễ Tết / Sự kiện (`What-If Traffic Surge x1.5, x3, x5`) | AI, UI | Tuần 10 |
| #10 | Phòng tác chiến `Digital Twin War-Room` (Giả lập đứt trạm & Áp dụng AI San tải) | Full-stack | Tuần 11 |
| #5b | Hệ thống Phiếu điều phối sự cố (`Incident Ticket`) lưu lịch sử DB đầy đủ | DB, Backend | Tuần 11 |
| #11 | Đồng hồ cam kết `SLA`, Hậu kiểm tự động KPI 2 giờ (`Auto Post-Check`) & Trợ lý `AI Copilot NOC` | AI, Backend, UI | Tuần 12 |

Các tuần đệm rà soát chất lượng, sửa lỗi tích hợp và đóng gói: **Tuần 9** (Đánh giá giữa kỳ), **Tuần 13** (Kiểm thử tổng thể & tinh chỉnh) và **Tuần 16** (Đóng gói Docker Compose toàn hệ thống).

---

## Chương 9. Ma trận Truy vết Yêu cầu Hệ thống (Traceability Matrix)

| Mã YC | Yêu cầu nghiệp vụ & Kỹ thuật | Phân hệ đáp ứng | API / Thành phần | Kiểm thử xác nhận |
|---|---|---|---|---|
| REQ-01 | Quản lý mô hình 1 Trạm eNodeB – 3 Cell trên 4 tỉnh miền Nam | `database`, `ai-service` | `network_cells`, `vnpt_kpi_etl.py` | `test_vnpt_kpi.py` |
| REQ-02 | Đánh giá 5 quy tắc suy giảm Tầng 1 (`A1_rule_vh`, `A1_rule_kt`) | `ai-service`, `backend` | `evaluate()`, `/evaluate-vnpt-cell` | `test_vnpt_kpi.py`, `test_api.js` |
| REQ-03 | Thống kê và cảnh báo 7 nguyên nhân gốc Tầng 2 (`A4`) | `backend`, `frontend` | `/api/stats/a4-breakdown`, `Sidebar` | `test_api.js` |
| REQ-04 | Dự báo sớm suy giảm bằng mô hình kép `XGBoost + LSTM` | `ai-service`, `backend` | `/predict/vnpt-cell`, `/predict-cell` | `test_predict.py`, `test_api.js` |
| REQ-05 | Khoanh vùng khu vực suy giảm Tầng 3 trên bản đồ Web GIS | `backend`, `frontend` | `/stations-geojson`, `ClusterZoneLayer` | `vite build`, E2E NOC |
| REQ-06 | Tách quạt phủ sóng 3 cánh và phân biệt Lõm sóng / Nghẽn tải | `data`, `backend`, `webgis` | `add_cqi_metrics`, `/sectors`, `SectorFanLayer` | `test_vnpt_kpi.py`, `test_api.js` |
| REQ-07 | Xếp hạng ưu tiên cứu hỏa `P1/P2/P3` và chẩn đoán `RRC/S1/E-RAB` | `backend`, `frontend` | `/api/priority/ranking`, `/api/diagnosis` | `test_api.js` |
| REQ-08 | Bảo đảm an toàn thông tin doanh nghiệp và chủ quyền lãnh thổ VN | Toàn hệ thống | Dữ liệu mô phỏng, `SovereigntyLayer.jsx` | Rà soát PR & Kiểm thử giao diện |

---

## Chương 10. Quản trị Rủi ro Kỹ thuật, Bảo mật và Chủ quyền Lãnh thổ

1. **Rủi ro gián đoạn dịch vụ AI hoặc CSDL cục bộ:** Khắc phục bằng cơ chế `AbortController` giới hạn 3 giây tại Backend kết hợp bộ luật dự phòng `Fallback_VNPT_Rule_Engine` và dữ liệu mẫu đồng bộ `Fallback_Seed_Dataset`.
2. **Rủi ro xung đột mã nguồn khi 7 thành viên phát triển song song:** Áp dụng quy trình phân nhánh độc lập theo tính năng (`GitHub Flow`), khóa cứng hợp đồng tên cột/API từ đầu tuần và kiểm tra tự động (`pytest`, `node test_api.js`, `eslint`, `vite build`) trước khi hợp nhất vào nhánh `main`.
3. **Tuân thủ bảo mật dữ liệu và chủ quyền quốc gia:** Tuyệt đối không đưa dữ liệu mạng thực tế nội bộ lên kho lưu trữ công khai; toàn bộ bản đồ số kiểm soát chặt chẽ lớp hiển thị địa danh, khẳng định chủ quyền Việt Nam đối với Quần đảo Hoàng Sa và Quần đảo Trường Sa.
