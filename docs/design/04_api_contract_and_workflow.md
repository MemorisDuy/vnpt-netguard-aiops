# Thiết kế Hợp đồng RESTful API và Quy trình Xử lý Cảnh báo NOC

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả thiết kế hợp đồng RESTful API của tầng **Backend & AI Gateway (`backend-service` - Node.js / Express)** trong hệ thống **VNPT NetGuard AIOps**, phục vụ tích hợp Web GIS và điều phối cảnh báo NOC.

Phạm vi gồm 4 module Station, Spatial, Analytics và Stats, sử dụng dữ liệu `stations`, `network_cells` và `cell_kpi_history` theo thiết kế tại `01_architecture_and_db.md`. Dữ liệu Cell được đồng bộ từ luồng ETL mô tả tại `02_data_etl_design.md`, bao gồm 4 mã tỉnh `CTO`, `BTE`, `AGG`, `HCM`.

### 1.1. Quy ước giao tiếp RESTful
 Base URL mặc định: `http://localhost:5000/api` (cổng có thể thay đổi bằng biến PORT). POST sử dụng `Content-Type: application/json`. Các endpoint dưới đây được đối chiếu với server.js, routes và controllers của phiên bản mã nguồn bàn giao; API A4 là phần bổ sung Tuần 5.

Phản hồi thành công có HTTP 200, `status: "success"`, `message` và dữ liệu theo từng endpoint. HTTP 400 dùng cho tham số không hợp lệ ở các controller có kiểm tra; HTTP 500 dùng cho lỗi xử lý/CSDL. Đường dẫn không tồn tại trả 404. Không giả định tất cả endpoint cũ có cùng cấu trúc `data` hoặc cùng mức kiểm tra đầu vào. Các giá trị COUNT/numeric từ PostgreSQL ở API cũ có thể là chuỗi; API A4 mới trả số nguyên JSON. GeoJSON dùng WGS84, thứ tự tọa độ [longitude, latitude]. Các GET không thay đổi dữ liệu.

---

## 2. Thiết kế Hợp đồng API theo Phân hệ

### 2.1. Module Station (`stationRoutes.js`)

| Method và URL (sau `/api`) | Tham số | Phản hồi 200 |
|---|---|---|
| GET /stations | `risk_level` hoặc `risk`, `search` (tùy chọn) | `filters`, `total_stations`, `data` (mảng bản ghi trạm) |

Nguồn: bảng `stations`. Lỗi truy vấn: 500.

### 2.2. Module Spatial (`spatialRoutes.js`)

| Method và URL (sau `/api`) | Query | Phản hồi 200 |
|---|---|---|
| GET /spatial/stations-geojson | `mode`, `cluster`, `source`, `risk_level`/`risk`, `province`, `area`, `region`, `district`, `search`, `is_anomaly`, `bbox` | `filters`, `summary`, `total_features`, `data` (FeatureCollection); chế độ chuyển tiếp dùng cấu trúc tương ứng API Cell/cụm |
| GET /spatial/clusters-geojson | `radius` (3000 m), `min_cells` (1) hoặc `minPoints`, `province`, `province_code`, `area`, `a1_rule_group`/`group`, `a4_flag`, `include_normal` (false) | `clustering_params`, `filters`, `summary`, `total_clusters`, `total_degraded_cells`, `data` (FeatureCollection) |
| GET /spatial/cells-geojson | `province`, `province_code`, `area`, `a1_rule_group`/`group`, `is_anomaly`, `node_name`, `search` | `filters`, `summary`, `total_features`, `data` (FeatureCollection) |
| GET /spatial/nearby-cells | `lat`, `lng` bắt buộc; `radius` (3000 m), `exclude_cell`, `only_anomaly` (false), `a1_rule_group`/`group`, `limit` (50) | `center_point`, `radius_meters`, `filters`, `total_found`, `summary`, `data` (mảng Cell), `geojson` |

