
// ==============================================================================
// CONTROLLER: GIẢI THÍCH AI (XAI) VÀ GIẢ LẬP LƯU LƯỢNG WHAT-IF
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// Tính năng #2b: Gateway XAI
// Tính năng #3: Giả lập đột biến lưu lượng lễ Tết / sự kiện
// ==============================================================================

const { getPriorityRanking } = require('./priorityController');

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 1: CHUYỂN ĐỔI DỮ LIỆU SỐ AN TOÀN
 * ==============================================================================
 */
const toNumber = (value, defaultValue = 0) => {
    if (
        value === null ||
        value === undefined ||
        value === ''
    ) {
        return defaultValue;
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? number
        : defaultValue;
};

// Giới hạn giá trị trong khoảng hợp lệ
const clamp = (value, min, max) =>
    Math.max(min, Math.min(max, value));

// Làm tròn số thập phân
const round = (value, digits = 2) =>
    Number(value.toFixed(digits));

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 2: LẤY DANH SÁCH CELL TỪ PRIORITY CONTROLLER
 * ==============================================================================
 * Tái sử dụng dữ liệu PostgreSQL và bộ dữ liệu dự phòng của nhóm.
 * Không khai báo lại danh sách Cell hoặc thay đổi cơ sở dữ liệu.
 */
const getNetworkCells = async (province = 'ALL') => {
    let statusCode = 200;
    let responseBody;

    const response = {
        status(code) {
            statusCode = code;
            return this;
        },

        json(body) {
            responseBody = body;
            return this;
        }
    };

    await getPriorityRanking(
        {
            query: {
                province,
                include_normal: 'true',
                limit: '100'
            }
        },
        response
    );

    if (
        statusCode !== 200 ||
        responseBody?.status !== 'success'
    ) {
        throw new Error('Không thể lấy dữ liệu Cell');
    }

    return {
        cells: responseBody.data || [],
        dataSource: responseBody.data_source
    };
};

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 3: GỌI AI SERVICE FASTAPI
 * ==============================================================================
 * Giới hạn thời gian chờ 3 giây.
 * Controller sử dụng fallback Node.js nếu AI Service không khả dụng.
 */
const callAiService = async (endpoint, payload) => {
    const aiServiceUrl =
        process.env.AI_SERVICE_URL ||
        'http://localhost:8000';

    const response = await fetch(
        `${aiServiceUrl.replace(/\/$/, '')}${endpoint}`,
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(3000)
        }
    );

    if (!response.ok) {
        throw new Error(
            `AI Service trả về HTTP ${response.status}`
        );
    }

    return response.json();
};

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 4: GIẢI THÍCH RỦI RO AI BẰNG NODE.JS (FALLBACK)
 * ==============================================================================
 * Chuyển đổi công thức từ xai_explainer.py của AI Service.
 * Tính tỷ trọng đóng góp của CSSR, Service Drop, tải lưu lượng
 * và các cờ nguyên nhân gốc A1/A4.
 */
