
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



---

## 9. Đặc tả Cây chẩn đoán nguyên nhân lỗi Cell (Yêu cầu #8)

### 9.1. Mục tiêu

Hỗ trợ nhân viên NOC nhận diện nguyên nhân nghi ngờ gây suy giảm
chất lượng mạng tại từng Cell, xác định phạm vi ảnh hưởng và đề xuất
phương án xử lý phù hợp.

API triển khai:

GET /api/diagnosis/:cellName

Nguồn dữ liệu:

- Bảng `network_cells`: Thông tin định danh Cell và KPI snapshot.
- Bảng `cell_kpi_history`: Lịch sử KPI theo thời gian.
- Trường `a1_rule_group`: Phân loại phòng phụ trách.
- Trường `a4_flags`: Các dấu hiệu nguyên nhân gốc.
- Trường `is_anomaly`: Trạng thái suy giảm chất lượng mạng.

Hệ thống lựa chọn bản ghi KPI mới nhất giữa snapshot và lịch sử.
Nếu hai bản ghi có cùng thời điểm, ưu tiên dữ liệu snapshot.

Việc so sánh phạm vi ảnh hưởng giữa các Cell chỉ thực hiện đối với
các Cell có KPI hợp lệ trong cùng khung giờ.

### 9.2. Quy tắc chẩn đoán

| Mã lỗi | Điều kiện | Nguyên nhân nghi ngờ | Khuyến nghị |
|---|---|---|---|
| S1 | Đủ 3 Cell cùng trạm, cả 3 suy giảm và cùng có A4_s1signallingfailure | Sự cố truyền dẫn chung của trạm | Đi hiện trường |
| RRC | Đủ 3 Cell cùng trạm, chỉ một Cell suy giảm và Cell đó có A4_rrcfailure | Sự cố cục bộ tại hướng phát sóng ăng-ten | Đi hiện trường |
| E-RAB | Cell suy giảm, Service Drop All > 5% và có A4_erabrelabnormal | Giải phóng kết nối bất thường | Fix từ xa |
| NONE | Cell bình thường hoặc không đủ bằng chứng cho ba nhánh trên | Chưa xác định nguyên nhân | Tiếp tục giám sát hoặc xác minh |

Thứ tự ưu tiên chẩn đoán: S1, RRC, E-RAB, NONE.

Ngưỡng Service Drop All > 5% ở nhánh E-RAB là điều kiện sàng lọc
bổ sung của Prototype. Điều kiện này không thay thế bộ quy tắc A1
phụ thuộc Traffic đã được đặc tả tại Mục 3.

Các kết luận về lỗi ăng-ten và truyền dẫn là giả thuyết chẩn đoán,
không phải kết luận chắc chắn về hư hỏng vật lý.

Đối với trạm không đủ 3 Cell hoặc dữ liệu các Cell không cùng khung
giờ, hệ thống không kết luận RRC hoặc S1 theo phạm vi ảnh hưởng.

### 9.3. Cây quyết định chẩn đoán

```mermaid
flowchart TD
    A[Nhận cellName] --> B[Đọc KPI mới nhất]
    B --> C{Cell tồn tại?}
    C -->|Không| D[HTTP 404]
    C -->|Có| E{KPI hợp lệ?}
    E -->|Không| F[HTTP 422]
    E -->|Có| G{Cell suy giảm?}
    G -->|Không| H[NONE]
    G -->|Có| I{Đủ 3 Cell cùng giờ đều lỗi S1?}
    I -->|Có| J[S1]
    I -->|Không| K{Chỉ một Cell lỗi và có cờ RRC?}
    K -->|Có| L[RRC]
    K -->|Không| M{Drop trên 5 phần trăm và có cờ E-RAB?}
    M -->|Có| N[E-RAB]
    M -->|Không| H
    J --> O[Đi hiện trường]
    L --> O
    N --> P[Fix từ xa]
    H --> Q[Giám sát hoặc xác minh thêm]
```

### 9.4. Phân công phòng xử lý

| Nhóm A1 | Phòng phụ trách |
|---|---|
| A1_rule_vh | Phòng Vận hành |
| A1_rule_kt | Phòng Kỹ thuật |
| NORMAL | Không phân công |
| INSUFFICIENT_DATA | Bổ sung dữ liệu trước khi phân công |

