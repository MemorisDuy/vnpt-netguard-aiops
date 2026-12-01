# Thiết kế Mô hình AI Dự báo Suy giảm Mạng VNPT NET (XGBoost & LSTM)

## 1. Mục tiêu và Bài toán

Phân hệ **`ai-service`** (FastAPI, Python 3.11) đảm nhiệm dự báo sớm nguy cơ suy giảm chất lượng mạng 4G LTE theo hai tầng nghiệp vụ VNPT NET trên tập dữ liệu mô phỏng 4 tỉnh miền Nam (`CTO`, `BTE`, `AGG`, `HCM`, 24 Cell, 60.456 bản ghi theo giờ):

1. **Bài toán Tầng 1 (`A1`)**: Phát hiện bất thường tức thời theo giờ dựa trên 5 nhóm quy chuẩn `cssr`, `service_drop_all`, `Traffic down/up`, `user_dl_avg_thput` (phân luồng về `Phòng Vận hành` hoặc `Phòng Kỹ thuật`).
2. **Bài toán Tầng 2 (`A4`)**: Dự báo bất thường chuỗi thời gian dựa trên 7 cờ nguyên nhân gốc (`RRC`, `S1`, `E-RAB`, `Handover`) với cửa sổ trượt 12 giờ liên tiếp (`WINDOW = 12`).

---

## 2. Kiến trúc Mô hình Kép và Tiền xử lý

### 2.1. Tập đặc trưng đầu vào (26 features)
- **6 chỉ số KPI cốt lõi**: `cssr`, `service_drop_all`, `traffic_gb`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`.
- **20 bộ đếm Ericsson gốc**: `pmRrcConnEstabSucc`, `pmRrcConnEstabAtt`, `pmS1SigConnEstabSucc`, `pmErabEstabSuccInit`, `pmHoPrepSuccLteIntraF`, `pmPdcpVolDlDrb`, v.v.
- Không đưa nhãn/cờ A1-A4 vào đầu vào để tránh rò rỉ dữ liệu (data leakage).

### 2.2. Hai mô hình song song
- **XGBoost (`xgboost_vnpt_a1.joblib`)**: Dùng cho phân loại nhanh trạng thái hiện tại, xử lý giá trị khuyết thiếu bằng `SimpleImputer` (median) và cân bằng lớp qua `scale_pos_weight`.
- **LSTM (`lstm_vnpt_a4.pt`)**: Mạng nơ-ron hồi quy 1 lớp ẩn (`hidden_size = 48`, `Dropout = 0.25`, `Linear(48, 1)`) nhận chuỗi `(batch, 12, 26)` đã chuẩn hóa qua `SimpleImputer` + `StandardScaler`, tối ưu ngưỡng phân loại trên tập Validation.

---

## 3. Kết quả Huấn luyện trên Dữ liệu 4 Tỉnh (60.456 bản ghi)

- **Bài toán A1 (Tập Test: 4.008 mẫu, 216 mẫu lỗi)**:
  - XGBoost: `Precision = 1.0000`, `Recall = 1.0000`, `F1 = 1.0000` (`TP = 216`, `FN = 0`).
  - LSTM: `Precision = 1.0000`, `Recall = 1.0000`, `F1 = 1.0000` (`TP = 216`, `FN = 0`).
- **Bài toán A4 (Tập Test: 4.008 chuỗi, 45 chuỗi lỗi)**:
  - XGBoost (Baseline): `Precision = 0.2047`, `Recall = 0.9778`, `F1 = 0.3385` (`TP = 44`, `FN = 1`).
  - LSTM (Deep Learning): `Precision = 0.7857`, `Recall = 0.9778`, `F1 = 0.8713` (`TP = 44`, `FN = 1`).

Kết quả cho thấy mô hình **LSTM** vượt trội rõ rệt so với XGBoost ở bài toán chuỗi thời gian A4 (giảm mạnh cảnh báo giả trong khi vẫn giữ Recall đạt 97,78%).

---

## 4. Hợp đồng API Phục vụ Dự báo (`POST /predict/vnpt-cell`)

- **Đầu vào JSON**: `cell_name`, `traffic_gb`, `cssr`, `service_drop_all`, `traffic_percent_hour`, `user_dl_avg_thput`, `user_dl_avg_thput_percent_hour`, và mảng `history_12h` (tùy chọn).
- **Xử lý**:
  1. Nếu `history_12h` truyền lên chưa đủ 12 bước thời gian, dịch vụ tự động đệm thêm bản ghi hiện tại về đầu chuỗi để đủ kích thước `(1, 12, 26)`.
  2. Chạy song song `XGBoost A1` và `LSTM A4` để tính xác suất `a1_xgb_probability`, `a4_lstm_probability`.
  3. Đối chiếu 5 luật A1 trả về `a1_rule_group` (`A1_rule_vh`, `A1_rule_kt`, `NORMAL`) và `triggered_anomalies` để tích hợp đồng bộ với AI Gateway của `backend-service`.