const explainRiskFallback = (cell) => {
    const cssr = clamp(
        toNumber(cell.cssr, 98),
        0,
        100
    );

    const drop = clamp(
        toNumber(cell.service_drop_all, 1),
        0,
        100
    );

    const load = Math.max(
        0,
        toNumber(cell.traffic_percent_hour, 45)
    );

    const a1Group =
        cell.a1_rule_group || 'NORMAL';

    const a4Count = Array.isArray(cell.a4_flags)
        ? cell.a4_flags.length
        : 0;

    // Tính mức độ ảnh hưởng của CSSR
    const cssrGap = Math.max(0, 98.5 - cssr);

    const cssrMagnitude = Math.max(
        1,
        cssr < 97
            ? cssrGap * 5
            : (cssr - 96) * 1.8
    );

    // Tính mức độ ảnh hưởng của tỷ lệ rớt kết nối
    const dropMagnitude = Math.max(
        1,
        drop > 2.5
            ? drop * 4.2
            : (3 - drop) * 1.5
    );

    // Tính mức độ ảnh hưởng của tải lưu lượng
    const loadMagnitude = Math.max(
        1,
        load >= 70
            ? (load - 65) * 0.7
            : (75 - load) * 0.3
    );

    // Kiểm tra tín hiệu bất thường A1/A4
    const ruleActive =
        a4Count > 0 ||
        ['A1_rule_vh', 'A1_rule_kt'].includes(a1Group);

    const ruleMagnitude = Math.max(
        1,
        ruleActive
            ? a4Count * 6 +
                (a1Group !== 'NORMAL' ? 8 : 0)
            : 2.5
    );

    // Danh sách các yếu tố ảnh hưởng đến rủi ro
    const rawItems = [
        {
            feature: 'cssr',
            label_vn: 'Tỷ lệ kết nối thành công (CSSR)',
            value: round(cssr),
            magnitude: cssrMagnitude,
            direction: cssr < 97
                ? 'risk_up'
                : 'risk_down'
        },
        {
            feature: 'service_drop_all',
            label_vn: 'Tỷ lệ rớt kết nối (Service Drop)',
            value: round(drop),
            magnitude: dropMagnitude,
            direction: drop > 2.5
                ? 'risk_up'
                : 'risk_down'
        },
        {
            feature: 'traffic_percent_hour',
            label_vn: 'Tải lưu lượng giờ cao điểm (%)',
            value: round(load),
            magnitude: loadMagnitude,
            direction: load >= 70
                ? 'risk_up'
                : 'risk_down'
        },
        {
            feature: 'a4_rule_signals',
            label_vn: 'Cờ bất thường Tầng 1 / Tầng 2 (A1/A4)',
            value: a4Count,
            magnitude: ruleMagnitude,
            direction: ruleActive
                ? 'risk_up'
                : 'risk_down'
        }
    ];

    // Chuẩn hóa tỷ trọng đóng góp về tổng 100%
    const totalMagnitude = rawItems.reduce(
        (sum, item) => sum + item.magnitude,
        0
    );

    const contributions = rawItems.map((item) => ({
        feature: item.feature,
        label_vn: item.label_vn,
        value: item.value,
        impact_pct: round(
            item.magnitude / totalMagnitude * 100,
            1
        ),
        direction: item.direction
    }));

    // Sắp xếp theo mức độ đóng góp giảm dần
    contributions.sort(
        (a, b) => b.impact_pct - a.impact_pct
    );

    // Hiệu chỉnh sai số làm tròn để tổng bằng 100%
    const totalImpact = contributions.reduce(
        (sum, item) => sum + item.impact_pct,
        0
    );

    contributions[0].impact_pct = round(
        contributions[0].impact_pct +
        (100 - totalImpact),
        1
    );

    // Tính điểm rủi ro theo công thức AI Service
    const rawScore =
        15 +
        cssrGap * 6 +
        drop * 5 +
        Math.max(0, load - 65) * 0.4 +
        (ruleActive ? 15 : 0);

    const aiRiskScore =
        cell.ai_risk_score != null
            ? round(
                clamp(
                    toNumber(cell.ai_risk_score, 50),
                    0,
                    100
                ),
                1
            )
            : round(clamp(rawScore, 5, 99), 1);

    // Xác định yếu tố làm tăng rủi ro lớn nhất
    const topDriver = contributions.find(
        (item) => item.direction === 'risk_up'
    );

    const summary = topDriver
        ? `Cell ${cell.cell_name} có điểm rủi ro ${aiRiskScore}/100; yếu tố kéo rủi ro cao nhất là ${topDriver.label_vn} (${topDriver.impact_pct}%).`
        : `Cell ${cell.cell_name} vận hành ổn định (điểm rủi ro ${aiRiskScore}/100), các KPI chính đều nằm trong vùng an toàn.`;

    return {
        cell_name: cell.cell_name,
        ai_risk_score: aiRiskScore,
        summary_vn: summary,
        contributions
    };
};

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 5: GIẢ LẬP WHAT-IF BẰNG NODE.JS (FALLBACK)
 * ==============================================================================
 * Chuyển đổi công thức từ what_if_simulator.py.
 * Mô phỏng mức tải và CSSR sau khi lưu lượng tăng.
 * Chỉ tính toán trên dữ liệu đầu vào, không cập nhật database.
 */
