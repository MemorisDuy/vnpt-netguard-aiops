
// ==============================================================================
// CONTROLLER: AUTO-SCAN VÀ ĐIỀU PHỐI CẢNH BÁO SỰ CỐ MẠNG
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// Tính năng #5a: Chuông Auto-Scan và Discord/Viber Webhook
// ==============================================================================

const { getPriorityRanking } = require('./priorityController');
const { getTimeToBreach } = require('./analyticsController');

const {
    sendDiscordAlert,
    sendViberAlert
} = require('../services/webhookNotifier');

/**
 * ==============================================================================
 * HÀM HỖ TRỢ 1: TÁI SỬ DỤNG CONTROLLER HIỆN CÓ
 * ==============================================================================
 * Nhận kết quả từ controller Priority và Time-to-Breach.
 * Không cần gọi HTTP vòng lại Backend hoặc viết lại công thức tính toán.
 */
const invokeController = async (handler, query = {}, params = {}) => {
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

    await handler({ query, params }, response);

    if (
        statusCode !== 200 ||
        responseBody?.status !== 'success'
    ) {
        throw new Error('Không thể lấy dữ liệu từ controller');
    }

    return responseBody;
};

/**
 * ==============================================================================
 * HÀM XỬ LÝ 1: QUÉT TỰ ĐỘNG CÁC CELL CẦN CẢNH BÁO
 * ==============================================================================
 * Route: GET /api/alerts/auto-scan
 *
 * - Lấy danh sách Cell từ API Priority hiện có.
 * - Kiểm tra mức độ Time-to-Breach của từng Cell.
 * - Chọn các Cell thuộc nhóm P1 hoặc CRITICAL.
 * - Không gửi thông báo và không thay đổi dữ liệu PostgreSQL.
 */
const getAutoScan = async (req, res) => {
    try {
        const province = String(
            req.query.province || 'ALL'
        ).trim().toUpperCase();

        // Lấy toàn bộ Cell, kể cả Cell hiện tại đang bình thường
        const ranking = await invokeController(
            getPriorityRanking,
            {
                province,
                include_normal: 'true',
                limit: '100'
            }
        );

        const cells = ranking.data || [];
        const alerts = [];

        // Kiểm tra theo từng nhóm nhỏ để hạn chế tải Backend
        const batchSize = 5;

        for (let i = 0; i < cells.length; i += batchSize) {
            const batch = cells.slice(i, i + batchSize);

            const results = await Promise.all(
                batch.map(async (cell) => {
                    let severity = null;
                    let hoursToBreach = null;
                    let historySource = null;

                    try {
                        const ttb = await invokeController(
                            getTimeToBreach,
                            {},
                            { cellName: cell.cell_name }
                        );

                        severity = ttb.data.severity;
                        hoursToBreach = ttb.data.hours_to_breach;
                        historySource = ttb.history_source;

                    } catch {
                        // Vẫn giữ cảnh báo P1 nếu dự báo TTB thất bại
                    }

                    // Chỉ chọn Cell P1 hoặc có mức CRITICAL
                    if (
                        cell.priority_tier !== 'P1' &&
                        severity !== 'CRITICAL'
                    ) {
                        return null;
                    }

                    return {
                        cell_name: cell.cell_name,
                        province_code: cell.province_code,
                        priority_tier: cell.priority_tier,
                        priority_score: cell.priority_score,
                        severity,
                        hours_to_breach: hoursToBreach,
                        department: cell.department,
                        latitude: cell.latitude,
                        longitude: cell.longitude,
                        history_source: historySource
                    };
                })
            );

            alerts.push(...results.filter(Boolean));
        }

        // Sắp xếp theo điểm ưu tiên giảm dần
        alerts.sort(
            (a, b) => b.priority_score - a.priority_score
        );

        return res.status(200).json({
            status: 'success',
            message: 'Quét cảnh báo Cell thành công',
            data_source: ranking.data_source,
            summary: {
                total_scanned: cells.length,
                total_alerts: alerts.length,
                p1_count: alerts.filter(
                    (item) => item.priority_tier === 'P1'
                ).length,
                critical_count: alerts.filter(
                    (item) => item.severity === 'CRITICAL'
                ).length
            },
            data: alerts,
            scanned_at: new Date().toISOString()
        });

    } catch (error) {
        console.error(
            '[ALERT ERROR getAutoScan]:',
            error.message
        );

        return res.status(500).json({
            status: 'error',
            message: 'Không thể quét cảnh báo sự cố mạng'
        });
    }
};

