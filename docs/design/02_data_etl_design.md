# Thiết kế luồng ETL dữ liệu VNPT

## Mục tiêu và phạm vi

Luồng này tạo dữ liệu KPI Ericsson giả lập, có thể tái lập, cho 24 cell thuộc
8 trạm tại Cần Thơ (CTO), Bến Tre (BTE), An Giang (AGG) và TP. Hồ Chí Minh
(HCM). Đây là dữ liệu tổng hợp để phát triển và đánh giá pipeline; không đại
diện cho số đo vận hành thực tế. Tài liệu và dữ liệu xuất ra không bao gồm hay
đẩy lên kho mã bất kỳ workbook Excel gốc nào của VNPT.

## Nguồn và bước trích xuất

`ai-service/generate_vnpt_simulated.py` sinh 15 tuần dữ liệu theo giờ bắt đầu
ngày 06/01/2025. Mỗi hàng là một cell-hour và giữ đúng thứ tự 62 cột Ericsson
được khai báo trong `ai-service/vnpt_kpi_rules.py`. Tên trạm, mã tỉnh và mã
cell được cố định, còn bộ sinh số giả lập có seed cố định để cùng đầu vào tạo
cùng dữ liệu. Có thể sinh dữ liệu KPI và tọa độ bằng lệnh:

```bash
python ai-service/generate_vnpt_simulated.py ai-service/data/vnpt_cell_simulated.csv
```

Tập KPI gồm 24 cell x 2.519 giờ = 60.456 hàng dữ liệu, không kể hàng tiêu đề.
Tọa độ được khai báo trong generator và có thể xuất riêng bằng tùy chọn
`--coordinates <đường_dẫn_được_chỉ_định_cho_bước_bàn_giao>`. Hai trạm Cần Thơ
được đặt gần nhau (xấp xỉ 0,96 km theo khoảng cách địa lý), tạo cặp sự cố gần
nhau cho phân tích vùng suy giảm.

## Biến đổi và tạo nhãn

`ai-service/vnpt_kpi_etl.py` đọc CSV giả lập hoặc sheet Ericsson trong workbook
đầu vào được cung cấp riêng. Nó gọi `evaluate` để kiểm tra schema, định dạng
timestamp, tính các KPI A1, ngưỡng A1 và cờ chuỗi A4. A4 chỉ được xét trong
khung 06:00–22:00; các đợt giả lập kéo dài tám giờ liên tục. Mỗi tuần Train,
Validation và Test có một đợt trải nhiều tỉnh và một đợt follow-up nhỏ để cân
bằng số mẫu. Cửa sổ tuần cuối và dữ liệu lịch sử cần thiết được giữ để tính baseline
trước khi chia kết quả theo thời gian.

`snapshot` ghép tọa độ theo `cell_name`, kiểm tra mỗi cell có đúng một tọa độ
hợp lệ, rồi dựng các cột phục vụ bảng `network_cells`. Chế độ `--load` dùng
`psql` để upsert snapshot theo `cell_name`; chỉ cập nhật bản ghi khi timestamp
đầu vào không cũ hơn timestamp đã lưu. Xuất history và snapshot có thể chạy mà
không kết nối cơ sở dữ liệu.

## Kiểm soát chất lượng và tái lập

Kiểm thử `ai-service/tests/test_vnpt_kpi.py` kiểm tra công thức/ngưỡng A1,
baseline tuần, tính liên tục của chuỗi, nhãn và cờ A4, cùng schema snapshot và
độ phủ tọa độ. Khi tái tạo dữ liệu, chạy kiểm thử từ thư mục gốc:

```bash
python ai-service/generate_vnpt_simulated.py ai-service/data/vnpt_cell_simulated.csv
python -m pytest ai-service/tests/test_vnpt_kpi.py -q
```

Các tập Train, Validation và Test lần lượt bắt đầu tại `TRAIN_START`,
`VALIDATION_START` và `TEST_START` trong generator. Mỗi tập có các đợt A4
liên tục và đủ số cell-hour bất thường để phục vụ huấn luyện, kiểm tra và đánh
giá lại mô hình. Tọa độ và mã cell trong đầu ra có thể bàn giao riêng cho bước
đồng bộ danh mục trạm/cell vào cơ sở dữ liệu.