Việc phân công phòng xử lý dựa trên nhóm A1, không suy diễn phòng
phụ trách chỉ từ tên lỗi RRC, S1 hoặc E-RAB.

Phòng phụ trách có trách nhiệm phối hợp với các đơn vị liên quan
nếu sự cố vượt ngoài phạm vi chuyên môn.

---

## 10. Đặc tả điểm ưu tiên thuê bao P1/P2/P3

### 10.1. Mục tiêu

Xếp hạng các Cell đang suy giảm dựa trên mức độ ảnh hưởng đến
thuê bao, thuê bao quan trọng và phạm vi sự cố.

Điểm ưu tiên giúp NOC xác định thứ tự xử lý khi nhiều cảnh báo
xuất hiện đồng thời.

Công thức dưới đây là đề xuất cho Prototype, cần Tech Lead và nhóm
nghiệp vụ thống nhất trước khi triển khai chính thức.

### 10.2. Các biến đầu vào

| Ký hiệu | Tên trường đề xuất | Ý nghĩa |
|---|---|---|
| N | affected_subscribers | Số thuê bao bị ảnh hưởng |
| V | vip_subscribers | Số thuê bao quan trọng bị ảnh hưởng |
| R | risk_percent | Mức rủi ro do AI cung cấp, từ 0 đến 100 |
| C | affected_cells | Số Cell suy giảm cùng trạm |

Điều kiện hợp lệ:

- N và V là số nguyên không âm.
- V không được lớn hơn N.
- R nằm trong khoảng từ 0 đến 100.
- C nằm trong khoảng từ 1 đến 3 đối với mô hình Prototype.
- Không tính điểm cho Cell không có cảnh báo suy giảm.
- Không tự động thay giá trị thuê bao bị thiếu bằng 0.

Số thuê bao ảnh hưởng và số thuê bao quan trọng chưa có trong
schema `network_cells` của phiên bản hiện tại.

Trong Prototype, các giá trị này có thể sử dụng dữ liệu giả lập
hoặc dữ liệu đầu vào được xác định rõ nguồn gốc.

### 10.3. Chuẩn hóa các thành phần

Chuẩn hóa số thuê bao bị ảnh hưởng:

S_subscriber = min(N / 500, 1) * 100

Chuẩn hóa số thuê bao quan trọng:

S_vip = min(V / 10, 1) * 100

Chuẩn hóa mức rủi ro AI:

S_risk = R

Chuẩn hóa phạm vi ảnh hưởng:

S_scope = C / 3 * 100

Các mốc 500 thuê bao và 10 thuê bao quan trọng là tham số thử
nghiệm của Prototype, không phải định mức chính thức của VNPT.

### 10.4. Công thức tính điểm tổng hợp

Priority Score =
    0.40 * S_subscriber
  + 0.30 * S_vip
  + 0.20 * S_risk
  + 0.10 * S_scope

| Thành phần | Trọng số |
|---|---:|
| Số thuê bao ảnh hưởng | 40% |
| Thuê bao quan trọng | 30% |
| Mức rủi ro AI | 20% |
| Phạm vi Cell ảnh hưởng | 10% |
| Tổng cộng | 100% |

Điểm tổng hợp nằm trong khoảng từ 0 đến 100.

Các trọng số và mốc chuẩn hóa cần được cấu hình tập trung để
Tech Lead có thể điều chỉnh mà không thay đổi toàn bộ thuật toán.

### 10.5. Phân loại mức ưu tiên

| Mức ưu tiên | Điểm tổng hợp | Ý nghĩa |
|---|---|---|
| P1 | Score >= 75 | Ưu tiên cao nhất |
| P2 | 45 <= Score < 75 | Ưu tiên trung bình |
| P3 | Score < 45 | Ưu tiên thông thường |

Phân loại dựa trên điểm chưa làm tròn. Điểm hiển thị được làm tròn
đến hai chữ số thập phân.

Khi các cảnh báo có cùng mức ưu tiên, xử lý theo điểm giảm dần.
Nếu điểm bằng nhau, ưu tiên cảnh báo phát sinh sớm hơn.