Alias của clusters-geojson: `/spatial/vnpt-clusters`, `/spatial/degraded-clusters`, `/spatial/clusters`. Alias của cells-geojson: `/spatial/vnpt-cells`. HTTP 400/500 theo kiểm tra của controller. FeatureCollection có `type: "FeatureCollection"` và `features` (mảng Feature có `type`, `geometry`, `properties`). Với nghiệp vụ khu vực nhiều Cell suy giảm, truyền `min_cells=2` hoặc cao hơn; mặc định 1 của API cũ cho phép Cell đơn lẻ. Bán kính 3000 m là tham số kỹ thuật của nhóm, không phải ngưỡng VNPT bắt buộc.

Ví dụ: `GET /api/spatial/clusters-geojson?province_code=CTO&radius=3000&min_cells=2`.

### 2.3. Module Analytics (`analyticsRoutes.js`)

| Method và URL (sau `/api`) | Đầu vào | Phản hồi 200 |
|---|---|---|
| GET /analytics/network-health | Không | `data`: total_stations, safe_stations, warning_stations, high_risk_stations, avg_latency_ms, avg_packet_loss_rate, avg_throughput_mbps, system_status, evaluated_at |
| GET /analytics/nearby | Query lat, lng bắt buộc; radius mặc định 3000 m | center_point, radius_meters, total_found, data (mảng trạm) |
| POST /analytics/predict-risk | JSON latency_ms, packet_loss_rate, jitter_ms, throughput_mbps | data_source, input_kpi, prediction, evaluated_at |
| GET /analytics/top-risk | Query limit mặc định 5 | total_returned, data (mảng trạm) |
| GET /analytics/vnpt-cell-health | Không | data: total_cells, total_nodes, normal_cells, vh_alert_cells, kt_alert_cells, total_anomaly_cells, avg_cssr, avg_service_drop_all, avg_traffic_gb, avg_user_dl_thput, system_status, by_province, evaluated_at |
| POST /analytics/evaluate-vnpt-cell | JSON traffic_gb, cssr, service_drop_all bắt buộc; traffic_percent_hour và user_dl_avg_thput_percent_hour mặc định 100 | data: is_anomaly, a1_rule_group, severity, triggered_anomalies, evaluated_at |
| GET /analytics/cell-history/:cellName | Path cellName; query hours mặc định 12, từ 1 đến 72 | cell_name, hours_requested, total_records, data (mảng KPI lịch sử theo thứ tự thời gian tăng dần) |
| POST /analytics/predict-cell | JSON traffic_gb, cssr, service_drop_all bắt buộc; cell_name mặc định UNKNOWN_CELL, traffic_percent_hour=100, user_dl_avg_thput=40, user_dl_avg_thput_percent_hour=100, history_12h=[] | data_source, cell_name, input_kpi, prediction, evaluated_at |

Các API nearby, predict-risk, evaluate-vnpt-cell, cell-history và predict-cell có phản hồi 400 khi đầu vào không hợp lệ. Lỗi xử lý trả 500. `predict-risk.prediction` gồm is_anomaly, risk_level, risk_level_vn, confidence, confidence_percent, recommendation. `predict-cell.prediction` gồm is_anomaly, a1_rule_group, department, risk_level, risk_level_vn, risk_probability, risk_percent, triggered_anomalies, recommendation. AI gateway có cơ chế dự phòng rule-base; client cần đọc data_source để phân biệt kết quả. API cell-history truy vấn số bản ghi gần nhất theo Cell, không bảo đảm đủ số giờ nếu dữ liệu thiếu.

Ví dụ body đánh giá A1:

```json
{"traffic_gb":6.2,"cssr":91.2,"service_drop_all":6.4,"traffic_percent_hour":85,"user_dl_avg_thput_percent_hour":72}
```

### 2.4. Module Stats (`statsRoutes.js`)

| Method và URL (sau `/api`) | Query | Phản hồi 200 |
|---|---|---|
| GET /stats/high-risk | Không | high_risk_count, data (mảng trạm HIGH) |
| GET /stats/summary | Không | total_stations, risk_counts, kpi_averages; data lặp lại ba trường trên |
| GET /stats/cell-errors | province_code, node_name (tùy chọn) | total_cells, error_cells, a1_rule_vh_count, a1_rule_kt_count, normal_cells, insufficient_data_cells, other_cells, group_counts; data lặp lại các trường thống kê |
| GET /stats/a4-breakdown | province_code (tùy chọn) | filters, total_cells, a4_error_cells, total_violations, data (7 mục A4) |

