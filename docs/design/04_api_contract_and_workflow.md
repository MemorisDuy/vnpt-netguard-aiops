# Thiết kế Hợp đồng RESTful API và Quy trình Xử lý Cảnh báo NOC

## 1. Mục tiêu và Phạm vi

Tài liệu này mô tả thiết kế hợp đồng RESTful API của tầng **Backend & AI Gateway (`backend-service` - Node.js / Express)** trong hệ thống **VNPT NetGuard AIOps**, phục vụ tích hợp Web GIS và điều phối cảnh báo NOC.

Phạm vi gồm các module Station, Spatial, Analytics, Stats và Diagnosis, cùng hợp đồng Priority đề xuất cho Prototype v2, sử dụng dữ liệu `stations`, `network_cells` và `cell_kpi_history` theo thiết kế tại `01_architecture_and_db.md`. Dữ liệu Cell được đồng bộ từ luồng ETL mô tả tại `02_data_etl_design.md`, bao gồm 4 mã tỉnh `CTO`, `BTE`, `AGG`, `HCM`.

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



---

## 7. Hợp đồng API v2 - Module Diagnosis

### 7.1. Thông tin chung

- Tên chức năng: Cây chẩn đoán nguyên nhân lỗi Cell.
- Method: GET.
- Endpoint: `/api/diagnosis/:cellName`.
- Phụ trách: Võ Anh Thao.
- Controller: `controllers/diagnosisController.js`.
- Route: `routes/diagnosisRoutes.js`.
- Nguồn dữ liệu: `network_cells`, `cell_kpi_history`.

API chỉ đọc dữ liệu, không thay đổi trạng thái cảnh báo
hoặc thực hiện điều khiển thiết bị.

Ký hiệu v2 là phiên bản hợp đồng tài liệu, không thay đổi
Base URL hiện tại thành `/api/v2`.

### 7.2. Request

| Tham số | Vị trí | Kiểu | Bắt buộc | Mô tả |
|---|---|---|---|---|
| cellName | Path | string | Có | Tên định danh Cell, từ 3 đến 60 ký tự |

Tên Cell chấp nhận chữ cái, chữ số, dấu gạch ngang và gạch dưới.

Không yêu cầu query parameter hoặc request body.

Ví dụ:

```http
GET /api/diagnosis/4G-CRA032M11-CTO
```

### 7.3. Quy trình xử lý

1. Kiểm tra tính hợp lệ của cellName.
2. Xác định trạm eNodeB chứa Cell.
3. Truy vấn toàn bộ Cell cùng trạm.
4. Chọn bản ghi KPI mới nhất giữa snapshot và lịch sử.
5. Xác định các Cell có dữ liệu trong cùng khung giờ.
6. Phân loại nguyên nhân theo thứ tự S1, RRC, E-RAB, NONE.
7. Ánh xạ nhóm A1 sang phòng phụ trách.
8. Xây dựng phác đồ xử lý và thời gian dự kiến theo nguyên nhân lỗi.
9. Kiểm tra tọa độ Cell và tạo liên kết chỉ đường Google Maps.
10. Trả về kết quả chẩn đoán, khuyến nghị và phác đồ xử lý bằng tiếng Việt.

### 7.4. Response HTTP 200

Ví dụ dữ liệu giả lập cho trường hợp RRC:

