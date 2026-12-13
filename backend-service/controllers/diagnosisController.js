// ==============================================================================
// CONTROLLER: CÂY CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL (DIAGNOSIS TREE)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// ==============================================================================

// Import kết nối cơ sở dữ liệu PostgreSQL / PostGIS chung của nhóm
const db = require('../config/dbConfig');

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 1: KIỂM TRA CỜ NGUYÊN NHÂN GỐC A4
 * ==============================================================================
 * Kiểm tra một Cell có chứa cờ nguyên nhân lỗi cần tìm hay không.
 * Không tính toán lại Counter vì dữ liệu đã được xử lý bởi pipeline ETL.
 */
const hasFlag = (cell, flag) => {
    return Array.isArray(cell.a4_flags) && cell.a4_flags.includes(flag);
};

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 2: XÁC ĐỊNH PHÒNG PHỤ TRÁCH THEO NHÓM A1
 * ==============================================================================
 * - A1_rule_vh: Phòng Vận hành.
 * - A1_rule_kt: Phòng Kỹ thuật.
 * - Các nhóm còn lại: Chưa xác định phòng phụ trách.
 */
const getDepartment = (group) => {
    if (group === 'A1_rule_vh') {
        return 'Phòng Vận hành';
    }

    if (group === 'A1_rule_kt') {
        return 'Phòng Kỹ thuật';
    }

    return null;
};


/**
 * ==============================================================================
 * HÀM HỖ TRỢ 3: XÂY DỰNG PHÁC ĐỒ XỬ LÝ THEO NGUYÊN NHÂN LỖI
 * ==============================================================================
 * Tính năng #2a - Tuần 7
 * Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770)
 *
 * - RRC: Kiểm tra thiết bị và vùng phủ tại hiện trường.
 * - S1: Kiểm tra đường truyền và thiết bị tại trạm.
 * - E-RAB: Kiểm tra cấu hình và tài nguyên mạng từ xa.
 * - NONE: Chưa xác định được phương án xử lý.
 *
 * Thời gian xử lý chỉ mang tính ước lượng trong mô hình Prototype.
 * API chỉ đề xuất phác đồ, không trực tiếp điều khiển thiết bị.
 */
const getPlaybook = (diagnosis) => {
    switch (diagnosis) {
        case 'RRC':
            return {
                action_mode: 'FIELD_DISPATCH',
                playbook_steps: [
                    'Kiểm tra cảnh báo RRC và KPI của Cell bị suy giảm.',
                    'Kiểm tra tình trạng ăng-ten, cáp kết nối và thiết bị RRU tại hiện trường.',
                    'Đo kiểm chất lượng tín hiệu và xác minh vùng phủ của Cell.',
                    'Đối chiếu lại KPI sau khi xử lý và xác nhận kết quả.'
                ],
                estimated_minutes: 60
            };

        case 'S1':
            return {
                action_mode: 'FIELD_DISPATCH',
                playbook_steps: [
                    'Kiểm tra cảnh báo S1 của các Cell thuộc cùng trạm eNodeB.',
                    'Kiểm tra kết nối truyền dẫn giữa eNodeB và mạng lõi.',
                    'Kiểm tra thiết bị truyền dẫn, cáp quang và nguồn điện tại trạm.',
                    'Xác minh trạng thái báo hiệu S1 và theo dõi KPI sau xử lý.'
                ],
                estimated_minutes: 90
            };

        case 'E-RAB':
            return {
                action_mode: 'REMOTE_FIX',
                playbook_steps: [
                    'Kiểm tra tỷ lệ rớt kết nối và bộ đếm E-RAB bất thường.',
                    'Phân tích nhật ký kết nối và mức sử dụng tài nguyên mạng.',
                    'Rà soát cấu hình E-RAB và đề xuất điều chỉnh nếu cần thiết.',
                    'Theo dõi tỷ lệ rớt kết nối và đánh giá lại KPI.'
                ],
                estimated_minutes: 30
            };

        default:
            return {
                action_mode: null,
                playbook_steps: [],
                estimated_minutes: null
            };
    }
};