### 10.6. Ví dụ tính điểm thủ công

#### Ví dụ 1: Cảnh báo mức P1

Đầu vào:

- N = 500 thuê bao.
- V = 8 thuê bao quan trọng.
- R = 90%.
- C = 3 Cell.

Chuẩn hóa:

- S_subscriber = 500 / 500 * 100 = 100.
- S_vip = 8 / 10 * 100 = 80.
- S_risk = 90.
- S_scope = 3 / 3 * 100 = 100.

Tính điểm:

Score = 0.40 * 100 + 0.30 * 80 + 0.20 * 90 + 0.10 * 100

Score = 40 + 24 + 18 + 10 = 92.

Kết luận: P1.

#### Ví dụ 2: Cảnh báo mức P2

Đầu vào:

- N = 300 thuê bao.
- V = 4 thuê bao quan trọng.
- R = 75%.
- C = 2 Cell.

Chuẩn hóa:

- S_subscriber = 60.
- S_vip = 40.
- S_risk = 75.
- S_scope = 66.6667.

Tính điểm:

Score = 0.40 * 60 + 0.30 * 40 + 0.20 * 75
        + 0.10 * 66.6667

Score = 24 + 12 + 15 + 6.6667 = 57.6667.

Điểm hiển thị: 57.67.

Kết luận: P2.

#### Ví dụ 3: Cảnh báo mức P3

Đầu vào:

- N = 80 thuê bao.
- V = 0 thuê bao quan trọng.
- R = 60%.
- C = 1 Cell.

Chuẩn hóa:

- S_subscriber = 16.
- S_vip = 0.
- S_risk = 60.
- S_scope = 33.3333.

Tính điểm:

Score = 0.40 * 16 + 0.30 * 0 + 0.20 * 60
        + 0.10 * 33.3333

Score = 6.4 + 0 + 12 + 3.3333 = 21.7333.

Điểm hiển thị: 21.73.

Kết luận: P3.

### 10.7. Lưu ý khi triển khai

- Không sử dụng lưu lượng Traffic GB để thay thế trực tiếp
  số lượng thuê bao bị ảnh hưởng.
- Không coi giá trị risk_percent của AI là xác suất đã được
  hiệu chỉnh nếu mô hình chưa được đánh giá hiệu chuẩn.
- Thuê bao quan trọng được ưu tiên thông qua thành phần S_vip.
- Khi chưa có dữ liệu thuê bao thực tế, kết quả phải ghi rõ
  nguồn dữ liệu giả lập.
- Nguyễn Ngọc Duy phụ trách triển khai API tính điểm và điều chỉnh
  các trọng số sau khi thống nhất nghiệp vụ.

---

## 11. Đặc tả phác đồ xử lý sự cố (Yêu cầu #2)

### 11.1. Phương án Fix từ xa

Áp dụng khi sự cố có khả năng liên quan đến cấu hình, tài nguyên,
phần mềm hoặc các nguyên nhân có thể xác minh từ xa.

Quy trình:

1. Tiếp nhận cảnh báo và xác định Cell bị ảnh hưởng.
2. Kiểm tra KPI mới nhất, lịch sử KPI và cờ nguyên nhân A4.
3. Kiểm tra trạng thái thiết bị, cấu hình và tài nguyên mạng.
4. Đề xuất phương án khắc phục và trình người có thẩm quyền.
5. Thực hiện can thiệp từ xa theo quy trình được phê duyệt.
6. Ghi nhận thời điểm hoàn thành can thiệp.
7. Chuyển sang giai đoạn hậu kiểm.
8. Nếu không khắc phục được, chuyển sang kiểm tra hiện trường.

### 11.2. Phương án Đi hiện trường

Áp dụng khi nghi ngờ lỗi vật lý, đường truyền, ăng-ten hoặc
không thể xác minh và khắc phục sự cố từ xa.

Quy trình:

