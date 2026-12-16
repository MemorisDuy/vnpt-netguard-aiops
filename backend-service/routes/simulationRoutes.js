
// ==============================================================================
// ROUTES: GIẢI THÍCH AI (XAI) VÀ GIẢ LẬP WHAT-IF
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// Tính năng #2b và #3
// ==============================================================================

const express = require('express');
const router = express.Router();

const {
    simulateWhatIf
} = require('../controllers/simulationController');

/**
 * ------------------------------------------------------------------------------
 * TUYẾN ĐƯỜNG: GIẢ LẬP ĐỘT BIẾN LƯU LƯỢNG WHAT-IF
 * ------------------------------------------------------------------------------
 * Endpoint: POST /api/simulation/what-if
 * Body: multiplier, province
 * Mô tả: Giả lập mức tải và CSSR khi lưu lượng tăng đột biến.
 */
router.post('/what-if', simulateWhatIf);

module.exports = router;