const simulateWhatIfFallback = (cells, multiplier) => {
    let highRiskCount = 0;
    let mediumRiskCount = 0;
    let newlyDegradedCount = 0;

    const impactedCells = cells
        .filter((cell) => cell.cell_name)
        .map((cell) => {
            const cssrBefore = round(
                clamp(toNumber(cell.cssr, 98), 0, 100)
            );

            const loadBefore = round(
                Math.max(
                    0,
                    toNumber(cell.traffic_percent_hour, 45)
                )
            );

            // Kiểm tra Cell đã suy giảm trước giả lập hay chưa (đồng bộ ngưỡng CONGESTION >= 120% VNPT)
            const wasDegraded =
                Boolean(cell.is_anomaly) ||
                cssrBefore < 95 ||
                loadBefore >= 120;

            // Giả lập tải lưu lượng sau khi tăng đột biến
            const loadAfter = round(
                Math.min(250, loadBefore * multiplier)
            );

            // Tính ảnh hưởng quá tải đến tỷ lệ CSSR
            const overloadRatio = Math.max(
                0,
                (loadAfter - 80) / 100
            );

            const cssrAfter = round(
                Math.max(
                    65,
                    cssrBefore - overloadRatio * 9.5
                )
            );

            // Phân loại mức rủi ro sau giả lập
            let riskAfter = 'LOW';

            if (
                cssrAfter < 95 ||
                loadAfter >= 120
            ) {
                riskAfter = 'HIGH';
                highRiskCount++;

            } else if (
                cssrAfter < 97.5 ||
                loadAfter >= 80
            ) {
                riskAfter = 'MEDIUM';
                mediumRiskCount++;
            }

            // Đếm số Cell mới chuyển sang trạng thái suy giảm
            const isDegradedAfter =
                cssrAfter < 95 ||
                loadAfter >= 120;

            if (!wasDegraded && isDegradedAfter) {
                newlyDegradedCount++;
            }

            return {
                cell_name: cell.cell_name,
                province_code: cell.province_code,
                cssr_before: cssrBefore,
                cssr_after: cssrAfter,
                load_before_pct: loadBefore,
                load_after_pct: loadAfter,
                risk_after: riskAfter
            };
        });

    // Ưu tiên hiển thị Cell có mức tải cao nhất
    impactedCells.sort(
        (a, b) =>
            b.load_after_pct - a.load_after_pct ||
            a.cssr_after - b.cssr_after
    );

    return {
        multiplier: round(multiplier),
        summary: {
            total_cells: impactedCells.length,
            newly_degraded_count: newlyDegradedCount,
            high_risk_count: highRiskCount,
            medium_risk_count: mediumRiskCount
        },
        impacted_cells: impactedCells
    };
};

/**
 * ==============================================================================
 * HÀM XỬ LÝ 1: GATEWAY GIẢI THÍCH RỦI RO AI (XAI)
 * ==============================================================================
 * Route: GET /api/analytics/xai/:cellName
 *
 * - Lấy KPI của Cell cần giải thích.
 * - Gọi POST /predict/xai-explain của FastAPI.
 * - Sử dụng fallback Node.js nếu AI Service không khả dụng.
 */
