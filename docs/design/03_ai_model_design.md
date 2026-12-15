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

---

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

## 7. Time-to-Breach – Dự báo thời gian KPI chạm ngưỡng cảnh báo

### 7.1. Mục tiêu

Time-to-Breach là chức năng ước lượng khoảng thời gian còn lại trước khi các chỉ số KPI mạng di động chạm ngưỡng cảnh báo.

Chức năng sử dụng dữ liệu KPI lịch sử trong 12 giờ gần nhất để phân tích xu hướng biến động, từ đó:
- Ước lượng thời gian KPI chạm ngưỡng cảnh báo.
- Dự báo giá trị KPI tại hai thời điểm T+1h và T+3h.
- Phân loại mức độ rủi ro thành `CRITICAL`, `WARNING` hoặc `SAFE`.

Các KPI được theo dõi:
- CSSR (Call Setup Success Rate).
- Service Drop (Tỷ lệ rớt cuộc gọi).

### 7.2. Phương pháp ước lượng

Hệ thống sử dụng hồi quy tuyến tính (`Linear Regression`) trên dữ liệu KPI lịch sử để xác định xu hướng biến động.

Quy trình xử lý:
- Lấy dữ liệu KPI trong 12 giờ gần nhất.
- Tính độ dốc (slope) của từng KPI từ dữ liệu lịch sử.
- Ước lượng thời gian từ giá trị hiện tại đến ngưỡng cảnh báo tương ứng.
- Dự báo giá trị KPI tại hai thời điểm T+1h và T+3h dựa trên xu hướng tuyến tính.
- Đánh giá độ phù hợp của đường hồi quy thông qua hệ số R².

Công thức dự báo:

\[
\hat{y}_{t+h}=y_t+\beta h
\]

Trong đó:
- \(y_t\): Giá trị KPI gần nhất.
- \(\beta\): Độ dốc của đường hồi quy tuyến tính.
- \(h\): Khoảng thời gian dự báo (1 giờ hoặc 3 giờ).
- \(\hat{y}_{t+h}\): Giá trị KPI dự báo tại thời điểm tương lai.

Điều kiện xác định xu hướng:
- CSSR chỉ được dự báo thời gian chạm ngưỡng khi đang có xu hướng giảm.
- Service Drop chỉ được dự báo thời gian chạm ngưỡng khi đang có xu hướng tăng.
- Ngưỡng cảnh báo được xác định dựa trên lưu lượng traffic và các quy tắc A1 đang sử dụng trong hệ thống.

### 7.3. API đã triển khai

Endpoint: `POST /predict/time-to-breach`

API nhận dữ liệu lịch sử KPI và lưu lượng traffic, sau đó trả về kết quả ước lượng thời gian chạm ngưỡng cùng các giá trị KPI dự báo.

Các trường dữ liệu trả về:

| Trường | Mô tả |
|---|---|
| `status` | Trạng thái xử lý API |
| `hours_to_breach` | Số giờ ước lượng còn lại trước khi KPI chạm ngưỡng |
| `kpi` | KPI được dự báo sẽ chạm ngưỡng |
| `breach_at` | Thời điểm ước lượng KPI chạm ngưỡng |
| `confidence` | Hệ số đánh giá độ phù hợp của xu hướng hồi quy (R²) |
| `t_plus_1h` | Giá trị CSSR và Service Drop dự báo sau 1 giờ |
| `t_plus_3h` | Giá trị CSSR và Service Drop dự báo sau 3 giờ |
| `severity` | Mức độ rủi ro: `CRITICAL`, `WARNING` hoặc `SAFE` |

Cấu trúc hai trường dự báo:
- `t_plus_1h`: Bao gồm `cssr` và `service_drop_all` tại thời điểm sau 1 giờ.
- `t_plus_3h`: Bao gồm `cssr` và `service_drop_all` tại thời điểm sau 3 giờ.

Quy tắc phân loại mức độ rủi ro (`severity`):

| Mức độ | Điều kiện |
|---|---|
| `CRITICAL` | Thời gian chạm ngưỡng ≤ 2 giờ |
| `WARNING` | Thời gian chạm ngưỡng > 2 giờ và ≤ 6 giờ |
| `SAFE` | Không dự báo chạm ngưỡng trong vòng 6 giờ |

API duy trì các trường kết quả cũ và bổ sung các trường mới để đảm bảo Backend Gateway có thể tích hợp theo response schema v2.