/**
 * ==============================================================================
 * HÀM HỖ TRỢ 4: TẠO LIÊN KẾT CHỈ ĐƯỜNG GOOGLE MAPS
 * ==============================================================================
 * Sử dụng tọa độ latitude và longitude của Cell trong network_cells.
 * Chỉ tạo liên kết khi tọa độ tồn tại và nằm trong phạm vi hợp lệ.
 * Không yêu cầu Google Maps API Key.
 */
const getGoogleMapsUrl = (latitude, longitude) => {
    // Kiểm tra trường hợp dữ liệu tọa độ bị thiếu
    if (
        latitude === null ||
        latitude === undefined ||
        longitude === null ||
        longitude === undefined ||
        String(latitude).trim() === '' ||
        String(longitude).trim() === ''
    ) {
        return null;
    }

    // Chuyển tọa độ từ PostgreSQL về kiểu số
    const lat = Number(latitude);
    const lng = Number(longitude);

    // Kiểm tra tính hợp lệ của vĩ độ và kinh độ
    if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
    ) {
        return null;
    }

    // Tạo đường dẫn chỉ đường đến vị trí của Cell
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
};


/**
 * ==============================================================================
 * HÀM XỬ LÝ 1: CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL (GET CELL DIAGNOSIS)
 * ==============================================================================
 * Tuyến đường (Route): GET /api/diagnosis/:cellName
 * Phương thức (Method): GET
 *
 * Nghiệp vụ (Business Logic):
 * - Xác định Cell cần chẩn đoán và các Cell thuộc cùng trạm eNodeB.
 * - Lấy KPI mới nhất từ bảng network_cells và cell_kpi_history.
 * - Kiểm tra phạm vi ảnh hưởng và các cờ nguyên nhân gốc A4.
 * - Phân loại nguyên nhân theo cây quyết định S1, RRC, E-RAB hoặc NONE.
 * - Phân công phòng phụ trách theo nhóm lỗi A1.
* - Đề xuất phương án Fix từ xa hoặc Đi hiện trường.
 * - Xây dựng phác đồ xử lý và thời gian dự kiến theo nguyên nhân lỗi.
 * - Tạo liên kết chỉ đường Google Maps từ tọa độ của Cell.
 *
 * Lưu ý:
 * - Kết quả chỉ là chẩn đoán đề xuất, không khẳng định lỗi vật lý.
 * - API chỉ đọc dữ liệu, không trực tiếp thay đổi cấu hình thiết bị.
 */