## Bàn giao sau ETL

1. Đợt 2: bàn giao `ai-service/data/vnpt_cell_history_cqi_v2.csv` cho Lương
   Tâm Như để thử bổ sung `cqi_avg` và `cqi_bad_ratio` vào đặc trưng mô hình AI.
2. Đợt 1: tạo snapshot 33 cell cho Nguyễn Ngọc Duy bằng cách truyền thêm
   `--init-sql database/init.sql` cùng tùy chọn `--coordinates` và `--snapshot`,
   rồi bàn giao `ai-service/data/vnpt_cell_snapshot_cqi_v2.csv` để cập nhật
   `database/init.sql`. Snapshot ghép 24 cell mô phỏng với 9 cell mẫu đã có
   trong init.sql. 9 cell mẫu không có CQI hoặc azimuth trong nguồn Git nên các
   trường này để trống; cần bổ sung từ nguồn vô tuyến trước khi nạp các giá trị
   đó vào database. `coverage_issue` cho các cell mẫu chỉ đánh dấu nghẽn khi
   KPI traffic và thông lượng hiện có thỏa ngưỡng.
3. Chuyển kèm phiên bản generator, seed, khoảng thời gian, schema đầu vào và
   kết quả kiểm thử để người nhận có thể tái tạo và đối chiếu dữ liệu.

## Kịch bản dữ liệu Tuần 7: Time-to-Breach và Domino

Generator giữ 12 cell-hour liên tiếp cuối cùng cho ba quỹ đạo KPI có thể phân
biệt rõ khi tính Time-to-Breach:

| Cell mô phỏng | Quỹ đạo trong 12 giờ cuối | Kết quả mong đợi |
| --- | --- | --- |
| `SIM-01-11-SMA` | CSSR giảm đều từ khoảng 99,4% xuống 95,2% | Còn dưới 2 giờ tới ngưỡng CSSR 95%, mức CRITICAL. |
| `SIM-04-11-BTE` | Service Drop tăng đều từ 3,6% lên khoảng 4,59% | Còn 2–6 giờ tới ngưỡng 5%, mức WARNING. |
| `SIM-05-11-AGG` | CSSR tăng và Service Drop giảm | Ổn định hoặc phục hồi, không có thời điểm breach dự kiến trong 12 giờ. |

