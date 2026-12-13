// ==============================================================================
// ROUTES: ĐỊNH TUYẾN MODULE PHÂN TÍCH CHỈ SỐ MẠNG & TRUY VẤN KHÔNG GIAN
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Core Developer)
// ==============================================================================

const express = require('express');
const router = express.Router();

// Nạp controller chứa logic nghiệp vụ xử lý dữ liệu và truy vấn PostGIS
const analyticsController = require('../controllers/analyticsController');

/**
 * ------------------------------------------------------------------------------
 * 1. TUYẾN ĐƯỜNG: THỐNG KÊ SỨC KHỎE TỔNG THỂ TOÀN MẠNG VIỄN THÔNG
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/network-health
 * Mô tả: Trả về số lượng trạm an toàn, cảnh báo, nguy cơ cao và các chỉ số KPI trung bình.
 */
router.get('/network-health', analyticsController.getNetworkHealth);

/**
 * ------------------------------------------------------------------------------
 * 2. TUYẾN ĐƯỜNG: TÌM KIẾM TRẠM TRONG BÁN KÍNH KHÔNG GIAN POSTGIS
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/nearby
 * Tham số query: ?lat=...&lng=...&radius=...
 * Mô tả: Quét và trả về danh sách các trạm viễn thông trong phạm vi bán kính (mét) chỉ định.
 */
router.get('/nearby', analyticsController.getStationsNearby);

/**
 * ------------------------------------------------------------------------------
 * 3. TUYẾN ĐƯỜNG: DỰ BÁO NGUY CƠ SUY GIẢM MẠNG QUA AI GATEWAY (FASTAPI)
 * ------------------------------------------------------------------------------
 * Endpoint: POST /api/analytics/predict-risk
 * Body JSON: { latency_ms, packet_loss_rate, jitter_ms, throughput_mbps }
 * Mô tả: Cổng kết nối tích hợp chuyển tiếp dữ liệu đến mô hình XGBoost của AI Service.
 */
router.post('/predict-risk', analyticsController.predictRisk);

/**
 * ------------------------------------------------------------------------------
 * 4. TUYẾN ĐƯỜNG: DANH SÁCH TOP TRẠM NGUY CƠ CAO NHẤT CẦN XỬ LÝ KHẨN CẤP
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/top-risk
 * Tham số query: ?limit=5
 * Mô tả: Lọc và xếp hạng danh sách trạm viễn thông có nguy cơ cao nhất cho trung tâm NOC.
 */
router.get('/top-risk', analyticsController.getTopRiskStations);

/**
 * ------------------------------------------------------------------------------
 * 5. TUYẾN ĐƯỜNG: THỐNG KÊ SỨC KHỎE CELL 4G LTE CHUẨN VNPT NET (1 TRẠM - 3 CELL)
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/vnpt-cell-health
 * Mô tả: Thống kê số lượng Cell theo 2 nhóm cảnh báo VNPT (A1_rule_vh, A1_rule_kt) và theo tỉnh.
 */
router.get('/vnpt-cell-health', analyticsController.getVnptCellHealth);

/**
 * ------------------------------------------------------------------------------
 * 6. TUYẾN ĐƯỜNG: ĐÁNH GIÁ RULE-BASE TẦNG 1 CHO CELL THEO NGƯỠNG VNPT NET
 * ------------------------------------------------------------------------------
 * Endpoint: POST /api/analytics/evaluate-vnpt-cell
 * Body JSON: { traffic_gb, cssr, service_drop_all, traffic_percent_hour, user_dl_avg_thput_percent_hour }
 * Mô tả: Kiểm tra 5 Anomaly Tầng 1 của VNPT NET và phân loại A1_rule_vh / A1_rule_kt.
 */
router.post('/evaluate-vnpt-cell', analyticsController.evaluateVnptCellRule);

/**
 * ------------------------------------------------------------------------------
 * 7. TUYẾN ĐƯỜNG: TRUY XUẤT CHUỖI LỊCH SỬ KPI 12 GIỜ THEO CELL
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/cell-history/:cellName?hours=12
 * Mô tả: Trả về chuỗi KPI theo giờ phục vụ biểu đồ xu hướng và mô hình LSTM A4.
 */
router.get('/cell-history/:cellName', analyticsController.getCellHistory);

/**
 * ------------------------------------------------------------------------------
 * 8. TUYẾN ĐƯỜNG: AI GATEWAY DỰ BÁO NGUY CƠ SUY GIẢM CELL 4G LTE
 * ------------------------------------------------------------------------------
 * Endpoint: POST /api/analytics/predict-cell
 * Mô tả: Chuyển tiếp sang AI Service (/predict/vnpt-cell), tự động dự phòng rule-base khi AI offline.
 */
router.post('/predict-cell', analyticsController.predictCellRisk);

/**
 * ------------------------------------------------------------------------------
 * 9. TUYẾN ĐƯỜNG: DỰ BÁO TIME-TO-BREACH (T+1H, T+3H) & XU HƯỚNG KPI 12 GIỜ
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/analytics/time-to-breach/:cellName
 * Mô tả: Đọc lịch sử 12h (có fallback), gọi AI Service (/predict/time-to-breach, timeout 3s) hoặc hồi quy tuyến tính Node.js.
 */
router.get('/time-to-breach/:cellName', analyticsController.getTimeToBreach);

module.exports = router;
