# Thiết kế Kiến trúc Tổng thể, CSDL Không gian PostGIS v2 & Hệ thống Điều phối Sự cố

**Đề tài N3.2:** Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng (VNPT NetGuard AIOps)  
**Phụ trách:** Nguyễn Ngọc Duy (Team Leader / Kiến trúc CSDL & Core Backend)

---

## 1. Kiến trúc Microservices 4 Phân hệ

Hệ thống **VNPT NetGuard AIOps** được thiết kế theo kiến trúc Microservices tách biệt 4 phân hệ độc lập, giao tiếp qua giao thức HTTP RESTful API / JSON và đóng gói bằng Docker Compose:

```mermaid
flowchart LR
    subgraph Client["Tầng Trình diễn (Port 5173)"]
        UI["Frontend Web GIS (React + Vite + Leaflet)"]
    end

    subgraph Gateway["Tầng Điều phối & Nghiệp vụ (Port 5000)"]
        API["Backend Service (Node.js / Express)"]
        FALLBACK["Fallback Rule Engine & Seed Dataset"]
        API --> FALLBACK
    end

    subgraph Intelligence["Tầng Phân tích & Dự báo AI (Port 8000)"]
        AI["AI Service (Python 3.11 / FastAPI)"]
        MODELS["XGBoost (Tầng 1 A1) + PyTorch LSTM (Tầng 2 A4)"]
        AI --> MODELS
    end

    subgraph Storage["Tầng Lưu trữ Không gian (Port 5432)"]
        DB[("PostgreSQL 15 + PostGIS 3.4")]
    end

    subgraph External["Tích hợp Cảnh báo Hiện trường (Tuần 11)"]
        TG["Telegram Bot API & GPS Google Maps Link"]
    end

    UI <-->|"REST JSON / GeoJSON"| API
    API <-->|"POST /predict/vnpt-cell (Timeout 3s)"| AI
    API <-->|"SQL / PostGIS (ST_DWithin, ST_Project)"| DB
    API -->|"Webhook Cảnh báo P1 + Ticket"| TG
```

1. **Tầng Dữ liệu Không gian (`database` - PostgreSQL 15 + PostGIS 3.4)**:
   - Lưu trữ tọa độ hệ quy chiếu WGS 84 (`GEOMETRY(Point, 4326)`) kèm chỉ mục không gian `GIST`.
   - Phục vụ tính khoảng cách hình cầu (`ST_Distance`), quét bán kính lân cận (`ST_DWithin`), gom cụm vùng suy giảm Tầng 3 (`ST_ClusterDBSCAN`) và dựng đa giác quạt phủ sóng định hướng 3 cánh (`ST_Project`, `ST_MakePolygon`).
2. **Tầng Dịch vụ AI (`ai-service` - FastAPI, Python 3.11)**:
   - Thực thi pipeline ETL chuẩn hóa counter vô tuyến Ericsson 4G LTE và trích xuất phổ chất lượng kênh `CQI 0..15`.
   - Phục vụ mô hình kép `XGBoost` (phân loại suy giảm tức thời A1) và `PyTorch LSTM` (dự báo chuỗi thời gian 12 giờ A4) cùng mô-đun dự báo thời điểm chạm ngưỡng `Time-to-Breach`.
3. **Tầng Backend & AI Gateway (`backend-service` - Node.js / Express)**:
   - Xác thực tham số đầu vào, truy vấn không gian PostGIS, chấm điểm ưu tiên thuê bao `P1/P2/P3`, chẩn đoán cây lỗi `RRC / S1 / E-RAB` và điều phối gọi sang `ai-service` với cơ chế tự động chuyển đổi dự phòng dưới 3.000 ms.