```json
{
  "status": "success",
  "message": "Chẩn đoán nguyên nhân lỗi Cell thành công",
  "data": {
    "cell_name": "TEST-DIAG-11",
    "node_name": "TEST-DIAG",
    "enodeb_id": 999001,
    "province_code": "CTO",
    "sta_datetime": "2026-12-06T08:00:00.000Z",
    "diagnosis": "RRC",
    "is_anomaly": true,
    "a1_rule_group": "A1_rule_vh",
    "department": "Phòng Vận hành",
    "recommendation": "Đi hiện trường",
    "action_mode": "FIELD_DISPATCH",
    "playbook_steps": [
      "Kiểm tra cảnh báo RRC và KPI của Cell.",
      "Kiểm tra ăng-ten, cáp kết nối và thiết bị RRU.",
      "Đo kiểm chất lượng tín hiệu và vùng phủ.",
      "Đối chiếu KPI sau khi xử lý."
    ],
    "estimated_minutes": 60,
    "google_maps_url": "https://www.google.com/maps/dir/?api=1&destination=10.045,105.746",

    "reason": "Chỉ một Cell cùng trạm bị suy giảm và có cờ A4_rrcfailure. Nghi ngờ lỗi cục bộ tại hướng phát sóng của ăng-ten. Cần xác minh thiết bị và vùng phủ.",
    "total_cells": 3,
    "comparable_cells": 3,
    "affected_cells": 1,
    "complete_station_data": true,
    "kpi": {
      "cssr": 91.2,
      "service_drop_all": 0.5,
      "traffic_gb": 6.2
    },
    "a4_flags": [
      "A4_rrcfailure"
    ],
    "station_cells": [
      {
        "cell_name": "TEST-DIAG-11",
        "sta_datetime": "2026-12-06T08:00:00.000Z",
        "is_anomaly": true,
        "a1_rule_group": "A1_rule_vh",
        "a4_flags": [
          "A4_rrcfailure"
        ]
      },
      {
        "cell_name": "TEST-DIAG-12",
        "sta_datetime": "2026-12-06T08:00:00.000Z",
        "is_anomaly": false,
        "a1_rule_group": "NORMAL",
        "a4_flags": []
      },
      {
        "cell_name": "TEST-DIAG-13",
        "sta_datetime": "2026-12-06T08:00:00.000Z",
        "is_anomaly": false,
        "a1_rule_group": "NORMAL",
        "a4_flags": []
      }
    ]
  }
}
```

### 7.5. Đặc tả các trường phản hồi

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| status | string | success hoặc error |
| message | string | Thông báo kết quả |
| data.cell_name | string | Tên Cell được chẩn đoán |
| data.node_name | string | Tên trạm eNodeB |
| data.enodeb_id | integer | Mã định danh trạm |
| data.province_code | string | Mã tỉnh |
| data.sta_datetime | string | Thời điểm KPI mới nhất |
| data.diagnosis | string | RRC, S1, E-RAB hoặc NONE |
| data.is_anomaly | boolean | Trạng thái suy giảm của Cell |
| data.a1_rule_group | string | Nhóm lỗi A1 |
| data.department | string hoặc null | Phòng phụ trách |
| data.recommendation | string hoặc null | Phương án xử lý |
| data.action_mode | string hoặc null | REMOTE_FIX hoặc FIELD_DISPATCH |
| data.playbook_steps | array | Danh sách các bước kiểm tra và xử lý |
| data.estimated_minutes | integer hoặc null | Thời gian xử lý dự kiến tính bằng phút |
| data.google_maps_url | string hoặc null | Liên kết chỉ đường Google Maps đến vị trí Cell |
| data.reason | string | Lý do chẩn đoán bằng tiếng Việt |
| data.total_cells | integer | Tổng số Cell cùng trạm |
| data.comparable_cells | integer | Số Cell có dữ liệu hợp lệ cùng khung giờ |
| data.affected_cells | integer | Số Cell suy giảm trong tập so sánh |
| data.complete_station_data | boolean | Có đủ 3 Cell cùng khung giờ hay không |
| data.kpi | object | Các KPI của Cell đang xét |
| data.a4_flags | array | Danh sách cờ nguyên nhân A4 |
| data.station_cells | array | Thông tin các Cell cùng trạm |

### 7.6. Danh mục kết quả chẩn đoán

| diagnosis | recommendation | Ý nghĩa |
|---|---|---|
| RRC | Đi hiện trường | Nghi sự cố cục bộ tại hướng phát sóng |
| S1 | Đi hiện trường | Nghi sự cố truyền dẫn chung |
| E-RAB | Fix từ xa | Kiểm tra nguyên nhân rớt kết nối |
| NONE | null | Bình thường hoặc chưa đủ bằng chứng |

Khi diagnosis là NONE, Frontend cần kiểm tra thêm is_anomaly
và reason để phân biệt Cell bình thường với Cell suy giảm
nhưng chưa xác định được nguyên nhân.

