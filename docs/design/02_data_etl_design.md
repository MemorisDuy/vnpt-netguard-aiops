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

1. Bàn giao chuỗi KPI theo giờ bốn tỉnh cho Lương Tâm Như để huấn luyện lại và
   đóng gói XGBoost A1 cùng LSTM A4.
2. Bàn giao danh sách mã trạm/cell và tọa độ cho Nguyễn Ngọc Duy để chuẩn bị
   đồng bộ vào `database/init.sql`.
3. Chuyển kèm phiên bản generator, seed, khoảng thời gian, schema đầu vào và
   kết quả kiểm thử để người nhận có thể tái tạo và đối chiếu dữ liệu.
