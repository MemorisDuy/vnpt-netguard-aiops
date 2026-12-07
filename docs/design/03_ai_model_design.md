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

## 5. Thiết kế khả năng giải thích mô hình (Explainable AI – XAI)

### 5.1. Mục tiêu

Bổ sung khả năng giải thích kết quả dự báo để người vận hành không chỉ biết một Cell có nguy cơ suy giảm chất lượng mạng mà còn hiểu được những đặc trưng nào đóng góp nhiều nhất vào kết quả đó.

Sử dụng phương pháp **SHAP (SHapley Additive exPlanations)** để phân tích mức độ ảnh hưởng của từng feature đến đầu ra mô hình.

### 5.2. Phương pháp áp dụng

- **XGBoost A1:** Sử dụng `TreeExplainer` để tính SHAP values cho từng feature. Phương pháp này phù hợp với mô hình cây và hỗ trợ phân tích mức độ đóng góp của các KPI, counter.
- **LSTM A4:** Nghiên cứu sử dụng `GradientExplainer` hoặc phương pháp SHAP model-agnostic phù hợp với đầu vào chuỗi thời gian. Cần đánh giá tính ổn định và chi phí tính toán trước khi lựa chọn phương pháp chính thức.

### 5.3. Thông tin giải thích dự kiến

Hệ thống dự kiến cung cấp hai mức giải thích:

**Global Explanation – Giải thích tổng thể**
- Xác định các feature có ảnh hưởng lớn nhất đến dự báo trên toàn bộ tập dữ liệu.
- Xếp hạng mức độ quan trọng của KPI và counter.
- Hỗ trợ nhóm AI đánh giá đặc trưng nào đóng góp nhiều vào quá trình nhận diện bất thường.

**Local Explanation – Giải thích từng Cell**
- Xác định các feature đóng góp tích cực hoặc tiêu cực vào kết quả dự báo của một Cell cụ thể.
- Hiển thị các KPI/counter có ảnh hưởng lớn nhất đến xác suất rủi ro.
- Hỗ trợ nhân viên vận hành hiểu nguyên nhân mô hình đưa ra cảnh báo.

### 5.4. Đầu ra dự kiến

Thông tin giải thích có thể được biểu diễn dưới dạng:

- Danh sách Top 5 feature có mức đóng góp lớn nhất.
- Giá trị SHAP tương ứng với từng feature.
- Chiều tác động của feature đến đầu ra mô hình.
- Biểu đồ Feature Importance hoặc SHAP Summary Plot.

Lưu ý: SHAP giải thích mức độ đóng góp của feature vào dự đoán của mô hình, không tự chứng minh quan hệ nhân quả giữa KPI và sự cố mạng.

---

## 6. Thiết kế mô phỏng kịch bản (What-If Analysis)

### 6.1. Mục tiêu

Xây dựng khả năng mô phỏng các kịch bản thay đổi KPI/counter nhằm đánh giá mức độ ảnh hưởng đến kết quả dự báo rủi ro của mô hình AI.

What-If hỗ trợ người vận hành trả lời câu hỏi: Nếu một hoặc nhiều chỉ số mạng thay đổi theo một kịch bản giả định, mức rủi ro mà mô hình dự báo sẽ thay đổi như thế nào?

### 6.2. Các kịch bản mô phỏng

Thiết kế ba mức kịch bản theo hệ số thay đổi:

| Kịch bản | Hệ số | Ý nghĩa |
|---|---:|---|
| Scenario 1 | 1.5x | Thay đổi feature được chọn lên 1,5 lần |
| Scenario 2 | 3x | Thay đổi feature được chọn lên 3 lần |
| Scenario 3 | 5x | Thay đổi feature được chọn lên 5 lần |

Các hệ số được áp dụng cho những KPI/counter được lựa chọn để mô phỏng. Không nhân đồng loạt tất cả feature vì mỗi chỉ số có ý nghĩa và chiều tác động khác nhau.

### 6.3. Quy trình xử lý

1. Tiếp nhận dữ liệu KPI/counter hiện tại của Cell.
2. Người dùng lựa chọn feature muốn mô phỏng.
3. Tạo các bộ dữ liệu giả định theo hệ số 1.5x, 3x và 5x.
4. Kiểm tra giới hạn hợp lệ của từng feature, ví dụ CSSR nằm trong khoảng 0–100%.
5. Đưa dữ liệu giả định qua cùng pipeline tiền xử lý và mô hình dự báo hiện tại.
6. So sánh xác suất rủi ro và kết quả phân loại giữa dữ liệu gốc với từng kịch bản.
7. Trả kết quả để người vận hành đánh giá tác động giả định.