department có thể là Phòng Vận hành, Phòng Kỹ thuật hoặc null.

#### Phác đồ xử lý và liên kết GPS (Tính năng #2a - Tuần 7)

Phụ trách phát triển: Võ Anh Thao.

API Diagnosis được mở rộng để cung cấp phác đồ xử lý
theo nguyên nhân lỗi đã được xác định từ cây chẩn đoán.

| diagnosis | action_mode | estimated_minutes |
|---|---|---:|
| RRC | FIELD_DISPATCH | 60 |
| S1 | FIELD_DISPATCH | 90 |
| E-RAB | REMOTE_FIX | 30 |
| NONE | null | null |

Nguyên tắc xử lý:

- RRC: Kiểm tra thiết bị, ăng-ten và vùng phủ tại hiện trường.
- S1: Kiểm tra đường truyền và thiết bị chung của trạm.
- E-RAB: Kiểm tra cấu hình và tài nguyên mạng từ xa.
- Mỗi phác đồ gồm từ 3 đến 4 bước kiểm tra cụ thể.
- Khi diagnosis là NONE, playbook_steps trả về mảng rỗng.
- Thời gian xử lý là giá trị ước lượng phục vụ Prototype.
- Tọa độ GPS được lấy từ bảng network_cells.
- Khi tọa độ bị thiếu hoặc không hợp lệ, google_maps_url
  trả về null.

Định dạng liên kết Google Maps:

`https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>`

API chỉ đề xuất phương án xử lý, không trực tiếp thay đổi
cấu hình hoặc điều khiển thiết bị mạng.

Frontend sử dụng các trường phản hồi mới để hiển thị
phác đồ xử lý, thời gian dự kiến và nút chỉ đường.


### 7.7. Mã lỗi HTTP

| HTTP Status | Ý nghĩa |
|---|---|
| 200 | Chẩn đoán thành công, bao gồm kết quả NONE |
| 400 | cellName không hợp lệ |
| 404 | Không tìm thấy Cell |
| 422 | Chưa đủ dữ liệu KPI của Cell để chẩn đoán |
| 500 | Lỗi truy vấn hoặc lỗi xử lý Backend |

Ví dụ HTTP 400:

```json
{
  "status": "error",
  "message": "Tên Cell không hợp lệ"
}
```

Ví dụ HTTP 404:

```json
{
  "status": "error",
  "message": "Không tìm thấy Cell trong hệ thống"
}
```

Ví dụ HTTP 422:

```json
{
  "status": "error",
  "message": "Cell chưa có đủ dữ liệu KPI để chẩn đoán"
}
```

Ví dụ HTTP 500:

```json
{
  "status": "error",
  "message": "Lỗi truy vấn cơ sở dữ liệu khi chẩn đoán Cell"
}
```

---

## 8. Hợp đồng API v2 - Module Priority

### 8.1. Thông tin chung

- Tên chức năng: Tính điểm ưu tiên thuê bao P1/P2/P3.
- Method đề xuất: POST.
- Endpoint đề xuất: `/api/priority`.
- Phụ trách triển khai: Nguyễn Ngọc Duy.
- Phụ trách đặc tả: Võ Anh Thao.
- Content-Type: application/json.

Hợp đồng này là đề xuất để nhóm thống nhất trước khi triển khai.
API Priority chưa được triển khai trong phạm vi công việc
Diagnosis của Võ Anh Thao.

### 8.2. Request JSON

```json
{
  "cell_name": "4G-CRA032M11-CTO",
  "affected_subscribers": 300,
  "vip_subscribers": 4,
  "risk_percent": 75,
  "affected_cells": 2,
  "data_source": "SIMULATED"
}
```

### 8.3. Đặc tả đầu vào

| Trường | Kiểu | Bắt buộc | Điều kiện |
|---|---|---|---|
| cell_name | string | Có | Tên Cell hợp lệ |
| affected_subscribers | integer | Có | Không âm |
| vip_subscribers | integer | Có | Không âm và không lớn hơn affected_subscribers |
| risk_percent | number | Có | Từ 0 đến 100 |
| affected_cells | integer | Có | Từ 1 đến 3 trong Prototype |
| data_source | string | Có | SIMULATED hoặc REAL |

