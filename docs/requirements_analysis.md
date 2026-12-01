
# PHÂN TÍCH YÊU CẦU HỆ THỐNG VNPT NETGUARD AIOPS

**Đề tài N3.2:** Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng  
**Phụ trách:** Võ Anh Thao – Backend Developer  
**Mốc thực hiện:** Tuần 4

## 1. Mục tiêu hệ thống

VNPT NetGuard AIOps hỗ trợ giám sát chất lượng mạng 4G LTE, phát hiện Cell bất thường qua các KPI Ericsson và xác định khu vực có nguy cơ suy giảm chất lượng mạng trên bản đồ WebGIS.

Hệ thống gồm ba tầng xử lý:
- **Tầng 1 (A1):** Phát hiện bất thường dựa trên 5 KPI, phân loại nhóm Vận hành và Kỹ thuật.
- **Tầng 2 (A4):** Phân tích 7 cờ bất thường từ các Counter Ericsson.
- **Tầng 3 (GIS):** Gom các Cell suy giảm gần nhau thành khu vực cảnh báo bằng PostGIS.

## 2. Mô hình dữ liệu 1 Trạm – 3 Cell

Theo yêu cầu VNPT, một trạm eNodeB thường có 3 Cell tương ứng các hướng phát sóng. Đây là mô hình điển hình, không phải ràng buộc bắt buộc mọi trạm phải có đúng 3 Cell. Đơn vị đánh giá KPI là từng Cell theo từng giờ, không phải toàn trạm.

Ví dụ:

```text
Trạm: 4G-CRA032M-CTO (ENODEB_ID: 620251)
   |
   |-- 4G-CRA032M11-CTO (CELL_ID: 11)
   |-- 4G-CRA032M12-CTO (CELL_ID: 12)
   |-- 4G-CRA032M13-CTO (CELL_ID: 13)
```