4. **Tầng Giao diện NOC (`frontend-webgis` - React + Vite + React-Leaflet)**:
   - Hiển thị trực quan bản đồ điều hành mạng 4 tỉnh miền Nam (`TP.HCM`, `Cần Thơ`, `Bến Tre`, `An Giang`), lớp quạt phủ sóng 3 cánh, khoanh vùng suy giảm Tầng 3, bảng xếp hạng ưu tiên cứu hỏa và đảm bảo tuyệt đối chủ quyền biển đảo Việt Nam.

---

## 2. Thiết kế Lược đồ Cơ sở Dữ liệu Không gian v2 (`database/init.sql`)

### 2.1. Sơ đồ Thực thể Liên kết (ERD v2)

```mermaid
erDiagram
    STATIONS ||--o{ NETWORK_CELLS : "quan_ly"
    NETWORK_CELLS ||--o{ CELL_KPI_HISTORY : "luu_lich_su_12h"
    NETWORK_CELLS ||--o{ INCIDENT_TICKETS : "phat_sinh_phieu"

    STATIONS {
        int id PK
        varchar station_code UK
        varchar station_name
        varchar province
        float latitude
        float longitude
        geometry geom
        varchar risk_level
        boolean is_anomaly
    }

    NETWORK_CELLS {
        int id PK
        int station_id FK
        varchar node_name
        varchar cell_name UK
        int enodeb_id
        int cell_id
        varchar province
        varchar province_code
        float latitude
        float longitude
        geometry geom
        float azimuth_deg
        float beamwidth_deg
        float cqi_avg
        float cqi_bad_ratio
        varchar coverage_issue
        float cssr
        float service_drop_all
        float traffic_gb
        float traffic_percent_hour
        float user_dl_avg_thput
        float user_dl_avg_thput_percent_hour
        varchar a1_rule_group
        text_array a4_flags
        boolean is_anomaly
        timestamp sta_datetime
    }

    CELL_KPI_HISTORY {
        int id PK
        varchar cell_name FK
        timestamp sta_datetime
        float cssr
        float service_drop_all
        float traffic_gb
        float traffic_percent_hour
        float user_dl_avg_thput
        float user_dl_avg_thput_percent_hour
        float cqi_avg
        float cqi_bad_ratio
        varchar coverage_issue
        varchar a1_rule_group
        text_array a4_flags
        boolean is_anomaly
    }

    INCIDENT_TICKETS {
        int id PK
        varchar ticket_code UK
        varchar cell_name FK
        varchar priority_tier
        varchar fault_type
        varchar assigned_department
        varchar dispatch_mode
        varchar status
        timestamp sla_deadline
        timestamp created_at
        timestamp resolved_at
    }
```

### 2.2. Các cột mở rộng ở phiên bản v2 (Tuần 6)

Bảng `network_cells` (33 Cell thuộc 11 trạm eNodeB tại `CTO`, `BTE`, `AGG`, `HCM`) và `cell_kpi_history` được nâng cấp bằng câu lệnh `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` để bảo toàn dữ liệu hiện hữu:

| Bảng | Tên cột | Kiểu dữ liệu | Mặc định | Ý nghĩa nghiệp vụ viễn thông |
|---|---|---|---|---|
| `network_cells` | `azimuth_deg` | `DOUBLE PRECISION` | `0` | Góc phương vị hướng bắn của ăng-ten định hướng (`0..359` độ, 3 sector lệch nhau `120` độ trên mỗi trạm). |
| `network_cells` | `beamwidth_deg` | `DOUBLE PRECISION` | `65` | Độ mở ngang búp sóng chính của ăng-ten sector tiêu chuẩn (`65` độ). |
| `network_cells`, `cell_kpi_history` | `cqi_avg` | `DOUBLE PRECISION` | `12.5` | Chỉ số chất lượng kênh vô tuyến trung bình có trọng số (`0..15`). |
| `network_cells`, `cell_kpi_history` | `cqi_bad_ratio` | `DOUBLE PRECISION` | `0.0` | Tỷ lệ phần trăm mẫu đo rơi vào vùng sóng yếu `CQI 0..6` (`%`). |
| `network_cells`, `cell_kpi_history` | `coverage_issue` | `VARCHAR(30)` | `'NONE'` | Phân loại hiện tượng vô tuyến: `COVERAGE_HOLE` (lõm sóng vật lý), `CONGESTION` (nghẽn tải cao điểm), hoặc `NONE`. |

