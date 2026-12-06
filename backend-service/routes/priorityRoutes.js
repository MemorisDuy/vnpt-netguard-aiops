// ==============================================================================
// ROUTES: XẾP HẠNG ƯU TIÊN THIỆT HẠI THUÊ BAO (P1 / P2 / P3)
// Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Core Backend Developer)
// ==============================================================================

const express = require('express');
const router = express.Router();
const { getPriorityRanking } = require('../controllers/priorityController');

// GET /api/priority/ranking?province=HCM&tier=P1&include_normal=false&limit=33
router.get('/ranking', getPriorityRanking);

module.exports = router;