Các timestamp cách nhau đúng một giờ. Generator cũng đặt hai cặp trạm láng
giềng: SIM-01/SIM-02 và SIM-03/SIM-04. Mỗi cặp cách nhau từ 1 đến 2,5 km,
có các sector được cấu hình hướng quạt đối diện nhau; SIM-02 có cell
`SIM-02-12-CTO` đang ở trạng thái `CONGESTION`. Kịch bản cung cấp dữ liệu
không gian và trạng thái sự cố để Lân và Quý kiểm thử luồng Domino (#1).

Sau khi tái tạo CSV, bàn giao generator, dữ liệu 12 giờ cuối, tệp tọa độ và
kết quả kiểm thử theo hai đợt:

1. Đợt 1, Lương Tâm Như kiểm thử Time-to-Breach và dự báo CSSR/Service Drop
   tại T+1h, T+3h trên ba quỹ đạo.
2. Đợt 2, Đỗ Ngọc Lân kiểm thử API Domino bằng hai cặp trạm; Võ Ngọc Quý
   kiểm thử hiển thị sector và vùng ảnh hưởng trên Web GIS.

Tệp bàn giao rút gọn hiện tại là
`ai-service/data/vnpt_cell_timeseries_domino_12h.csv` (24 cell x 12 giờ),
được trích từ cùng generator. Tọa độ và azimuth tương ứng nằm trong
`ai-service/data/vnpt_cell_azimuth_v2.csv`.

## Kịch bản dữ liệu giữa kỳ: SON, P1, What-If và XAI

Trong giai đoạn chấm điểm, mỗi tỉnh có một cell nghẽn và một cell láng giềng
rảnh tải trong bán kính 3 km. Cell nghẽn có tải từ 85% trở lên hoặc được ETL
gắn `coverage_issue=CONGESTION`; cell rảnh tải có `traffic_percent_hour < 45`
và `cssr >= 97`. Tọa độ của hai cell trong mỗi cặp lấy từ cùng hai trạm gần
nhau đã khai báo trong generator. Cặp kiểm thử là:

| Tỉnh | Cell nghẽn | Cell rảnh tải |
| --- | --- | --- |
| CTO | `SIM-02-12-CTO` | `SIM-01-13-SMA` |
| BTE | `SIM-04-12-BTE` | `SIM-03-13-SMB` |
| AGG | `SIM-06-12-AGG` | `SIM-05-13-AGG` |
| HCM | `SIM-08-12-HCM` | `SIM-07-13-HCM` |

Ba cell `SIM-02-11-CTO`, `SIM-04-12-BTE` và `SIM-06-12-AGG` có quỹ đạo
CSSR giảm trong 12 giờ cuối, dự kiến chạm ngưỡng trong tối đa 2 giờ. Dữ liệu
này dùng để kiểm tra mức P1/CRITICAL và chuông NOC. Cell BTE vẫn giữ riêng
quỹ đạo `SIM-04-11-BTE` mức WARNING; `SIM-05-11-AGG` giữ quỹ đạo phục hồi.

Ba đợt tăng traffic giả lập kéo dài sáu giờ trong tập Test, bắt đầu lúc
08:00 ngày thứ ba của tuần Test. Các cell mẫu lần lượt mang hệ số 1,5x, 3x và
5x trên volume và số lần thiết lập RRC. Đây là kịch bản lễ/sự kiện để thử
What-If, không khẳng định là số đo của một kỳ nghỉ thực tế.

| Hệ số | Cell mô phỏng |
| ---: | --- |
| 1,5x | `SIM-08-11-HCM` |
| 3x | `SIM-03-12-SMB` |
| 5x | `SIM-05-12-AGG` |

CSV đầu vào giữ nguyên đủ 62 cột Ericsson. Các đặc trưng cho XAI trong mô hình
gồm sáu KPI dẫn xuất (`cssr`, `service_drop_all`, `traffic_gb`,
`traffic_percent_hour`, `user_dl_avg_thput`,
`user_dl_avg_thput_percent_hour`) và 20 counter gốc được khai báo trong
`ai-service/train_vnpt_models.py`. Bộ sinh ghi giá trị cho toàn bộ counter;
kiểm thử xác nhận 26 đặc trưng này đầy đủ trong tập Test. Không đưa nhãn A1/A4
hoặc trọng số xếp hạng A4 vào đầu vào mô hình.

Các tệp bàn giao được tạo từ cùng generator và ETL:

- `ai-service/data/vnpt_cell_simulated.csv`: dữ liệu Ericsson đầy đủ 15 tuần.
- `ai-service/data/vnpt_cell_azimuth_v2.csv`: tọa độ và hướng sector.
- `ai-service/data/vnpt_cell_history_cqi_v2.csv`: KPI, CQI và nhãn theo giờ.
- `ai-service/data/vnpt_cell_snapshot_cqi_v2.csv`: snapshot 33 cell cho Backend/PostGIS.
- `ai-service/data/vnpt_cell_timeseries_domino_12h.csv`: 12 giờ cuối của 24 cell.
- `ai-service/data/vnpt_cell_midterm_xai_features.csv`: 12.072 dòng thuộc các
  tập Train, Validation và Test, gồm 26 đặc trưng mô hình cùng `cell_name` và
  `sta_datetime`. Bảng này ghép KPI từ history với counter gốc theo cell và giờ;
  không chứa cột nhãn.

Tệp 12 giờ là 12 timestamp mới nhất của từng cell trong CSV Ericsson. Tệp XAI
được tạo bằng cách ghép history KPI và counter Ericsson theo `cell_name` cùng
`sta_datetime`, sau đó giữ các dòng từ `TRAIN_START` trở đi để cả 26 đặc trưng
đều có giá trị.

Tạo lại dữ liệu nguồn và snapshot để bàn giao:

```bash
python ai-service/generate_vnpt_simulated.py ai-service/data/vnpt_cell_simulated.csv --coordinates ai-service/data/vnpt_cell_azimuth_v2.csv
python ai-service/vnpt_kpi_etl.py ai-service/data/vnpt_cell_simulated.csv --history ai-service/data/vnpt_cell_history_cqi_v2.csv --coordinates ai-service/data/vnpt_cell_azimuth_v2.csv --snapshot ai-service/data/vnpt_cell_snapshot_cqi_v2.csv --init-sql database/init.sql
python -m pytest ai-service/tests/test_vnpt_kpi.py -q
```

Sau khi kiểm thử dữ liệu hoàn tất, bàn giao CSV đầy đủ và tệp tọa độ theo hai
đợt:

1. Đợt 1, Lương Tâm Như dùng dữ liệu để kiểm thử ba API AI `POST /predict`,
   `POST /predict/vnpt-cell` và `POST /predict/time-to-breach`, gồm các ca
   P1/CRITICAL, xu hướng KPI, giải thích XAI và What-If 1,5x/3x/5x.
2. Đợt 2, Đỗ Ngọc Lân và Võ Anh Thao kiểm thử Backend khi AI dự phòng rule-base,
   dữ liệu cell láng giềng SON, và các truy vấn PostGIS quanh cặp cell nghẽn/rảnh.

Chỉ sử dụng dữ liệu mô phỏng do generator tạo. Không sao chép hoặc đẩy workbook
Excel gốc VNPT vào kho mã.

## Từ điển dữ liệu v2

Các cột mới dưới đây được tính trên từng cell-hour. `cqi_avg` và
`cqi_bad_ratio` dùng 16 bộ đếm `pmRadioUeRepCqiDistr_0..15`; nếu tổng mẫu bằng
0, cả hai giá trị trả về 0. Dữ liệu mô phỏng và kết quả ETL không chứa workbook
Excel gốc của VNPT.

| Tên cột | Công thức / ngưỡng | Ý nghĩa |
| --- | --- | --- |
| `cqi_avg` | `sum(i * pmRadioUeRepCqiDistr_i) / sum(pmRadioUeRepCqiDistr_i)`, i từ 0 đến 15 | CQI trung bình có trọng số; giá trị thấp thể hiện chất lượng kênh vô tuyến thấp. |
| `cqi_bad_ratio` | `100 * sum(pmRadioUeRepCqiDistr_0..6) / sum(pmRadioUeRepCqiDistr_0..15)`; tổng bằng 0 thì 0 | Tỷ lệ phần trăm mẫu thuộc nhóm CQI thấp (0–6). |
| `coverage_issue` | `COVERAGE_HOLE` khi `cqi_bad_ratio >= 30` và `traffic_percent_hour < 80`; `CONGESTION` khi `traffic_percent_hour >= 120` và `user_dl_avg_thput_percent_hour < 100`; còn lại `NONE` | Phân biệt cell có tín hiệu yếu, ít tải với cell đông tải nhưng thông lượng giảm. Các ngưỡng được đặt thành hằng số đầu `vnpt_kpi_etl.py`. |
| `azimuth_deg` | Góc phương vị theo độ, trong khoảng 0–359; do generator cung cấp theo sector | Hướng phát của sector để phục vụ phân tích không gian. |
| `beamwidth_deg` | 65 độ trong dữ liệu mô phỏng | Độ rộng búp sóng ngang của sector mô phỏng. |

Generator tạo các tình huống minh họa ở ít nhất hai cell lõm sóng và hai cell
nghẽn tải trong giai đoạn chấm điểm. Tệp tọa độ mở rộng chứa `cell_name`,
`latitude`, `longitude`, `azimuth_deg` và `beamwidth_deg`; snapshot ETL bổ sung
các trường này cùng chỉ số CQI và nhãn `coverage_issue`.

Lệnh tái tạo các tệp demo và snapshot 33 cell:

```bash
python ai-service/generate_vnpt_simulated.py ai-service/data/vnpt_cell_simulated_cqi_v2.csv --coordinates ai-service/data/vnpt_cell_azimuth_v2.csv
python ai-service/vnpt_kpi_etl.py ai-service/data/vnpt_cell_simulated_cqi_v2.csv --history ai-service/data/vnpt_cell_history_cqi_v2.csv --coordinates ai-service/data/vnpt_cell_azimuth_v2.csv --snapshot ai-service/data/vnpt_cell_snapshot_cqi_v2.csv --init-sql database/init.sql
```