Không chấp nhận giá trị null hoặc dữ liệu thiếu đối với các
trường tham gia công thức tính điểm.

Cell phải tồn tại và đang có cảnh báo suy giảm.
Backend cần xác minh dữ liệu phạm vi ảnh hưởng trước khi sử dụng
kết quả cho nghiệp vụ thực tế.

### 8.4. Công thức tính điểm

S_subscriber = min(affected_subscribers / 500, 1) * 100

S_vip = min(vip_subscribers / 10, 1) * 100

S_risk = risk_percent

S_scope = affected_cells / 3 * 100

Priority Score =
    0.40 * S_subscriber
  + 0.30 * S_vip
  + 0.20 * S_risk
  + 0.10 * S_scope

Phân loại:

- P1: Score >= 75.
- P2: 45 <= Score < 75.
- P3: Score < 45.

Phân loại theo điểm chưa làm tròn.

Chi tiết công thức và ba ví dụ tính tay được mô tả tại Mục 10
của `docs/requirements_analysis.md`.

### 8.5. Response JSON HTTP 200 đề xuất

```json
{
  "status": "success",
  "message": "Tính điểm ưu tiên thuê bao thành công",
  "data": {
    "cell_name": "4G-CRA032M11-CTO",
    "priority": "P2",
    "priority_score": 57.67,
    "data_source": "SIMULATED",
    "formula_version": "prototype-v1",
    "inputs": {
      "affected_subscribers": 300,
      "vip_subscribers": 4,
      "risk_percent": 75,
      "affected_cells": 2
    },
    "score_components": {
      "subscriber_score": 60,
      "vip_score": 40,
      "risk_score": 75,
      "scope_score": 66.67
    },
    "weights": {
      "subscriber": 0.4,
      "vip": 0.3,
      "risk": 0.2,
      "scope": 0.1
    },
    "sla": {
      "response_minutes": 30,
      "resolution_minutes": 240,
      "verification_minutes": 120
    }
  }
}
```

### 8.6. Mã lỗi HTTP đề xuất

| HTTP Status | Ý nghĩa |
|---|---|
| 200 | Tính điểm thành công |
| 400 | Thiếu tham số hoặc tham số không hợp lệ |
| 404 | Không tìm thấy Cell |
| 422 | Cell không có cảnh báo hoặc dữ liệu không đủ điều kiện tính điểm |
| 500 | Lỗi xử lý Backend |

Ví dụ HTTP 400:

```json
{
  "status": "error",
  "message": "Số thuê bao quan trọng không được lớn hơn số thuê bao bị ảnh hưởng"
}
```

Ví dụ HTTP 404:

```json
{
  "status": "error",
  "message": "Không tìm thấy Cell trong hệ thống"
}
```

Ví dụ HTTP 422:

```json
{
  "status": "error",
  "message": "Cell không đủ điều kiện tính điểm ưu tiên"
}
```

Ví dụ HTTP 500:

```json
{
  "status": "error",
  "message": "Lỗi xử lý khi tính điểm ưu tiên thuê bao"
}
```

### 8.7. Giới hạn dữ liệu Prototype

Các trường affected_subscribers và vip_subscribers chưa được
lưu trong schema network_cells hiện tại.

Dữ liệu thuê bao giả lập phải được phân biệt với dữ liệu thực tế
thông qua trường data_source.

Trọng số, mốc chuẩn hóa và thời hạn SLA trong hợp đồng này
là đề xuất của nhóm, cần được xác nhận trước khi sử dụng
cho nghiệp vụ chính thức.

---

## 9. Quy trình xử lý cảnh báo v2 và hậu kiểm