Cell-errors thống kê theo nhãn A1 snapshot, không đếm độc lập hai nhóm trên cùng Cell. A4-breakdown thống kê theo từng cờ có sẵn trong network_cells, không tính lại rule ETL và không lọc thêm theo A1/is_anomaly. Cell-errors và A4-breakdown có kiểm tra đầu vào (400); lỗi CSDL trả 500.

---

## 3. Thiết kế Chi tiết API Thống kê Nguyên nhân gốc A4

### 3.1. Bài toán nghiệp vụ và Tham số truy vấn

`GET /api/stats/a4-breakdown?province_code=CTO`

province_code là chuỗi 1–10 ký tự chữ hoặc số sau khi bỏ khoảng trắng hai đầu; chuẩn hóa in hoa. Không truyền thì thống kê toàn bộ dữ liệu. Mã hợp lệ nhưng không có dữ liệu trả 200 với các số đếm bằng 0. Dùng SQL UNNEST(a4_flags), COUNT(DISTINCT cell_name), tham số hóa truy vấn và danh mục 7 cờ cố định. Mảng rỗng/NULL không tạo lượt vi phạm; cờ ngoài danh mục bị bỏ qua. Một Cell có thể vi phạm nhiều loại nhưng chỉ tính một lần trong từng loại.

#### Luồng truy vấn PostgreSQL (CTE)

```sql
WITH scoped_cells AS (
    SELECT cell_name, a4_flags
    FROM network_cells
    WHERE ($1::text IS NULL OR UPPER(province_code) = $1)
), expanded AS (
    SELECT c.cell_name, f.flag
    FROM scoped_cells c
    CROSS JOIN LATERAL UNNEST(c.a4_flags) AS f(flag)
    WHERE f.flag = ANY($2::text[])
)
SELECT flag, COUNT(DISTINCT cell_name)::int AS cell_count
FROM expanded
GROUP BY flag;
```

Đây là phần truy vấn thống kê cốt lõi; controller tổng hợp thêm số Cell trong phạm vi, số Cell có cờ A4 và ánh xạ kết quả vào danh mục cố định.

### 3.2. Cấu trúc phản hồi

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| filters.province_code | string hoặc null | Mã tỉnh hoặc toàn mạng |
| total_cells | integer | Tổng Cell trong phạm vi |
| a4_error_cells | integer | Số Cell khác nhau có ít nhất một cờ A4 hợp lệ |
| total_violations | integer | Tổng số cặp Cell–cờ khác nhau |
| data | array | Luôn đủ 7 mục theo thứ tự danh mục |
| data[].flag | string | Mã cờ A4 |
| data[].label | string | Nhãn tiếng Việt |
| data[].related_kpi | string | KPI liên quan |
| data[].noc_action | string | Hướng phân luồng NOC đề xuất |
| data[].recommendation | string | Hướng kiểm tra chi tiết |
| data[].cell_count | integer | Số Cell vi phạm cờ |

### 3.3. Danh mục 7 cờ A4 và Hướng phân luồng NOC

Hướng xử lý đề xuất (không phải quy định bắt buộc của VNPT):

| flag | label | related_kpi | noc_action |
|---|---|---|---|
| A4_rrcincrease | Tăng bất thường báo hiệu RRC | CSSR, Traffic | Can thiệp cấu hình từ xa |
| A4_rrcfailure | Lỗi thiết lập kết nối RRC | CSSR | Can thiệp cấu hình từ xa |
| A4_s1signallingfailure | Lỗi báo hiệu S1 | CSSR | Can thiệp cấu hình từ xa |
| A4_erabfailure | Lỗi thiết lập E-RAB | CSSR | Can thiệp cấu hình từ xa |
| A4_erabrelabnormal | Giải phóng E-RAB bất thường | Service Drop All | Kiểm tra hiện trường |
| A4_hoprepfailure | Lỗi chuẩn bị chuyển giao | Handover | Can thiệp cấu hình từ xa |
| A4_hoexefailure | Lỗi thực hiện chuyển giao | Handover | Kiểm tra hiện trường |

