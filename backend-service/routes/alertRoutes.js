
// ==============================================================================
// ROUTES: QUÉT TỰ ĐỘNG VÀ ĐIỀU PHỐI CẢNH BÁO SỰ CỐ MẠNG
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// Tính năng #5a: Auto-Scan & Discord/Viber Webhook
// ==============================================================================

const express = require('express');
const router = express.Router();

const {
    getAutoScan,
    dispatchAlert
} = require('../controllers/alertController');

/**
 * ------------------------------------------------------------------------------
 * 1. TUYẾN ĐƯỜNG: QUÉT TỰ ĐỘNG CÁC CELL CẦN CẢNH BÁO
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/alerts/auto-scan
 * Tham số tùy chọn: ?province=CTO
 * Mô tả: Lọc các Cell có mức ưu tiên P1 hoặc CRITICAL.
 */
router.get('/auto-scan', getAutoScan);

/**
 * ------------------------------------------------------------------------------
 * 2. TUYẾN ĐƯỜNG: ĐIỀU PHỐI CẢNH BÁO QUA DISCORD/VIBER
 * ------------------------------------------------------------------------------
 * Endpoint: POST /api/alerts/dispatch
 * Body: cell_name, priority_tier, severity, channel, dry_run.
 * Mô tả: Gửi cảnh báo hoặc kiểm thử nội dung bằng dry_run.
 */
router.post('/dispatch', dispatchAlert);

module.exports = router;