Lưu ý:
- Nếu không đủ dữ liệu để hồi quy hoặc KPI ổn định/không có xu hướng tiến đến ngưỡng, các trường `hours_to_breach`, `kpi`, `breach_at` có thể là `null`; `confidence` bằng 0.0 khi không tính được R².
- Trong trường hợp lịch sử ngắn hoặc KPI ổn định, `t_plus_1h` và `t_plus_3h` vẫn trả về giá trị KPI gần nhất khi có dữ liệu hợp lệ.
- Nếu KPI đã chạm hoặc vượt ngưỡng, `hours_to_breach` bằng 0.

### 7.4. Lưu ý và giới hạn

- Kết quả là ước lượng dựa trên xu hướng tuyến tính, không phải thời điểm sự cố chắc chắn xảy ra.
- R² phản ánh mức độ phù hợp của đường hồi quy với dữ liệu lịch sử, không phải xác suất xảy ra sự cố.
- Kết quả có thể sai lệch khi KPI biến động đột ngột hoặc chịu ảnh hưởng từ các yếu tố bên ngoài.
- Ngưỡng cảnh báo được đồng bộ với các quy tắc A1 đang sử dụng trong hệ thống.
- Khi lịch sử có ít hơn ba mốc thời gian hợp lệ, hệ thống sử dụng giá trị KPI gần nhất để tạo dự báo T+1h và T+3h, nhưng không kết luận thời gian chạm ngưỡng từ xu hướng hồi quy.
- Khi KPI không có biến động, hệ số góc bằng 0 và giá trị dự báo được giữ nguyên.
- Nếu KPI đã chạm hoặc vượt ngưỡng cảnh báo, thời gian chạm ngưỡng được xác định bằng 0 giờ.
- Phân loại `severity` dựa trên thời gian chạm ngưỡng ước lượng; `SAFE` không đồng nghĩa với việc mạng chắc chắn không xảy ra sự cố.

### 7.5. Hợp đồng API v2 và tích hợp Backend Gateway

API `POST /predict/time-to-breach` được nâng cấp response schema v2 để cung cấp thêm thông tin dự báo và mức độ rủi ro.

Các thay đổi chính:
- Duy trì các trường kết quả hiện có để hạn chế ảnh hưởng đến luồng tích hợp cũ.
- Bổ sung `t_plus_1h` và `t_plus_3h` để Backend Gateway nhận giá trị KPI dự báo.
- Bổ sung `severity` để Backend Gateway phân loại và hiển thị mức độ cảnh báo.
- Chuẩn hóa cấu trúc phản hồi thông qua `TimeToBreachOutput`.

Response schema v2 phục vụ tích hợp giữa `ai-service` và Backend Gateway trong giai đoạn tiếp theo.


---

## 7. Mở rộng AI Engine Gộp Tuần 8-9 (SON #9, XAI #2b và What-If #3)

### 7.1. Đề xuất san tải SON Before vs After (`POST /predict/son-rebalance`)
- Module: `ai-service/son_optimizer.py` (`recommend_son_rebalance`).
- Lọc các Cell hàng xóm rảnh tải (`traffic_percent_hour < 75%` và `cssr >= 95%`), chấm điểm ưu tiên theo độ rảnh tải, chất lượng CSSR và khoảng cách.
- Tính tỷ lệ dịch chuyển `offload_pct` trong khoảng `10% - 30%` sao cho tải sau san tải của Cell đích không vượt quá `75%`, đồng thời trả về cặp chỉ số `before` và `after` (`source_load_pct`, `target_load_pct`, `source_cssr`, `source_drop`).

### 7.2. Giải thích quyết định AI - XAI (`POST /predict/xai-explain`)
- Module: `ai-service/xai_explainer.py` (`explain_cell_risk`).
- Chuẩn hóa mức đóng góp của 4 nhóm đặc trưng (`cssr`, `service_drop_all`, `traffic_percent_hour`, `a4_rule_signals`) sao cho tổng `|impact_pct| = 100%`, kèm hướng tác động (`risk_up` hoặc `risk_down`) và câu tóm tắt tiếng Việt.

### 7.3. Giả lập đột biến lưu lượng Lễ Tết (`POST /predict/what-if`)
- Module: `ai-service/what_if_simulator.py` (`simulate_what_if_surge`).
- Nhận hệ số nhân lưu lượng `multiplier` (`1.5`, `3.0`, `5.0`) và mã tỉnh (`ALL`, `CTO`, `BTE`, `AGG`, `HCM`), tính `load_after_pct`, `cssr_after`, phân mức rủi ro `HIGH / MEDIUM / LOW` và thống kê số Cell suy giảm mới (`newly_degraded_count`).