Chỉ mục bổ sung: `idx_network_cells_coverage_issue ON network_cells (coverage_issue)` giúp lọc nhanh các Cell bị lõm sóng hoặc nghẽn tải.

---

## 3. Thiết kế API Xếp hạng Ưu tiên Thuê bao & Khung Chẩn đoán Lỗi (Tuần 6)

### 3.1. Tính năng nâng cao #4: Xếp hạng Ưu tiên Thiệt hại Thuê bao (`GET /api/priority/ranking`)
- **Mục tiêu:** Thay vì xử lý cảm tính khi hàng chục Cell cùng báo đỏ, hệ thống chấm điểm định lượng mức độ ảnh hưởng thuê bao (`0..100`) để xếp hạng cứu hỏa `P1 / P2 / P3`.
- **Công thức tính điểm (`priorityController.js`):**
  - `traffic_norm = min(1, traffic_gb / 10.0)` (trọng số `0.50` - ưu tiên Cell gánh lưu lượng thuê bao lớn).
  - `kpi_degradation_norm = min(1, 0.45 * cssr_loss + 0.30 * drop_severity + 0.25 * thput_loss)` (trọng số `0.30` - mức suy giảm chất lượng dịch vụ).
  - `site_impact_norm = min(1, site_degraded_cells / 3.0)` (trọng số `0.20` - mức lan rộng sự cố trên toàn trạm eNodeB).
  - Cộng điểm cảnh báo vô tuyến (`+6.0`) khi `coverage_issue` thuộc `COVERAGE_HOLE` hoặc `CONGESTION`.
- **Phân hạng ưu tiên và cam kết SLA:**
  - `P1` (`priority_score >= 55`): Cứu hỏa khẩn cấp, thời hạn xử lý `SLA = 2 giờ`.
  - `P2` (`40 <= priority_score < 55`): Cảnh báo cao, thời hạn xử lý `SLA = 4 giờ`.
  - `P3` (`priority_score < 40`): Theo dõi định kỳ và tối ưu tham số từ xa, `SLA = 8 giờ`.
- **Tham số hỗ trợ:** `?province=HCM|CTO|BTE|AGG`, `?tier=P1|P2|P3`, `?include_normal=false|true`, `?limit=1..100`. Tích hợp sẵn tập dữ liệu dự phòng `Fallback_Seed_Dataset` (33 Cell) khi môi trường kiểm thử chưa bật Docker PostgreSQL.

### 3.2. Khung bàn giao Cây chẩn đoán lỗi (`GET /api/diagnosis/:cellName`)
- Đã khởi tạo sẵn `routes/diagnosisRoutes.js`, `controllers/diagnosisController.js` và đăng ký `/api/diagnosis` trong `server.js` để thành viên phụ trách nghiệp vụ (Võ Anh Thao) triển khai logic phân nhánh `RRC / S1 / E-RAB` mà không phát sinh xung đột trên `server.js`.

---

## 4. Thiết kế Kiến trúc Tính năng #5: Phiếu Điều phối Sự cố & Telegram Bot (Triển khai Tuần 11)

### 4.1. Mục tiêu nghiệp vụ
Khép kín quy trình từ lúc phát hiện vùng suy giảm trên bản đồ NOC đến lúc kỹ sư hiện trường nhận lệnh xử lý trên thiết bị di động mà không cần ngồi trước màn hình máy tính.