```mermaid
flowchart TD
    A[Phát hiện Cell suy giảm] --> B[Chẩn đoán nguyên nhân]
    B --> C[Tính điểm ưu tiên P1 P2 P3]
    C --> D[Phân công phòng phụ trách]
    D --> E[Tiếp nhận cảnh báo theo SLA]
    E --> F{Phương án xử lý}
    F -->|Fix từ xa| G[Kiểm tra và can thiệp theo phê duyệt]
    F -->|Đi hiện trường| H[Điều phối nhân sự kiểm tra]
    F -->|Chưa xác định| I[Bổ sung dữ liệu]
    I --> B
    G --> J{Khắc phục thành công?}
    H --> J
    J -->|Không| B
    J -->|Có| K[Hậu kiểm KPI trong 2 giờ]
    K --> L{Đủ dữ liệu hậu kiểm?}
    L -->|Không| K
    L -->|Có| M{KPI phục hồi?}
    M -->|Có| N[Xác nhận RESOLVED]
    M -->|Không| O[REOPENED]
    O --> B
```

API Diagnosis và Priority chỉ hỗ trợ phân tích, chẩn đoán,
xếp hạng cảnh báo và đề xuất phương án.

Việc quản lý ticket, ghi nhận SLA, cập nhật trạng thái và
hậu kiểm tự động là phạm vi phát triển tiếp theo.

---

## 10. Kế hoạch kiểm thử và bàn giao v2

### 10.1. Kiểm thử Backend

| Test | Tình huống | Kết quả kỳ vọng |
|---|---|---|
| Test 16 | Một Cell lỗi RRC | RRC, Đi hiện trường |
| Test 17 | Ba Cell cùng trạm lỗi S1 | S1, Đi hiện trường |
| Test 18 | Cell rớt kết nối cao và có cờ E-RAB | E-RAB, Fix từ xa |

Ba test sử dụng dữ liệu giả lập có kiểm soát và kiểm tra
API qua HTTP, không sửa dữ liệu PostgreSQL.

Kiểm thử tích hợp truy vấn PostgreSQL thực tế cần được thực hiện
riêng sau khi khởi động cơ sở dữ liệu của nhóm.

Các trường hợp kiểm thử bổ sung khi tích hợp:

- Cell bình thường trả NONE.
- Cell suy giảm nhưng không khớp ba nhánh trả NONE.
- Cell không tồn tại trả 404.
- Tên Cell không hợp lệ trả 400.
- Cell thiếu dữ liệu KPI trả 422.
- Các Cell không cùng khung giờ không được kết luận S1 hoặc RRC.

### 10.2. Bàn giao cho Nguyễn Ngọc Duy

- Thống nhất công thức điểm ưu tiên.
- Điều chỉnh trọng số và các mốc chuẩn hóa theo nghiệp vụ.
- Triển khai Priority API theo hợp đồng đã thống nhất.
- Kiểm thử các mức điểm và các giá trị tại ranh giới P1/P2/P3.

### 10.3. Bàn giao cho Đỗ Ngọc Lân

- Tích hợp GET /api/diagnosis/:cellName vào
  `frontend-webgis/src/services/api.js`.
- Sử dụng encodeURIComponent khi truyền cellName.
- Xử lý các mã lỗi 400, 404, 422 và 500.
- Giữ nguyên tên các trường theo hợp đồng API.
- Không tự suy diễn nguyên nhân lỗi ở phía Frontend.

### 10.4. Bàn giao cho Minh Trường

Xây dựng Panel chẩn đoán trong Đợt 3, hiển thị:

- Tên Cell và tên trạm.
- Mã chẩn đoán RRC, S1, E-RAB hoặc NONE.
- Phòng phụ trách.
- Phương án xử lý đề xuất.
- Lý do chẩn đoán bằng tiếng Việt.
- Số Cell bị ảnh hưởng trên tổng số Cell cùng trạm.
- Thời điểm cập nhật KPI.
- Phương án xử lý từ xa hoặc đi hiện trường theo action_mode.
- Danh sách các bước xử lý theo playbook_steps.
- Thời gian xử lý dự kiến theo estimated_minutes.
- Nút mở chỉ đường Google Maps theo google_maps_url.

Khi complete_station_data là false, hiển thị thông tin
chưa đủ dữ liệu so sánh phạm vi ảnh hưởng.

Khi diagnosis là NONE và is_anomaly là true, hiển thị
chưa xác định nguyên nhân thay vì thông báo mạng bình thường.
