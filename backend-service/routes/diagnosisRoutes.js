// ==============================================================================
// ROUTES: ĐỊNH TUYẾN MODULE CÂY CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// ==============================================================================

// Import framework Express để khởi tạo đối tượng định tuyến Router
const express = require('express');
const router = express.Router();

// Import hàm xử lý nghiệp vụ chẩn đoán nguyên nhân lỗi Cell
const {
    getCellDiagnosis
} = require('../controllers/diagnosisController');

/**
 * ------------------------------------------------------------------------------
 * ĐỊNH NGHĨA ROUTE 1: CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL
 * ------------------------------------------------------------------------------
 * Endpoint hoàn chỉnh: GET /api/diagnosis/:cellName
 *
 * Tiền tố `/api/diagnosis` được khai báo tập trung tại file server.js.
 *
 * Nghiệp vụ:
 * - Đọc KPI mới nhất của Cell và các Cell thuộc cùng trạm eNodeB.
 * - Phân loại nguyên nhân lỗi RRC, S1, E-RAB hoặc NONE.
 * - Trả về phòng phụ trách, khuyến nghị xử lý và lý do chẩn đoán.
 *
 * Kết quả được bàn giao cho Frontend để hiển thị Panel chẩn đoán.
 */
router.get('/:cellName', getCellDiagnosis);

// Xuất đối tượng router để đăng ký vào ứng dụng Express tại server.js
module.exports = router;