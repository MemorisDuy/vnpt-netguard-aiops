// ==============================================================================
// CONTROLLER: CÂY CHẨN ĐOÁN TÁCH LỖI LIÊN PHÒNG BAN (RRC / S1 / E-RAB)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Khung khởi tạo bởi: Nguyễn Ngọc Duy (Tech Lead) -> Bàn giao cho: Võ Anh Thao (Tuần 6)
// Tính năng nâng cao #8: Cây chẩn đoán tách lỗi RRC / S1 / E-RAB
// ==============================================================================

/**
 * GET /api/diagnosis/:cellName
 * Ghi chú bàn giao cho Võ Anh Thao (feature/thao-diagnosis-tree):
 * - server.js đã gắn sẵn route `/api/diagnosis` trỏ vào diagnosisRoutes.js (Thao KHÔNG cần sửa server.js).
 * - Thao triển khai truy vấn KPI của `:cellName` và các Cell cùng `node_name` để phân nhánh:
 *   + RRC: 1 Cell đơn lẻ lỗi thiết lập kết nối / hướng ăng-ten.
 *   + S1: Cả 3 Cell cùng trạm eNodeB lỗi đồng thời (nghi đứt truyền dẫn / lõi).
 *   + E-RAB: Rớt kết nối cao (`service_drop_all` vượt ngưỡng / `A4_erabrelabnormal`).
 *   + NONE: Cell hoạt động ổn định.
 */
const getCellDiagnosis = async (req, res) => {
    const rawCellName = String(req.params.cellName || '').trim();
    if (rawCellName.length < 3 || rawCellName.length > 60) {
        return res.status(400).json({
            status: 'error',
            message: 'Tên định danh Cell (cellName) phải từ 3 đến 60 ký tự'
        });
    }

    return res.status(501).json({
        status: 'not_implemented',
        message: 'Khung API chẩn đoán lỗi Cell đã sẵn sàng để Võ Anh Thao hoàn thiện ở Đợt 2 Tuần 6',
        cell_name: rawCellName,
        expected_contract: {
            fault_type: 'RRC | S1 | E-RAB | NONE',
            department: 'Phòng Vận hành | Phòng Kỹ thuật | Ổn định',
            dispatch_mode: 'Fix từ xa | Đi hiện trường | Giám sát định kỳ',
            reason_vi: 'Giải thích nguyên nhân bằng tiếng Việt'
        }
    });
};

module.exports = {
    getCellDiagnosis
};