Cờ A4 là dấu hiệu phân tích nguyên nhân, chưa chứng minh lỗi vật lý hay lỗi cấu hình. NOC cần kiểm tra dữ liệu, lịch sử và điều kiện thực tế trước khi chọn phương án; không tự động thay đổi cấu hình qua API này.

### 3.4. Quy tắc xác thực và Phản hồi lỗi

Ví dụ lỗi 400:

```json
{"status":"error","message":"Tham số province_code không hợp lệ"}
```

Ví dụ lỗi 500:

```json
{"status":"error","message":"Lỗi truy vấn thống kê nguyên nhân gốc A4"}
```

---

## 4. Thiết kế Quy trình Xử lý Cảnh báo NOC

```mermaid
flowchart TD
    A[Thu thập KPI và Counter Ericsson] --> B[ETL đánh giá 5 KPI A1 và 7 cờ A4]
    B --> C[Lưu snapshot network_cells và lịch sử KPI]
    C --> D[Thống kê A1 A4 và gom cụm GIS]
    D --> E[Dashboard hiển thị cảnh báo và khu vực suy giảm]
    E --> F[NOC kiểm tra KPI lịch sử và Cell lân cận]
    F --> G{Xác minh nguyên nhân và phương án}
    G -->|Cấu hình hoặc tài nguyên| H[Kiểm tra và can thiệp từ xa theo phê duyệt]
    G -->|Nghi lỗi vật lý hoặc không khắc phục từ xa| I[Điều phối kiểm tra hiện trường]
    G -->|Chưa đủ bằng chứng| J[Tiếp tục giám sát và thu thập dữ liệu]
    H --> K[Đánh giá lại KPI và cờ A4]
    I --> K
    J --> F
    K --> L{Chất lượng đã phục hồi?}
    L -->|Có| M[Ghi nhận kết quả và kết thúc cảnh báo]
    L -->|Không| F
```

NOC dùng `/stats/cell-errors`, `/stats/a4-breakdown`, `/spatial/clusters-geojson`, `/spatial/cells-geojson`, `/analytics/cell-history/:cellName`, `/spatial/nearby-cells` để hỗ trợ xác minh. Các bước điều phối, phê duyệt, can thiệp và đóng cảnh báo là quy trình nghiệp vụ đề xuất; chưa phải endpoint ghi ticket hoặc điều khiển thiết bị đã triển khai.

---

## 5. Bàn giao Tích hợp Tuần 5 và Kế hoạch Kiểm thử

### 5.1. Tiêu chí kiểm thử xác nhận

- Kiểm tra toàn mạng, CTO, mã tỉnh chữ thường, mã không có dữ liệu, query rỗng hoặc lặp nhiều lần.
- Đối chiếu với SQL UNNEST và COUNT(DISTINCT cell_name); kiểm tra luôn đủ 7 mục, kể cả cờ có count bằng 0.
- Kiểm tra Cell có nhiều cờ, cờ trùng trong mảng, mảng NULL/rỗng; không cộng total_violations thành số Cell duy nhất.
- Kiểm tra các API Stats cũ không thay đổi.
### 5.2. Hướng dẫn tiếp nhận cho Đợt 2 và Đợt 3

- **Nguyễn Ngọc Duy (đầu vào)**: Bàn giao bảng `network_cells` 4 tỉnh cùng mảng `a4_flags`.
- **Đỗ Ngọc Lân (Đợt 2)**: Tích hợp `GET /api/stats/a4-breakdown` vào `frontend-webgis/src/services/api.js`, chuyển tiếp bộ lọc `province_code` khi được chọn.
- **Minh Trường (Đợt 3)**: Sử dụng mảng `data` gồm 7 mục để hiển thị thống kê trong `Sidebar.jsx`; dùng `cell_count`, `label`, `noc_action` và phân biệt `a4_error_cells` với `total_violations`.

---

## 6. Tài liệu tham chiếu

- CácKPIcandanhgia.xlsx; Các counter tạo nên thành phần KPI.xlsx.
- docs/requirements_analysis.md; database/init.sql.
- backend-service/server.js, routes/stationRoutes.js, routes/spatialRoutes.js, routes/analyticsRoutes.js, routes/statsRoutes.js và các controller tương ứng.
