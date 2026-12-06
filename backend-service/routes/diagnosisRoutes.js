// ==============================================================================
// ROUTES: CÂY CHẨN ĐOÁN TÁCH LỖI LIÊN PHÒNG BAN (RRC / S1 / E-RAB)
// Khung khởi tạo bởi: Nguyễn Ngọc Duy -> Bàn giao cho: Võ Anh Thao (Tuần 6)
// ==============================================================================

const express = require('express');
const router = express.Router();
const { getCellDiagnosis } = require('../controllers/diagnosisController');

// GET /api/diagnosis/:cellName
router.get('/:cellName', getCellDiagnosis);

module.exports = router;