Bảng `network_cells` trong `database/init.sql` lưu:
- `node_name`, `cell_name`, `enodeb_id`, `cell_id`: Định danh trạm và Cell.
- `province`, `province_code`: Khu vực quản lý.
- `latitude`, `longitude`, `geom`: Tọa độ phục vụ WebGIS.
- Các KPI: `cssr`, `service_drop_all`, `traffic_gb`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`.
- `a1_rule_group`: Nhóm lỗi Tầng 1.
- `a4_flags`: Các cờ bất thường Tầng 2.
- `is_anomaly`: Trạng thái bất thường.

Dữ liệu khởi tạo gồm 9 Cell thuộc 3 trạm mẫu tại Cần Thơ, Bến Tre và An Giang.

## 3. Tầng 1 – Phát hiện bất thường A1

Hệ thống sử dụng 5 điều kiện KPI theo hàm `a1_flags()` trong `ai-service/vnpt_kpi_rules.py`.

### 3.1. Bảng ngưỡng 5 KPI

- `cssr`: Tỷ lệ thiết lập cuộc gọi thành công (%).
- `service_drop_all`: Chỉ số rớt cuộc gọi (%).
- Traffic Down: Lưu lượng suy giảm bất thường so với lịch sử.
- Traffic Up: Lưu lượng tăng cao bất thường so với lịch sử.
- `user_dl_avg_thput`: Thông lượng tải xuống trung bình của người dùng; đánh giá suy giảm so với lịch sử.

Mỗi cặp điều kiện Traffic và ngưỡng KPI tương ứng phải đồng thời thỏa mãn để bật cờ bất thường của Cell tại giờ đó.

| KPI | Điều kiện theo Traffic (GB) | Ngưỡng bất thường |
|---|---|---|
| CSSR | >5 / 1–5 / 0.1–<1 / <0.1 | <95% / 90–95% / 75–90% / <75% |
| Service Drop All | >5 / 1–5 / 0.1–<1 / <0.1 | >5% / 5–10% / 10–20% / >20% |
| Traffic Down | >7 / 3–7 / 1–<3 | <10% / 5–10% / 2–5% lịch sử |
| Traffic Up | >3 / 0.5–3 / <0.5 | >450% / 450–1000% / >1000% lịch sử |
| User DL Avg Throughput | >10 / >5–10 / >2–5 / 1–2 / <1 | <30% / 20–30% / 10–20% / 5–10% / <5% lịch sử |

Các khoảng dùng `between()` bao gồm hai đầu mút; các dấu `<`, `>` trong bảng là điều kiện nghiêm ngặt. Các biên Traffic được phân chia theo mã nguồn để tránh chồng lấn; Excel có cách ghi một số khoảng chưa rõ biên (ví dụ `<0,1GB -> 1GB`), nên bảng trên mô tả cách triển khai hiện tại. Không suy diễn các khoảng ngoài bảng thành điều kiện bất thường.

**So sánh với dữ liệu lịch sử:** Với mỗi Cell tại giờ t, lấy trung bình 12 mẫu của cùng Cell, cùng thứ và cùng giờ tại 12 tuần trước (t − 7k ngày, k = 1…12).

```text
traffic_percent_hour = 100 * traffic_gb / traffic_avg
user_dl_avg_thput_percent_hour = 100 * user_dl_avg_thput / user_dl_avg_thput_avg
```

Đây là tỷ lệ so với trung bình lịch sử, không phải phần trăm chênh lệch: 100% là bằng trung bình, 10% là còn một phần mười trung bình. Mã ETL yêu cầu đủ 12 mẫu và mẫu số dương; thiếu dữ liệu hoặc tỷ lệ không hợp lệ được biểu diễn bằng NaN. `a1_ready` cho biết đủ dữ liệu đánh giá cả năm điều kiện; các cờ vẫn được tính riêng trên dữ liệu khả dụng.

### 3.2. Phân loại nhóm A1

**Nhóm Vận hành (`A1_rule_vh`):**
- `anomaly_cssr`
- `anomaly_service_drop_all`
- `anomaly_traffic_down`

**Nhóm Kỹ thuật (`A1_rule_kt`):**
- `anomaly_traffic_up`
- `anomaly_user_dl_avg_thput`

Quy tắc tổng hợp:

```text
A1_rule_vh = CSSR OR Service Drop OR Traffic Down
A1_rule_kt = Traffic Up OR Throughput Down
is_anomaly = A1_rule_vh OR A1_rule_kt
```

Theo Excel, cả hai nhóm đều thuộc loại `Cell_Critical`. Một Cell có thể thỏa cả hai nhóm tại cùng một giờ trong dữ liệu ETL. Riêng trường `a1_rule_group` của bảng snapshot chỉ lưu một nhãn, ưu tiên `A1_rule_vh` trước `A1_rule_kt`.

## 4. Tầng 2 – Phân tích 7 Counter/cờ A4

Các cờ A4 hỗ trợ nhận diện nguyên nhân bất thường từ Counter Ericsson.

| STT | Cờ A4 | Nội dung kiểm tra |
|---|---|---|
| 1 | `A4_rrcincrease` | Lượt yêu cầu thiết lập RRC tăng bất thường |
| 2 | `A4_rrcfailure` | Thiết lập RRC thất bại |
| 3 | `A4_s1signallingfailure` | Thiết lập báo hiệu S1 thất bại |
| 4 | `A4_erabfailure` | Thiết lập E-RAB thất bại |
| 5 | `A4_hoprepfailure` | Chuẩn bị Handover thất bại |
| 6 | `A4_hoexefailure` | Thực hiện Handover thất bại |
| 7 | `A4_erabrelabnormal` | Giải phóng E-RAB bất thường |

### 4.1. RRC tăng bất thường (`A4_rrcincrease`)

Lấy `pmRrcConnEstabAtt` hiện tại chia cho trung bình 8 mẫu của cùng Cell, cùng thứ và giờ trong 8 tuần trước. Tỷ lệ dưới đây biểu diễn theo phần trăm; mã nguồn dùng hệ số tương ứng (150% = 1.5).

| RRC Attempts hiện tại | Tỷ lệ so với lịch sử |
|---|---|
| >50.000 | >150% |
| >25.000 đến 50.000 | >200% |
| >10.000 đến 25.000 | >250% |
| >5.000 đến 10.000 | >400% |
| >1.000 đến 5.000 | >800% |
| 500 đến 1.000 | >1500% |
| <500 hoặc thiếu | Không xét |

Bật cờ khi thỏa điều kiện 8 giờ liên tục trong khung 06:00–22:00. Các biên được ghi theo thứ tự ưu tiên trong mã nguồn hiện tại.

### 4.2. Công thức 6 Counter còn lại

Đặt F là số lỗi (hoặc số lần giải phóng bất thường), D là mẫu số tương ứng. Công thức chung: `rate = 100 * F / D`, `weight = F * rate`.

| Counter | F | D |
|---|---|---|
| `rrcfailure` | `pmRrcConnEstabAtt - pmRrcConnEstabAttReatt - pmRrcConnEstabSucc` | `pmRrcConnEstabAtt - pmRrcConnEstabAttReatt` |
| `s1signallingfailure` | `pmS1SigConnEstabAtt - pmS1SigConnEstabSucc` | `pmS1SigConnEstabAtt` |
| `erabfailure` | `pmErabEstabAttInit - pmErabEstabSuccInit` | `pmErabEstabAttInit` |
| `hoprepfailure` | `pmHoPrepAttLteIntraF - pmHoPrepSuccLteIntraF` | `pmHoPrepAttLteIntraF` |
| `hoexefailure` | `pmHoExeAttLteIntraF - pmHoExeSuccLteIntraF` | `pmHoExeAttLteIntraF` |
| `erabrelabnormal` | `pmErabRelAbnormalEnbAct` | `pmErabRelNormalEnb + pmErabRelMme` |

Quy trình áp dụng độc lập cho mỗi Counter:

1. Xác định mã tỉnh từ 3 ký tự cuối của `CELL_NAME`.
2. Tính trọng số từng Cell theo giờ; tỷ lệ có mẫu số không dương hoặc tử số âm được coi là không hợp lệ.
3. Xếp hạng trọng số giảm dần trong từng nhóm tỉnh–giờ, lấy Top 10% (mã nguồn làm tròn lên số lượng giá trị hợp lệ, xử lý đồng hạng theo thứ tự và yêu cầu trọng số dương).
4. Bật cờ A4 khi cùng Cell thỏa điều kiện 6 giờ liên tục trong khung 06:00–22:00. Giờ bị thiếu hoặc không thỏa điều kiện làm gián đoạn chuỗi.

Tên cờ Handover trong Excel có chỗ thêm hậu tố `weight`; tài liệu sử dụng tên cờ thực tế trong mã nguồn là `A4_hoprepfailure` và `A4_hoexefailure`.

### 4.3. Mối liên hệ Counter và KPI

| Counter | KPI liên quan | Ý nghĩa nghiệp vụ |
|---|---|---|
| `rrcincrease` | CSSR, Traffic | Số yêu cầu RRC tăng có thể kéo theo Traffic tăng và CSSR giảm khi tải cao. |
| `rrcfailure` | CSSR | Lỗi thiết lập RRC làm giảm tỷ lệ thành công RRC. |
| `s1signallingfailure` | CSSR | Lỗi báo hiệu S1 làm giảm tỷ lệ thiết lập S1 thành công. |
| `erabfailure` | CSSR | Lỗi thiết lập E-RAB làm giảm tỷ lệ thiết lập E-RAB thành công. |
| `hoprepfailure` | Handover (HO) | Lỗi chuẩn bị chuyển giao; cần kiểm tra cả Cell lân cận. |
| `hoexefailure` | Handover (HO) | Lỗi thực hiện chuyển giao; cần kiểm tra cả Cell lân cận. |
| `erabrelabnormal` | Service Drop All | Giải phóng E-RAB bất thường tăng có thể làm chỉ số rớt cuộc gọi tăng. |

CSSR được tính từ tích ba tỷ lệ thành công RRC, S1 và E-RAB (quy về %). Handover là chỉ số hỗ trợ chẩn đoán, không phải KPI thứ sáu của Tầng 1. Excel không xác định quan hệ trực tiếp giữa từng cờ A4 và Throughput; không mặc định suy giảm Throughput do một Counter cụ thể.

Một Cell có thể có nhiều cờ trong `a4_flags`. A4 hỗ trợ phân tích nguyên nhân khả dĩ, không tự thay thế kết quả A1 hoặc việc xác minh sự cố thực tế. ETL tính A4 độc lập với các cờ A1.

## 5. Tầng 3 – Gom cụm Cell thành khu vực suy giảm

### 5.1. Mục đích

Xác định các Cell bất thường có vị trí gần nhau và gom thành khu vực cảnh báo trên WebGIS.

Dữ liệu tọa độ được lưu tại `network_cells.geom`, kiểu `GEOMETRY(Point, 4326)`.

### 5.2. Quy trình

```text
network_cells
      |