const getCellDiagnosis = async (req, res) => {
    try {
        // Lấy và kiểm tra tham số tên Cell từ đường dẫn URL
        const cellName = req.params.cellName.trim();

        if (
            cellName.length < 3 ||
            cellName.length > 60 ||
            !/^[a-zA-Z0-9_-]+$/.test(cellName)
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Tên Cell không hợp lệ'
            });
        }

        // Truy vấn các Cell cùng trạm và lựa chọn KPI mới nhất
        // giữa bảng snapshot network_cells và bảng cell_kpi_history
        const query = `
            WITH target_cell AS (
                SELECT enodeb_id, node_name, province_code
                FROM network_cells
                WHERE cell_name = $1
            )
            SELECT
                c.cell_name,
                c.node_name,
                c.enodeb_id,
                c.cell_id,
                c.province_code,
                c.latitude,
                c.longitude,
                k.cssr,
                k.service_drop_all,
                k.traffic_gb,
                k.a1_rule_group,
                k.a4_flags,
                k.is_anomaly,
                k.sta_datetime,
                DATE_TRUNC('hour', k.sta_datetime)::text AS kpi_hour
            FROM network_cells c
            INNER JOIN target_cell t
                ON c.enodeb_id = t.enodeb_id
                AND c.node_name = t.node_name
                AND c.province_code = t.province_code
            CROSS JOIN LATERAL (
                SELECT
                    latest.cssr,
                    latest.service_drop_all,
                    latest.traffic_gb,
                    latest.a1_rule_group,
                    latest.a4_flags,
                    latest.is_anomaly,
                    latest.sta_datetime
                FROM (
                    SELECT
                        c.cssr,
                        c.service_drop_all,
                        c.traffic_gb,
                        c.a1_rule_group,
                        c.a4_flags,
                        c.is_anomaly,
                        c.sta_datetime,
                        1 AS source_priority
                    UNION ALL
                    SELECT
                        h.cssr,
                        h.service_drop_all,
                        h.traffic_gb,
                        h.a1_rule_group,
                        h.a4_flags,
                        h.is_anomaly,
                        h.sta_datetime,
                        0 AS source_priority
                    FROM cell_kpi_history h
                    WHERE h.cell_name = c.cell_name
                ) latest
                ORDER BY latest.sta_datetime DESC NULLS LAST,
                         latest.source_priority DESC
                LIMIT 1
            ) k
            ORDER BY c.cell_id ASC;
        `;

        // Thực thi truy vấn SQL tham số hóa để tránh SQL Injection
        const result = await db.query(query, [cellName]);

        // Kiểm tra trường hợp Cell không tồn tại trong cơ sở dữ liệu
        if (result.rowCount === 0) {
            return res.status(404).json({
                status: 'error',
                message: 'Không tìm thấy Cell trong hệ thống'
            });
        }

        const stationCells = result.rows;

        // Xác định Cell đang được yêu cầu chẩn đoán
        const targetCell = stationCells.find(
            (cell) => cell.cell_name === cellName
        );

        // Kiểm tra dữ liệu KPI cần thiết trước khi thực hiện chẩn đoán
        if (
            !targetCell ||
            targetCell.is_anomaly === null ||
            targetCell.cssr === null ||
            targetCell.service_drop_all === null ||
            !targetCell.kpi_hour ||
            !Array.isArray(targetCell.a4_flags) ||
            !['NORMAL', 'A1_rule_vh', 'A1_rule_kt'].includes(
                targetCell.a1_rule_group
            )
        ) {
            return res.status(422).json({
                status: 'error',
                message: 'Cell chưa có đủ dữ liệu KPI để chẩn đoán'
            });
        }

        // Chỉ so sánh các Cell có dữ liệu KPI trong cùng khung giờ
        // để tránh kết luận sai do dữ liệu đo ở những thời điểm khác nhau
        const comparableCells = stationCells.filter(
            (cell) =>
                cell.kpi_hour === targetCell.kpi_hour &&
                typeof cell.is_anomaly === 'boolean' &&
                Array.isArray(cell.a4_flags) &&
                ['NORMAL', 'A1_rule_vh', 'A1_rule_kt'].includes(
                    cell.a1_rule_group
                )
        );

        // Đếm tổng số Cell cùng trạm và số Cell đang suy giảm
        const totalCells = stationCells.length;

        const affectedCells = comparableCells.filter(
            (cell) => cell.is_anomaly === true
        );

        const affectedCount = affectedCells.length;

        // Kiểm tra mô hình Prototype có đủ 3 Cell cùng khung giờ
        const hasCompleteStationData =
            totalCells === 3 && comparableCells.length === 3;

        // Khởi tạo kết quả mặc định khi chưa xác định được nguyên nhân
        let diagnosis = 'NONE';
        let department = getDepartment(targetCell.a1_rule_group);
        let recommendation = null;
        let reason = 'Chưa phát hiện Cell có dấu hiệu suy giảm chất lượng mạng.';

        // ======================================================================
        // CÂY CHẨN ĐOÁN NGUYÊN NHÂN LỖI
        // ======================================================================

        if (targetCell.is_anomaly === true) {

            // Nhánh 1: Cả 3 Cell cùng trạm bị lỗi báo hiệu S1
            // Nghi ngờ sự cố truyền dẫn chung của trạm eNodeB
            if (
                hasCompleteStationData &&
                affectedCount === 3 &&
                affectedCells.every(
                    (cell) => hasFlag(cell, 'A4_s1signallingfailure')
                )
            ) {
                diagnosis = 'S1';
                recommendation = 'Đi hiện trường';
                reason =
                    'Cả 3 Cell cùng trạm đều bị suy giảm và có cờ ' +
                    'A4_s1signallingfailure. Nghi ngờ sự cố truyền dẫn ' +
                    'chung của trạm. Cần kiểm tra đường truyền và thiết bị.';
            }

            // Nhánh 2: Chỉ một Cell cùng trạm bị lỗi RRC
            // Nghi ngờ sự cố cục bộ tại hướng phát sóng của ăng-ten
            else if (
                hasCompleteStationData &&
                affectedCount === 1 &&
                hasFlag(targetCell, 'A4_rrcfailure')
            ) {
                diagnosis = 'RRC';
                recommendation = 'Đi hiện trường';
                reason =
                    'Chỉ một Cell cùng trạm bị suy giảm và có cờ ' +
                    'A4_rrcfailure. Nghi ngờ lỗi cục bộ tại hướng ' +
                    'phát sóng của ăng-ten. Cần xác minh thiết bị và vùng phủ.';
            }

            // Nhánh 3: Cell có tỷ lệ rớt kết nối trên 5%
            // Kèm cờ giải phóng kết nối E-RAB bất thường
            else if (
                Number(targetCell.service_drop_all) > 5 &&
                hasFlag(targetCell, 'A4_erabrelabnormal')
            ) {
                diagnosis = 'E-RAB';
                recommendation = 'Fix từ xa';
                reason =
                    'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện ' +
                    'cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, ' +
                    'tài nguyên mạng và nhật ký kết nối từ xa trước.';
            }

            // Cell bất thường nhưng chưa đủ bằng chứng cho 3 nhánh
            else {
                reason =
                    'Cell đang suy giảm nhưng chưa đủ bằng chứng ' +
                    'để xác định nguyên nhân RRC, S1 hoặc E-RAB. ' +
                    'Cần kiểm tra bổ sung KPI và các cờ A4.';
            }
        } else {
            department = null;
        }


        // ======================================================================
        // PHÁC ĐỒ XỬ LÝ VÀ LIÊN KẾT GPS GOOGLE MAPS (TÍNH NĂNG #2a - TUẦN 7)
        // ======================================================================

        // Xây dựng phác đồ dựa trên kết quả của cây chẩn đoán
        const playbook = getPlaybook(diagnosis);

        // Tạo liên kết chỉ đường đến vị trí Cell cần chẩn đoán
        const googleMapsUrl = getGoogleMapsUrl(
            targetCell.latitude,
            targetCell.longitude
        );

        // Phản hồi kết quả chẩn đoán về cho Frontend
        return res.status(200).json({
            status: 'success',

            message: 'Chẩn đoán nguyên nhân lỗi Cell thành công',
            data: {
                cell_name: targetCell.cell_name,
                node_name: targetCell.node_name,
                enodeb_id: targetCell.enodeb_id,
                province_code: targetCell.province_code,
                sta_datetime: targetCell.sta_datetime,
                diagnosis: diagnosis,
                is_anomaly: targetCell.is_anomaly,
                a1_rule_group: targetCell.a1_rule_group,
                department: department,
                recommendation: recommendation,
                reason: reason,
                action_mode: playbook.action_mode,
                playbook_steps: playbook.playbook_steps,
                estimated_minutes: playbook.estimated_minutes,
                google_maps_url: googleMapsUrl,
                total_cells: totalCells,
                comparable_cells: comparableCells.length,
                affected_cells: affectedCount,
                complete_station_data: hasCompleteStationData,
                kpi: {
                    cssr: targetCell.cssr,
                    service_drop_all: targetCell.service_drop_all,
                    traffic_gb: targetCell.traffic_gb
                },
                a4_flags: targetCell.a4_flags,
                station_cells: stationCells.map((cell) => ({
                    cell_name: cell.cell_name,
                    sta_datetime: cell.sta_datetime,
                    is_anomaly: cell.is_anomaly,
                    a1_rule_group: cell.a1_rule_group,
                    a4_flags: cell.a4_flags
                }))
            }
        });

    } catch (error) {
        // Bắt lỗi hệ thống hoặc lỗi truy vấn cơ sở dữ liệu
        console.error(
            '[DIAGNOSIS ERROR getCellDiagnosis]:',
            error.message
        );

        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn cơ sở dữ liệu khi chẩn đoán Cell'
        });
    }
};

// Xuất hàm xử lý nghiệp vụ cho module định tuyến diagnosisRoutes.js
module.exports = {
    getCellDiagnosis
};