### 4.2. Cấu trúc bảng `incident_tickets` (Triển khai ở giai đoạn vận hành NOC)
- `ticket_code` (`VARCHAR(30) UNIQUE`): Mã phiếu tự sinh theo định dạng `INC-YYYYMMDD-XXXX`.
- `cell_name` (`VARCHAR(60) FK`): Cell phát sinh sự cố tham chiếu `network_cells(cell_name)`.
- `priority_tier` (`VARCHAR(10)`): Mức độ ưu tiên `P1`, `P2`, `P3` lấy từ mô-đun xếp hạng ưu tiên.
- `fault_type` (`VARCHAR(30)`): Nhánh nguyên nhân gốc (`RRC`, `S1`, `E-RAB`, `COVERAGE_HOLE`, `CONGESTION`).
- `assigned_department` (`VARCHAR(50)`): Đơn vị xử lý (`Phòng Vận hành` hoặc `Phòng Kỹ thuật`).
- `dispatch_mode` (`VARCHAR(30)`): Hình thức can thiệp (`Fix từ xa` hoặc `Đi hiện trường`).
- `status` (`VARCHAR(20)`): Vòng đời trạng thái phiếu: `OPEN -> IN_PROGRESS -> POST_CHECK -> CLOSED` (hoặc `REOPENED` nếu hậu kiểm 2 giờ sau sửa vẫn tái phát lỗi).
- `telegram_message_id` (`VARCHAR(50)`), `sla_deadline` (`TIMESTAMP`), `created_at`, `updated_at`, `resolved_at`.

### 4.3. Luồng gửi cảnh báo tự động qua Telegram Bot API

```mermaid
sequenceDiagram
    participant NOC as Kỹ sư NOC / Rule P1 tự động
    participant BE as Backend Service (:5000)
    participant DB as PostGIS (incident_tickets)
    participant TG as Telegram Bot API
    participant FE as Kỹ sư Hiện trường

    NOC->>BE: POST /api/tickets (cell_name, priority_tier=P1)
    BE->>DB: INSERT phiếu trạng thái OPEN + tính sla_deadline (+2h)
    BE->>TG: POST sendMessage (Mã phiếu, Cell, Lỗi, SLA, Link Google Maps GPS)
    TG-->>FE: Thông báo đẩy trên điện thoại kèm tọa độ trạm eNodeB
    FE->>BE: PATCH /api/tickets/:code/status (IN_PROGRESS -> POST_CHECK)
    BE->>DB: Cập nhật trạng thái & kích hoạt hậu kiểm KPI 2 giờ (#11)
```

- **Nội dung thông báo tiêu chuẩn (Chuông Web + Discord Webhook / Viber Bot):** Bao gồm mã phiếu `ticket_code`, tên trạm/cell, hạng ưu tiên `P1/P2`, chẩn đoán sơ bộ (`S1` đứt truyền dẫn / `COVERAGE_HOLE` lõm sóng), thời hạn `sla_deadline` và đường dẫn định vị trực tiếp `https://www.google.com/maps/dir/?api=1&destination=<latitude>,<longitude>` dẫn thẳng tới chân cột trạm BTS.
- **Chuông thông báo khẩn trên WebGIS NOC (Tuần 11):** Nút chuông trên thanh Topbar chỉ hiển thị các cảnh báo khẩn `P1` / `CRITICAL` (kèm số đếm badge đỏ); bấm vào từng dòng cảnh báo sẽ bay thẳng bản đồ tới trạm sự cố.
- **Kênh gửi tin tự động đa nền tảng (`Notification Adapter`):** Môi trường demo đồ án sử dụng `DISCORD_WEBHOOK_URL` (nhanh, miễn phí, hiển thị thẻ màu `P1/P2` theo thời gian thực), đồng thời giữ sẵn cổng chuẩn `VIBER_BOT_TOKEN` (`chatapi.viber.com/pa/send_message`) phù hợp thực tế vận hành VNPT NET. Khi chưa cấu hình `.env`, hệ thống vẫn lưu phiếu bình thường và ghi nhận `SKIPPED_NO_WEBHOOK`.

---