const getCellXai = async (req, res) => {
    try {
        const cellName = String(
            req.params.cellName || ''
        ).trim();

        // Kiểm tra tham số tên Cell
        if (!/^[a-zA-Z0-9_-]{3,60}$/.test(cellName)) {
            return res.status(400).json({
                status: 'error',
                message: 'Tên Cell không hợp lệ'
            });
        }

        const { cells, dataSource } =
            await getNetworkCells();

        // Tìm Cell cần giải thích
        const targetCell = cells.find(
            (cell) => cell.cell_name === cellName
        );

        if (!targetCell) {
            return res.status(404).json({
                status: 'error',
                message: 'Không tìm thấy Cell trong hệ thống'
            });
        }

        // Chuẩn hóa dữ liệu theo schema XaiExplainInput
        const payload = {
            cell_name: targetCell.cell_name,
            cssr: clamp(
                toNumber(targetCell.cssr, 98),
                0,
                100
            ),
            service_drop_all: clamp(
                toNumber(targetCell.service_drop_all, 1),
                0,
                100
            ),
            traffic_gb: Math.max(
                0,
                toNumber(targetCell.traffic_gb, 10)
            ),
            traffic_percent_hour: Math.max(
                0,
                toNumber(targetCell.traffic_percent_hour, 45)
            ),
            a1_rule_group:
                targetCell.a1_rule_group || 'NORMAL',
            a4_flags: Array.isArray(targetCell.a4_flags)
                ? targetCell.a4_flags
                : []
        };

        let result;
        let source = 'AI_Service_FastAPI';

        try {
            result = await callAiService(
                '/predict/xai-explain',
                payload
            );

            if (
                !Array.isArray(result?.contributions) ||
                !Number.isFinite(result.ai_risk_score)
            ) {
                throw new Error('Response XAI không hợp lệ');
            }

        } catch {
            // Giải thích bằng công thức Node.js dự phòng
            source = 'Fallback_XAI_Node';
            result = explainRiskFallback(payload);
        }

        return res.status(200).json({
            status: 'success',
            message: 'Giải thích rủi ro AI thành công',
            data_source: source,
            cell_source: dataSource,
            data: result
        });

    } catch (error) {
        console.error(
            '[SIMULATION ERROR getCellXai]:',
            error.message
        );

        return res.status(500).json({
            status: 'error',
            message: 'Không thể giải thích rủi ro AI'
        });
    }
};

/**
 * ==============================================================================
 * HÀM XỬ LÝ 2: GIẢ LẬP ĐỘT BIẾN LƯU LƯỢNG WHAT-IF
 * ==============================================================================
 * Route: POST /api/simulation/what-if
 *
 * - Tiếp nhận hệ số nhân lưu lượng từ 1 đến 10.
 * - Lấy danh sách Cell theo tỉnh.
 * - Gọi POST /predict/what-if của AI Service.
 * - Dùng fallback Node.js khi AI Service không khả dụng.
 * - Không thay đổi KPI thật trong cơ sở dữ liệu.
 */
const simulateWhatIf = async (req, res) => {
    try {
        const {
            multiplier,
            province = 'ALL'
        } = req.body || {};

        // Kiểm tra hệ số nhân lưu lượng
        if (
            typeof multiplier !== 'number' ||
            !Number.isFinite(multiplier) ||
            multiplier < 1 ||
            multiplier > 10
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Hệ số multiplier phải từ 1 đến 10'
            });
        }

        // Kiểm tra tham số tỉnh
        if (
            typeof province !== 'string' ||
            !/^[a-zA-Z0-9_-]{2,20}$/.test(province.trim())
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Mã tỉnh không hợp lệ'
            });
        }

        const normalizedProvince =
            province.trim().toUpperCase();

        const { cells, dataSource } =
            await getNetworkCells(normalizedProvince);

        // Chỉ gửi những trường cần thiết cho mô hình giả lập
        const simulationCells = cells.map((cell) => ({
            cell_name: cell.cell_name,
            province_code: cell.province_code,
            cssr: cell.cssr,
            traffic_percent_hour: cell.traffic_percent_hour
        }));

        let result;
        let source = 'AI_Service_FastAPI';

        try {
            result = await callAiService(
                '/predict/what-if',
                {
                    multiplier,
                    province: normalizedProvince,
                    cells: simulationCells
                }
            );

            if (
                !result?.summary ||
                !Array.isArray(result.impacted_cells)
            ) {
                throw new Error('Response What-If không hợp lệ');
            }

        } catch {
            // Giả lập bằng Node.js khi AI Service bị tắt
            source = 'Fallback_WhatIf_Node';

            result = simulateWhatIfFallback(
                simulationCells,
                multiplier
            );
        }

        return res.status(200).json({
            status: 'success',
            message: 'Giả lập lưu lượng What-If thành công',
            data_source: source,
            cell_source: dataSource,
            province: normalizedProvince,
            data: result
        });

    } catch (error) {
        console.error(
            '[SIMULATION ERROR simulateWhatIf]:',
            error.message
        );

        return res.status(500).json({
            status: 'error',
            message: 'Không thể thực hiện giả lập What-If'
        });
    }
};

module.exports = {
    getCellXai,
    simulateWhatIf
};