### 6.4. Kết quả hiển thị dự kiến

| Thông tin | Mô tả |
|---|---|
| Baseline | Xác suất rủi ro trên dữ liệu hiện tại |
| Scenario 1.5x | Kết quả dự báo khi feature được chọn thay đổi 1,5 lần |
| Scenario 3x | Kết quả dự báo khi feature được chọn thay đổi 3 lần |
| Scenario 5x | Kết quả dự báo khi feature được chọn thay đổi 5 lần |
| Risk Change | Mức chênh lệch xác suất rủi ro so với Baseline |

What-If chỉ thực hiện suy luận trên dữ liệu giả định, không thay đổi dữ liệu gốc, không cập nhật trọng số mô hình và không huấn luyện lại mô hình.

Các kịch bản cần được diễn giải như giả định mô phỏng, không phải dự báo chắc chắn về phản ứng thực tế của mạng.

---

## 7. Thiết kế dự báo thời gian chạm ngưỡng (Time-to-Breach)

### 7.1. Mục tiêu

Bổ sung khả năng ước lượng thời gian còn lại trước khi KPI của một Cell chạm ngưỡng cảnh báo, giúp đội ngũ vận hành có thêm thời gian chủ động kiểm tra và xử lý.

Khác với mô hình A1/A4 tập trung phân loại trạng thái rủi ro, Time-to-Breach tập trung trả lời câu hỏi: KPI có thể chạm ngưỡng sau bao nhiêu giờ nếu xu hướng hiện tại tiếp tục?

### 7.2. Phương pháp ước lượng

- Sử dụng dữ liệu lịch sử KPI trong 12 giờ gần nhất.
- Áp dụng phương pháp hồi quy tuyến tính bằng numpy.polyfit() để xác định xu hướng thay đổi theo thời gian.
- Tính độ dốc (slope) của từng KPI.
- Ước lượng thời gian từ giá trị hiện tại đến ngưỡng cảnh báo tương ứng.
- Đánh giá độ phù hợp của đường xu hướng bằng hệ số xác định R².

Hai KPI được theo dõi:

- `cssr`: dự báo khi KPI có xu hướng giảm về ngưỡng cảnh báo.
- `service_drop_all`: dự báo khi KPI có xu hướng tăng đến ngưỡng cảnh báo.

Ngưỡng được xác định theo mức traffic và bộ quy tắc A1 đang sử dụng trong API.

### 7.3. API đã triển khai

**Endpoint:** `POST /predict/time-to-breach`

Đầu vào:
- `traffic_gb`: lưu lượng traffic của Cell.
- `history_12h`: danh sách dữ liệu lịch sử gồm `sta_datetime`, `cssr`, `service_drop_all`.

Đầu ra:

| Trường | Ý nghĩa |
|---|---|
| `status` | Trạng thái xử lý API |
| `hours_to_breach` | Số giờ ước lượng đến khi KPI chạm ngưỡng |
| `kpi` | KPI được dự báo chạm ngưỡng |
| `breach_at` | Thời điểm dự kiến chạm ngưỡng |
| `confidence` | R², thể hiện mức độ phù hợp của đường xu hướng |

Nếu dữ liệu không đủ, KPI ổn định hoặc không có xu hướng tiến đến ngưỡng cảnh báo, API trả về `null` cho các trường dự báo và `confidence = 0.0`.

Nếu KPI đã vượt ngưỡng, `hours_to_breach` được trả về bằng 0.

### 7.4. Lưu ý và giới hạn

- Kết quả là ước lượng dựa trên xu hướng tuyến tính trong dữ liệu lịch sử, không phải thời điểm sự cố chắc chắn xảy ra.
- R² phản ánh độ phù hợp của đường hồi quy, không phải xác suất KPI sẽ chạm ngưỡng.
- Dự báo có thể không chính xác nếu KPI thay đổi đột ngột hoặc chịu ảnh hưởng bởi các yếu tố bên ngoài.
- Ngưỡng cảnh báo cần thống nhất với bộ quy tắc A1 được sử dụng trong hệ thống.
- Dữ liệu đầu vào cần có tối thiểu ba mốc thời gian hợp lệ và đủ điều kiện để tính xu hướng.