Lọc Cell bất thường
      |
Lấy tọa độ PostGIS
      |
ST_ClusterDBSCAN
      |
Gom Cell theo cluster_id
      |
Thống kê A1, A4 và KPI
      |
GeoJSON
      |
Frontend WebGIS
```

Backend sử dụng:
- `ST_ClusterDBSCAN`: Gom nhóm Cell theo khoảng cách.
- `ST_DWithin`: Kiểm tra Cell lân cận.
- `ST_AsGeoJSON`: Trả dữ liệu không gian cho bản đồ.

API đã triển khai:

```http
GET /api/spatial/clusters-geojson
```

Tham số chính:
- `radius`: Bán kính gom cụm, mặc định 3000 m.
- `min_cells`: Số Cell tối thiểu, mặc định 1.
- `province_code`: Lọc theo tỉnh.
- `a1_rule_group`: Lọc theo nhóm A1.
- `a4_flag`: Lọc theo cờ A4.

**Điều kiện nghiệp vụ:** Khu vực suy giảm phải có nhiều Cell suy giảm gần nhau. Để sử dụng API hiện tại theo nghĩa này, truyền `min_cells=2` (hoặc lớn hơn nếu nhóm thống nhất). `min_cells=1` vẫn cho phép hiển thị Cell lỗi đơn lẻ.

```http
GET /api/spatial/clusters-geojson?radius=3000&min_cells=2
```

Mã nguồn gom cụm với `ST_ClusterDBSCAN(..., 1)` rồi lọc theo số Cell trong cụm. Các Cell có thể nối tiếp nhau thành cụm; không yêu cầu mọi cặp Cell đều cách nhau dưới bán kính. Bán kính 3000 m và lựa chọn tối thiểu 2 Cell là cấu hình/diễn giải kỹ thuật, không phải ngưỡng cố định được quy định trong hai Excel VNPT. Nhiều Cell có thể thuộc cùng một trạm; nếu cần phân biệt nhiều trạm suy giảm, phải bổ sung tiêu chí riêng. Snapshot cần đại diện cùng thời điểm đánh giá để tránh gom các lỗi không đồng thời.

Code hiện tại quy đổi bán kính mét sang độ trong `ST_ClusterDBSCAN` bằng phép xấp xỉ `radius / 111320.0`; `ST_DWithin` sử dụng kiểu `geography` để đo khoảng cách theo mét.

## 6. Yêu cầu thống kê Backend

Bổ sung chức năng đếm Cell theo nhóm lỗi A1 từ bảng `network_cells`.

**API mới:**

```http
GET /api/stats/cell-errors
```

Hỗ trợ lọc theo `province_code` và `node_name`.

Kết quả gồm:
- `total_cells`: Tổng Cell.
- `a1_rule_vh_count`: Cell lỗi Vận hành.
- `a1_rule_kt_count`: Cell lỗi Kỹ thuật.
- `error_cells`: Tổng Cell thuộc hai nhóm lỗi.
- `normal_cells`: Cell bình thường.
- `insufficient_data_cells`: Cell mang nhãn `INSUFFICIENT_DATA`.
- `other_cells`: Cell có nhãn NULL hoặc ngoài bốn nhóm đã biết.
- `group_counts`: Đối tượng số đếm theo `A1_rule_vh`, `A1_rule_kt`, `NORMAL`, `INSUFFICIENT_DATA`, `OTHER`.

API đếm bản ghi snapshot theo nhãn `a1_rule_group`, không đếm độc lập hai cờ A1 của ETL. Do mỗi bản ghi chỉ có một nhãn, `error_cells = a1_rule_vh_count + a1_rule_kt_count`. Tổng Cell bằng tổng lỗi, bình thường, thiếu dữ liệu và nhóm khác. Phản hồi HTTP 200 chứa `status`, `message`, các trường số đếm ở cấp ngoài và lặp lại trong `data`; tham số không hợp lệ trả 400, lỗi truy vấn trả 500.

Theo dữ liệu mẫu trong `init.sql`:

| Trạng thái | Số Cell |
|---|---:|
| A1_rule_vh | 3 |
| A1_rule_kt | 2 |
| NORMAL | 4 |
| Tổng | 9 |

Hai API cũ `/api/stats/high-risk` và `/api/stats/summary` được giữ nguyên.

## 7. Liên kết với công việc của nhóm

| Thành phần | Tệp liên quan | Vai trò |
|---|---|---|
| Database | `database/init.sql` | Lưu trạm, Cell, KPI và tọa độ |
| KPI ETL | `ai-service/vnpt_kpi_rules.py` | Tính các điều kiện A1 và A4 |
| Spatial GIS | `backend-service/controllers/spatialController.js` | Gom cụm Cell và xuất GeoJSON |
| Backend Stats | `backend-service/controllers/statsController.js` | Thống kê trạm và Cell lỗi |
| Frontend | `frontend-webgis/src/App.jsx` | Hiển thị Dashboard và bản đồ |

## 8. Kết luận

Phân tích yêu cầu xác định mô hình dữ liệu 1 Trạm – 3 Cell, bộ quy tắc 5 KPI A1, 7 cờ A4 và phương pháp gom cụm Cell bằng PostGIS.

Phần Backend của Thao bổ sung API thống kê Cell lỗi theo nhóm Vận hành/Kỹ thuật, sử dụng dữ liệu do nhóm xây dựng và giữ nguyên chức năng thống kê trạm hiện có.

**Phạm vi xác minh:** Tài liệu mô tả yêu cầu nghiệp vụ và mã nguồn trong bản ZIP được cung cấp; chưa xác nhận kết quả chạy API trên PostgreSQL hoặc hiệu quả dự báo tương lai.

**Tài liệu nghiệp vụ VNPT:** `CácKPIcandanhgia.xlsx`, `Các counter tạo nên thành phần KPI.xlsx`.

**Tài liệu tham chiếu mã nguồn:** `database/init.sql`, `ai-service/vnpt_kpi_rules.py`, `backend-service/controllers/spatialController.js`, `backend-service/controllers/statsController.js`, `backend-service/routes/statsRoutes.js`.