1. Xác định trạm eNodeB và các Cell bị ảnh hưởng.
2. Kiểm tra thông tin cảnh báo và kết quả chẩn đoán.
3. Điều phối nhân sự có chuyên môn đến hiện trường.
4. Kiểm tra đường truyền, nguồn điện, ăng-ten và thiết bị.
5. Xác minh nguyên nhân thực tế và thực hiện phương án được duyệt.
6. Ghi nhận kết quả sửa chữa và thời điểm hoàn thành.
7. Chuyển sang giai đoạn hậu kiểm.

### 11.3. Ma trận lựa chọn phương án

| Chẩn đoán | Phương án đề xuất | Nội dung xác minh |
|---|---|---|
| RRC | Đi hiện trường | Hướng phát sóng, vùng phủ và thiết bị ăng-ten |
| S1 | Đi hiện trường | Kết nối truyền dẫn và thiết bị dùng chung |
| E-RAB | Fix từ xa | Cấu hình, tài nguyên và nhật ký kết nối |
| NONE | Chưa can thiệp | Tiếp tục giám sát hoặc bổ sung dữ liệu |

Phương án do API trả về chỉ có tính hỗ trợ quyết định.
Nhân viên NOC có thể thay đổi phương án sau khi xác minh nguyên nhân.

Prototype không trực tiếp gửi lệnh điều khiển hoặc thay đổi
cấu hình thiết bị mạng.

---

## 12. Đặc tả SLA và hậu kiểm 2 giờ (Yêu cầu #11)

### 12.1. Mục tiêu

Quản lý thời hạn tiếp nhận và xử lý cảnh báo theo mức độ ưu tiên,
đồng thời kiểm tra chất lượng mạng sau khi hoàn thành can thiệp.

### 12.2. Thời hạn SLA đề xuất

| Mức ưu tiên | Tiếp nhận tối đa | Khắc phục tối đa |
|---|---:|---:|
| P1 | 15 phút | 2 giờ |
| P2 | 30 phút | 4 giờ |
| P3 | 60 phút | 8 giờ |

Đây là các thời hạn giả định để mô phỏng quy trình Prototype,
chưa phải cam kết SLA chính thức của VNPT.

### 12.3. Các mốc thời gian

| Trường đề xuất | Ý nghĩa |
|---|---|
| detected_at | Thời điểm phát hiện cảnh báo |
| acknowledged_at | Thời điểm tiếp nhận cảnh báo |
| started_at | Thời điểm bắt đầu xử lý |
| resolved_at | Thời điểm hoàn thành can thiệp |
| response_deadline | Hạn tiếp nhận |
| resolution_deadline | Hạn khắc phục |
| verification_due_at | Thời điểm kết thúc cửa sổ hậu kiểm |
| verified_at | Thời điểm xác nhận hậu kiểm |

Công thức:

response_deadline = detected_at + thời hạn tiếp nhận

resolution_deadline = detected_at + thời hạn khắc phục

verification_due_at = resolved_at + 2 giờ

Thời gian hậu kiểm được tính riêng sau khi hoàn thành can thiệp.

### 12.4. Trạng thái xử lý cảnh báo

| Trạng thái | Ý nghĩa |
|---|---|
| OPEN | Cảnh báo mới phát sinh |
| ACKNOWLEDGED | Đã tiếp nhận cảnh báo |
| IN_PROGRESS | Đang xử lý |
| VERIFYING | Đang hậu kiểm |
| RESOLVED | Đã xác nhận phục hồi |
| REOPENED | Cảnh báo được mở lại |

Vi phạm SLA được theo dõi riêng, không thay thế trạng thái xử lý.

### 12.5. Quy trình hậu kiểm 2 giờ

Sau khi hoàn thành can thiệp, hệ thống theo dõi KPI trong hai giờ
tiếp theo đối với các Cell liên quan.

Điều kiện xác nhận phục hồi:

- Có đủ hai mẫu KPI theo giờ sau thời điểm can thiệp.
- Các mẫu thuộc hai khung giờ liên tiếp.
- Các Cell liên quan không còn được đánh dấu suy giảm.
- Nhóm A1 trở về NORMAL.
- Các cờ A4 liên quan đến nguyên nhân đã xử lý không còn xuất hiện.

Nếu đáp ứng đầy đủ điều kiện, chuyển trạng thái sang RESOLVED.