/**
 * ==============================================================================
 * HÀM XỬ LÝ 2: ĐIỀU PHỐI CẢNH BÁO DISCORD / VIBER
 * ==============================================================================
 * Route: POST /api/alerts/dispatch
 *
 * - Mặc định dry_run = true để kiểm thử an toàn.
 * - Chỉ tiếp nhận cảnh báo thuộc nhóm P1 hoặc CRITICAL.
 * - Discord sử dụng Webhook URL từ biến môi trường.
 * - Viber là adapter chờ tích hợp.
 */
const dispatchAlert = async (req, res) => {
    try {
        const {
            cell_name,
            node_name,
            province_code,
            priority_tier,
            priority_score,
            severity,
            department,
            diagnosis,
            message,
            latitude,
            longitude,
            google_maps_url,
            critical_count,
            cells,
            channel = 'DISCORD',
            dry_run = true
        } = req.body || {};

        const normalizedChannel = String(channel).toUpperCase();

        // Kiểm tra tên Cell
        if (
            typeof cell_name !== 'string' ||
            !/^[a-zA-Z0-9_-]{3,60}$/.test(cell_name)
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Tên Cell không hợp lệ'
            });
        }

        // Chỉ cho phép gửi cảnh báo mức ưu tiên cao
        if (
            priority_tier !== 'P1' &&
            severity !== 'CRITICAL'
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Chỉ hỗ trợ cảnh báo P1 hoặc CRITICAL'
            });
        }

        // Kiểm tra kênh gửi cảnh báo
        if (
            !['DISCORD', 'VIBER'].includes(normalizedChannel)
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Kênh gửi cảnh báo không hợp lệ'
            });
        }

        // Không chấp nhận dry_run dạng chuỗi hoặc kiểu dữ liệu khác
        if (typeof dry_run !== 'boolean') {
            return res.status(400).json({
                status: 'error',
                message: 'dry_run phải là kiểu boolean'
            });
        }

        // Chỉ cho phép gửi thật khi hệ thống được bật cấu hình
        if (
            !dry_run &&
            process.env.ALERT_DISPATCH_ENABLED !== 'true'
        ) {
            return res.status(403).json({
                status: 'error',
                message: 'Chức năng gửi cảnh báo thật chưa được bật'
            });
        }

        const alert = {
            cell_name,
            node_name,
            province_code,
            priority_tier,
            priority_score,
            severity,
            department,
            diagnosis,
            message,
            latitude,
            longitude,
            google_maps_url,
            critical_count,
            cells
        };

        const result = normalizedChannel === 'DISCORD'
            ? await sendDiscordAlert(alert, dry_run)
            : await sendViberAlert(alert, dry_run);

        if (result.status === 'FAILED') {
            return res.status(502).json({
                status: 'error',
                message: 'Không thể gửi cảnh báo',
                data: result
            });
        }

        return res.status(200).json({
            status: 'success',
            message: 'Đã xử lý yêu cầu điều phối cảnh báo',
            dry_run,
            data: result
        });

    } catch (error) {
        console.error(
            '[ALERT ERROR dispatchAlert]:',
            error.message
        );

        return res.status(500).json({
            status: 'error',
            message: 'Lỗi hệ thống khi điều phối cảnh báo'
        });
    }
};

module.exports = {
    getAutoScan,
    dispatchAlert
};