## 5. Bàn giao Tích hợp Đợt 1 Tuần 6

- **Đỗ Ngọc Lân (`backend-service` & `frontend-webgis/src/services/api.js`)**: Sử dụng trực tiếp các cột `azimuth_deg`, `beamwidth_deg`, `cqi_bad_ratio`, `coverage_issue` trong `network_cells` để xây dựng `GET /api/spatial/sectors` và bổ sung hàm `getPriorityRanking()`, `getDiagnosis()` vào `services/api.js`.
- **Võ Anh Thao (`backend-service/controllers/diagnosisController.js`)**: Hoàn thiện logic Cây chẩn đoán tách lỗi `RRC / S1 / E-RAB` trực tiếp trên file khung đã gắn sẵn vào `server.js`, đồng thời đối chiếu trọng số công thức `P1/P2/P3`.
- **Minh Trường (`frontend-webgis`)**: Tích hợp `GET /api/priority/ranking` hiển thị Tab xếp hạng cứu hỏa `P1/P2/P3` trên `Sidebar.jsx`.

---

## 6. Triển khai Gateway Time-to-Breach Tuần 7 (#7)

- **Endpoint:** `GET /api/analytics/time-to-breach/:cellName` (`analyticsController.getTimeToBreach`).
- **Luồng xử lý:**
  1. Truy xuất tối đa 12 bản ghi gần nhất theo thứ tự thời gian từ bảng `cell_kpi_history` (khi CSDL ngoại tuyến hoặc chưa có lịch sử, tự động tạo chuỗi 12 giờ dự phòng `Fallback_Seed_Series12h`).
  2. Chuyển tiếp chuỗi 12 giờ sang `ai-service` (`POST /predict/time-to-breach`) với giới hạn chờ `3000ms` (`AbortController`).
  3. Nếu `ai-service` ngoại tuyến hoặc quá thời gian chờ, chạy bộ hồi quy tuyến tính ngay trên Node.js (`Fallback_Linear_Regression_Node`) để trả đầy đủ `series_12h`, `hours_to_breach`, `t_plus_1h`, `t_plus_3h`, `severity` (`CRITICAL` <= 2h, `WARNING` <= 6h, `SAFE`).
- **Bàn giao Đợt 3 Tuần 7:** Đỗ Ngọc Lân bổ sung `getTimeToBreach(cellName)` vào `frontend-webgis/src/services/api.js` và Minh Trường vẽ đồng hồ đếm ngược kèm biểu đồ KPI 12 giờ (`Recharts`).

---

## 7. Chuẩn bị Tích hợp Gộp Tuần 8-9 (#9 SON, #5a Chuông/Discord, #2b XAI, #3 What-If)

- **Cấu hình môi trường mẫu (`backend-service/.env.example`):** Bổ sung đầy đủ biến `PORT`, `DB_*`, `AI_SERVICE_URL`, `DISCORD_WEBHOOK_URL` và `VIBER_BOT_TOKEN` (tuyệt đối không đưa Webhook URL thật vào Git).
- **Đồng bộ state Frontend (`frontend-webgis/src/App.jsx`):** Khai báo sẵn các state `autoScanAlerts`, `activeSonPlan`, `xaiData`, `surgeMultiplier`, `whatIfResult` kèm hàm `handleShowSonOnMap`, `handleSelectAlertCell`, `handleChangeSurgeMultiplier` và truyền props xuống `Sidebar` / `MapContainer` với cơ chế kiểm tra an toàn trước khi Đợt 2 hoàn tất `api.js`.
- **Chờ gắn route Backend (`backend-service/server.js`):** Ngay khi Võ Anh Thao hoàn thành `alertRoutes.js` (`/api/alerts/*`) và `simulationRoutes.js` (`/api/analytics/xai/:cellName`, `/api/simulation/what-if`), sẽ gắn route vào `server.js` và chạy kiểm thử tích hợp tổng thể.