Nếu KPI tiếp tục suy giảm hoặc cờ lỗi liên quan tái xuất hiện,
chuyển trạng thái sang REOPENED để tiếp tục xử lý.

Nếu chưa đủ dữ liệu hậu kiểm, tiếp tục trạng thái VERIFYING,
không tự động đóng cảnh báo.

### 12.6. Ví dụ minh họa

Cảnh báo P1 được phát hiện lúc 08:00.

- Hạn tiếp nhận: 08:15.
- Hạn khắc phục: 10:00.
- Hoàn thành can thiệp: 09:00.
- Thời điểm kết thúc cửa sổ hậu kiểm: 11:00.

Nếu KPI tại 10:00 và 11:00 đều đáp ứng điều kiện phục hồi,
cảnh báo có thể được xác nhận RESOLVED.

Nếu KPI tại 11:00 tiếp tục bất thường, cảnh báo phải được mở lại.

### 12.7. Phạm vi triển khai

Phiên bản hiện tại đặc tả SLA và hậu kiểm dưới dạng quy trình
nghiệp vụ. Chưa triển khai bảng ticket, API cập nhật trạng thái,
bộ đếm SLA hoặc tác vụ hậu kiểm tự động.

---

## 13. Ma trận truy vết yêu cầu (Requirements Traceability Matrix)

| Mã yêu cầu | Nội dung | Thành phần thực hiện | Tiêu chí nghiệm thu | Phạm vi |
|---|---|---|---|---|
| FR-02 (#2) | Phác đồ Fix từ xa / Đi hiện trường | requirements_analysis.md, diagnosisController.js | Trả đúng hướng xử lý và mô tả quy trình | Đặc tả và khuyến nghị API |
| FR-08 (#8) | Cây chẩn đoán lỗi Cell | diagnosisController.js, diagnosisRoutes.js | Phân loại RRC, S1, E-RAB, NONE | Backend API |
| FR-11 (#11) | SLA và hậu kiểm 2 giờ | requirements_analysis.md | Có hạn xử lý, tiêu chí phục hồi và mở lại cảnh báo | Đặc tả nghiệp vụ |
| FR-PRI | Điểm ưu tiên thuê bao P1/P2/P3 | requirements_analysis.md, API Priority | Công thức chuẩn hóa, phân loại và 3 ví dụ tính tay | Đặc tả, Duy triển khai |
| TC-DIAG-01 | Kiểm thử RRC | test_api.js | HTTP 200, diagnosis = RRC | Kiểm thử với dữ liệu giả lập |
| TC-DIAG-02 | Kiểm thử S1 | test_api.js | HTTP 200, diagnosis = S1 | Kiểm thử với dữ liệu giả lập |
| TC-DIAG-03 | Kiểm thử E-RAB | test_api.js | HTTP 200, diagnosis = E-RAB | Kiểm thử với dữ liệu giả lập |
| INT-DIAG-01 | Tích hợp API Diagnosis | frontend-webgis/src/services/api.js | Gọi được API theo cellName | Đỗ Ngọc Lân |
| INT-DIAG-02 | Hiển thị Panel chẩn đoán | Frontend Sidebar | Hiển thị lỗi, phòng xử lý, khuyến nghị, lý do | Minh Trường |

Trạng thái nghiệm thu thực tế chỉ được xác nhận sau khi chạy test
và tích hợp các thành phần liên quan.

---

## 14. Kế hoạch bàn giao

- Võ Anh Thao: Triển khai Diagnosis API, kiểm thử ba nhánh lỗi
  và hoàn thiện đặc tả nghiệp vụ.
- Nguyễn Ngọc Duy: Thống nhất trọng số và triển khai Priority API.
- Đỗ Ngọc Lân: Tích hợp Diagnosis API vào
  `frontend-webgis/src/services/api.js`.
- Minh Trường: Sử dụng dữ liệu Diagnosis API để xây dựng
  Panel chẩn đoán trên giao diện WebGIS trong Đợt 3.

Các thành viên sử dụng hợp đồng API v2 tại
`docs/design/04_api_contract_and_workflow.md` để thống nhất
tên trường, kiểu dữ liệu và mã phản hồi.
