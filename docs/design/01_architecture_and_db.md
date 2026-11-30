# Thiết kế Kiến trúc Tổng thể & Cơ sở dữ liệu Không gian (PostGIS)

## 1. Kiến trúc Microservices 4 tầng

Hệ thống **VNPT NetGuard AIOps** được thiết kế theo kiến trúc Microservices tách biệt 4 phân hệ độc lập, giao tiếp qua RESTful API / JSON và đóng gói bằng Docker Compose:

1. **Tầng Dữ liệu Không gian (`database` - PostgreSQL 15 + PostGIS 3.4)**:
   - Lưu trữ tọa độ WGS 84 (`GEOMETRY(Point, 4326)`) kèm chỉ mục không gian `GIST`.
   - Hỗ trợ tính khoảng cách hình cầu (`ST_Distance`), truy vấn bán kính (`ST_DWithin`) và gom cụm vùng suy giảm (`ST_ClusterDBSCAN`).
2. **Tầng Dịch vụ AI (`ai-service` - FastAPI, Python 3.11)**:
   - Tiền xử lý chuỗi KPI 4G LTE theo quy chuẩn VNPT NET (Tầng 1 A1 và Tầng 2 A4).
   - Phục vụ mô hình XGBoost (phân loại A1) và LSTM (dự báo chuỗi thời gian A4) qua endpoint `/predict` và `/predict/vnpt-cell`.
3. **Tầng Backend & AI Gateway (`backend-service` - Node.js / Express)**:
   - Xác thực tham số, truy vấn không gian PostGIS, thống kê KPI theo tỉnh/nhóm lỗi và đóng vai trò API Gateway chuyển tiếp dự báo sang `ai-service` với timeout 3.000 ms.
   - Tích hợp cơ chế dự phòng (`Fallback_VNPT_Rule_Engine`) đảm bảo hệ thống vẫn trả kết quả phân loại Phòng Vận hành / Phòng Kỹ thuật khi `ai-service` tạm thời ngoại tuyến.
4. **Tầng Giao diện Web GIS (`frontend-webgis` - React + Vite + React-Leaflet)**:
   - Trực quan hóa bản đồ trạm/cell 4 tỉnh miền Nam, lớp heatmap, vùng cụm suy giảm và bảng điều phối kỹ sư NOC.

---

## 2. Thiết kế Cơ sở dữ liệu (`database/init.sql`)

### 2.1. Bảng `stations`
Lưu trữ thông tin tổng quan cấp trạm BTS/eNodeB (`station_code`, `province`, `latitude`, `longitude`, `geom`, các KPI tổng hợp và `risk_level`), giữ tương thích ngược với các API nền tảng.

### 2.2. Bảng `network_cells` (Mô hình 1 Trạm - 3 Cell)
Mỗi trạm eNodeB (`node_name`) quản lý 3 cell phủ sóng (`cell_id` 11, 12, 13):
- **Định danh & Không gian**: `node_name`, `cell_name` (UNIQUE), `enodeb_id`, `cell_id`, `province`, `province_code`, `latitude`, `longitude`, `geom`.
- **Chỉ số KPI Tầng 1**: `cssr`, `service_drop_all`, `traffic_gb`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`.
- **Phân loại & Nguyên nhân gốc**: `a1_rule_group` (`A1_rule_vh`, `A1_rule_kt`, `NORMAL`), `a4_flags` (`TEXT[]`), `is_anomaly`.
- **Dữ liệu đồng bộ 4 tỉnh**: Bao gồm 9 cell mẫu chuẩn VNPT (`4G-CRA032M-CTO`, `4G-CTH013M-BTE`, `4G-CPH070M-AGG`) và 24 cell mô phỏng trải đều 4 tỉnh miền Nam (`CTO`, `BTE`, `AGG`, `HCM`) đồng bộ từ pipeline ETL của Thanh Thúy.

### 2.3. Bảng `cell_kpi_history` (Chuỗi lịch sử 12 giờ)
Lưu trữ lịch sử KPI theo giờ cho từng `cell_name` (khóa ngoại tham chiếu `network_cells(cell_name) ON DELETE CASCADE`, ràng buộc duy nhất `(cell_name, sta_datetime)` và chỉ mục `idx_cell_kpi_history_cell_time (cell_name, sta_datetime DESC)`). Bảng này cung cấp chuỗi đầu vào 12 giờ liên tiếp cho biểu đồ xu hướng NOC và mô hình LSTM dự báo A4.

---

## 3. Thiết kế API Gateway & Lịch sử Cell (`backend-service`)

1. **`GET /api/analytics/cell-history/:cellName?hours=12`**:
   - Kiểm tra hợp lệ `cellName` (3–60 ký tự) và `hours` (1–72).
   - Truy vấn `cell_kpi_history` theo thứ tự thời gian tăng dần để cấp dữ liệu cho Frontend và AI Service.
2. **`POST /api/analytics/predict-cell`**:
   - Nhận bộ KPI hiện tại (`cell_name`, `traffic_gb`, `cssr`, `service_drop_all`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`) và mảng `history_12h` tùy chọn.
   - Chuyển tiếp tới `POST ${AI_SERVICE_URL}/predict/vnpt-cell`; nếu quá 3 giây hoặc mất kết nối sẽ tự động chuyển sang `Fallback_VNPT_Rule_Engine` (dùng chung hàm `evaluateVnptRules`).
   - Trả về xác suất suy giảm, nhóm lỗi (`A1_rule_vh` / `A1_rule_kt` / `NORMAL`), bộ phận tiếp nhận (`Phòng Vận hành` / `Phòng Kỹ thuật`) và khuyến nghị xử lý cho NOC.

---

## 4. Bàn giao tích hợp Tuần 5

- **Lương Tâm Như (`ai-service`)**: Mở endpoint `POST /predict/vnpt-cell` nhận đúng JSON payload từ AI Gateway của Backend và trả về `is_anomaly`, `a1_rule_group`, `risk_probability`, `triggered_anomalies`.
- **Ngọc Lân, Minh Trường, Ngọc Quý (`backend-service` & `frontend-webgis`)**: Sử dụng `GET /api/analytics/cell-history/:cellName` và `POST /api/analytics/predict-cell` để hiển thị xu hướng 12 giờ và nút Dự báo AI trên Sidebar/Popup bản đồ.
