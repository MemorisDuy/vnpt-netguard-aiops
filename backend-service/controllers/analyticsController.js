// ==============================================================================
// CONTROLLER: PHÂN TÍCH CHỈ SỐ AIOPS TOÀN MẠNG & TRUY VẤN BÁN KÍNH KHÔNG GIAN
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Nguyễn Ngọc Duy (Tech Lead & Core Full-stack Developer)
// ==============================================================================

// Nạp module kết nối CSDL PostgreSQL + PostGIS qua Connection Pool
const db = require('../config/dbConfig');

/**
 * ==============================================================================
 * CHỨC NĂNG 1: TÍNH TOÁN CHỈ SỐ SỨC KHỎE TỔNG THỂ MẠNG VIỄN THÔNG (NETWORK HEALTH)
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/network-health
 * Nghiệp vụ (Business Logic):
 * - Đếm tổng số trạm phát sóng đang vận hành trong cơ sở dữ liệu.
 * - Phân loại số lượng trạm theo 3 cấp độ rủi ro: An toàn (LOW), Cảnh báo (MEDIUM), Nguy cơ cao (HIGH).
 * - Tính toán giá trị trung bình toàn mạng của các KPI viễn thông trọng yếu:
 *   + Độ trễ trung bình (Average Latency - ms)
 *   + Tỷ lệ mất gói trung bình (Average Packet Loss Rate - %)
 *   + Thông lượng mạng trung bình (Average Throughput - Mbps)
 * - Tự động đưa ra kết luận trạng thái vận hành của hệ thống:
 *   + 'WARNING': Khi xuất hiện bất kỳ trạm nào ở mức rủi ro cao (HIGH) cần kỹ sư NOC can thiệp.
 *   + 'STABLE': Khi toàn bộ trạm ở mức an toàn hoặc cảnh báo nhẹ.
 */
const getNetworkHealth = async (req, res) => {
    try {
        // Câu lệnh SQL tổng hợp (Aggregation Query) tối ưu hóa chỉ với 1 lần quét bảng:
        const query = `
            SELECT 
                COUNT(*) AS total_stations,
                COUNT(*) FILTER (WHERE risk_level = 'LOW') AS safe_stations,
                COUNT(*) FILTER (WHERE risk_level = 'MEDIUM') AS warning_stations,
                COUNT(*) FILTER (WHERE risk_level = 'HIGH') AS high_risk_stations,
                COALESCE(ROUND(AVG(latency_ms)::numeric, 2), 0) AS avg_latency_ms,
                COALESCE(ROUND(AVG(packet_loss_rate)::numeric, 2), 0) AS avg_packet_loss_rate,
                COALESCE(ROUND(AVG(throughput_mbps)::numeric, 2), 0) AS avg_throughput_mbps,
                CASE 
                    WHEN COUNT(*) FILTER (WHERE risk_level = 'HIGH') > 0 THEN 'WARNING'
                    ELSE 'STABLE'
                END AS system_status,
                NOW() AS evaluated_at
            FROM stations;
        `;

        const result = await db.query(query);

        // Trả về cấu trúc JSON chuẩn mực cho Frontend Dashboard hiển thị
        return res.status(200).json({
            status: 'success',
            message: 'Phân tích chỉ số sức khỏe mạng viễn thông thành công',
            data: result.rows[0]
        });

    } catch (error) {
        // Bat loi ket noi database hoac loi truy van SQL
        console.error('[ANALYTICS ERROR getNetworkHealth]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn cơ sở dữ liệu khi phân tích sức khỏe mạng',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 2: TRUY VẤN CÁC TRẠM TRONG BÁN KÍNH KHÔNG GIAN POSTGIS (SPATIAL RADIUS)
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/nearby?lat=10.8018&lng=106.7114&radius=3000
 * Tham số truyền vào (Query Parameters):
 * - lat (Vĩ độ - Latitude): Tọa độ điểm trung tâm cần quét.
 * - lng (Kinh độ - Longitude): Tọa độ điểm trung tâm cần quét.
 * - radius (Bán kính tìm kiếm - mét): Mặc định là 3000m (3km) nếu không truyền.
 * Nghiệp vụ (Business Logic):
 * - Khi kỹ sư NOC phát hiện một điểm sự cố hoặc khu vực tổ chức sự kiện đông người,
 *   API này sẽ quét toàn bộ các trạm phát sóng xung quanh trong phạm vi bán kính chỉ định.
 * - Sử dụng hàm PostGIS ST_DWithin với kiểu dữ liệu Geography để tính khoảng cách hình cầu chính xác trên Trái Đất (WGS 84).
 * - Sắp xếp kết quả theo khoảng cách từ gần đến xa (distance_meters ASC).
 */
const getStationsNearby = async (req, res) => {
    try {
        const { lat, lng, radius = 3000 } = req.query;

        // Kiểm tra hợp lệ dữ liệu đầu vào (Input Validation)
        if (!lat || !lng) {
            return res.status(400).json({
                status: 'error',
                message: 'Vui lòng cung cấp đầy đủ tham số tọa độ: lat (vĩ độ) và lng (kinh độ)'
            });
        }

        const centerLat = parseFloat(lat);
        const centerLng = parseFloat(lng);
        const searchRadiusMeters = parseFloat(radius);

        if (isNaN(centerLat) || isNaN(centerLng) || isNaN(searchRadiusMeters)) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số lat, lng và radius phải là định dạng số hợp lệ'
            });
        }

        // Câu truy vấn không gian đặc thù PostGIS:
        // - ST_MakePoint(kinh độ, vĩ độ): Tạo điểm không gian theo chuẩn WGS 84 (EPSG 4326).
        // - ST_SetSRID(..., 4326): Gán hệ quy chiếu tọa độ địa lý thế giới.
        // - ST_DWithin(geom::geography, ..., bán kính): Kiểm tra trạm có nằm trong phạm vi mét chỉ định hay không.
        // - ST_Distance(..., ...): Tính chính xác khoảng cách từ tâm đến trạm tính bằng mét.
        const query = `
            SELECT 
                id,
                station_code,
                station_name,
                province,
                latitude,
                longitude,
                latency_ms,
                packet_loss_rate,
                throughput_mbps,
                risk_level,
                is_anomaly,
                ROUND(ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography)::numeric, 1) AS distance_meters
            FROM stations
            WHERE ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
            ORDER BY distance_meters ASC;
        `;

        const values = [centerLng, centerLat, searchRadiusMeters];
        const result = await db.query(query, values);

        return res.status(200).json({
            status: 'success',
            message: `Tìm thấy ${result.rowCount} trạm phát sóng trong bán kính ${searchRadiusMeters} mét`,
            center_point: {
                latitude: centerLat,
                longitude: centerLng
            },
            radius_meters: searchRadiusMeters,
            total_found: result.rowCount,
            data: result.rows
        });

    } catch (error) {
        console.error('[ANALYTICS ERROR getStationsNearby]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi tìm kiếm trạm lân cận',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 3: DỰ BÁO NGUY CƠ SUY GIẢM MẠNG QUA AI GATEWAY (FASTAPI INTEGRATION)
 * ==============================================================================
 * Tuyến đường (Route): POST /api/analytics/predict-risk
 * Tham số đầu vào (JSON Body):
 * - latency_ms: Độ trễ mạng (mili giây)
 * - packet_loss_rate: Tỷ lệ mất gói tin (%)
 * - jitter_ms: Độ dao động độ trễ (mili giây)
 * - throughput_mbps: Tốc độ truyền tải dữ liệu (Mbps)
 * Nghiệp vụ (Business Logic):
 * - Xác thực các tham số kỹ thuật đầu vào.
 * - Đóng vai trò API Gateway kết nối sang microservice ai-service (FastAPI cổng 8000).
 * - Nhận kết quả dự báo từ mô hình XGBoost: is_anomaly, risk_level, confidence.
 * - Bổ sung thông tin phân loại tiếng Việt và khuyến nghị kỹ thuật vận hành mạng (NOC).
 * - Tích hợp cơ chế dự phòng (Fallback Rule-based) khi dịch vụ AI tạm ngắt kết nối.
 */
const predictRisk = async (req, res) => {
    try {
        const { latency_ms, packet_loss_rate, jitter_ms, throughput_mbps } = req.body;

        // 1. Kiểm tra tính hợp lệ của dữ liệu đầu vào (Validation)
        if (
            latency_ms === undefined ||
            packet_loss_rate === undefined ||
            jitter_ms === undefined ||
            throughput_mbps === undefined
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Vui lòng cung cấp đầy đủ 4 chỉ số KPI: latency_ms, packet_loss_rate, jitter_ms, throughput_mbps'
            });
        }

        const latVal = parseFloat(latency_ms);
        const lossVal = parseFloat(packet_loss_rate);
        const jitterVal = parseFloat(jitter_ms);
        const tpVal = parseFloat(throughput_mbps);

        if (isNaN(latVal) || isNaN(lossVal) || isNaN(jitterVal) || isNaN(tpVal)) {
            return res.status(400).json({
                status: 'error',
                message: 'Tất cả các chỉ số KPI phải là định dạng số hợp lệ'
            });
        }

        if (latVal <= 0 || lossVal < 0 || lossVal > 100 || jitterVal < 0 || tpVal < 0) {
            return res.status(400).json({
                status: 'error',
                message: 'Chỉ số KPI nằm ngoài giới hạn cho phép (latency > 0, 0 <= packet_loss <= 100, jitter >= 0, throughput >= 0)'
            });
        }

        const payload = {
            latency_ms: latVal,
            packet_loss_rate: lossVal,
            jitter_ms: jitterVal,
            throughput_mbps: tpVal
        };

        const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        let aiResult = null;
        let dataSource = 'XGBoost_Model_FastAPI';

        try {
            // Thiết lập gọi API sang AI Service với thời gian chờ tối đa 3000ms
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);

            const aiResponse = await fetch(`${aiServiceUrl}/predict`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (aiResponse.ok) {
                aiResult = await aiResponse.json();
            } else {
                throw new Error(`AI Service trả về mã trạng thái ${aiResponse.status}`);
            }
        } catch (callError) {
            // Khi AI Service tạm thời ngoại tuyến, áp dụng luật suy luận dự phòng (Fallback Rule-based)
            dataSource = 'Fallback_Heuristic_Rule';
            const isHighRisk = lossVal >= 3.0 || latVal >= 60.0;
            const isMediumRisk = lossVal >= 1.0 || latVal >= 40.0;

            const fallbackLevel = isHighRisk ? 'HIGH' : (isMediumRisk ? 'MEDIUM' : 'LOW');
            const fallbackConfidence = isHighRisk ? 0.85 : (isMediumRisk ? 0.55 : 0.15);

            aiResult = {
                status: 'success',
                is_anomaly: isHighRisk,
                risk_level: fallbackLevel,
                confidence: fallbackConfidence
            };
        }

        // 2. Chuyển đổi nhãn tiếng Việt và khuyến nghị kỹ thuật NOC
        let riskLevelVn = 'An toàn';
        let recommendation = 'Chất lượng mạng ổn định, duy trì cấu hình hiện tại.';

        if (aiResult.risk_level === 'HIGH') {
            riskLevelVn = 'Nguy cơ suy giảm cao';
            recommendation = 'Ưu tiên kiểm tra phân bổ băng thông, giảm tải vô tuyến và kiểm tra đường truyền truyền dẫn.';
        } else if (aiResult.risk_level === 'MEDIUM') {
            riskLevelVn = 'Cần theo dõi';
            recommendation = 'Theo dõi các biến động KPI trong chu kỳ tiếp theo, chuẩn bị phương án điều chỉnh công suất phát.';
        }

        return res.status(200).json({
            status: 'success',
            message: 'Dự báo nguy cơ suy giảm chất lượng mạng thành công',
            data_source: dataSource,
            input_kpi: payload,
            prediction: {
                is_anomaly: aiResult.is_anomaly,
                risk_level: aiResult.risk_level,
                risk_level_vn: riskLevelVn,
                confidence: aiResult.confidence,
                confidence_percent: `${(aiResult.confidence * 100).toFixed(1)}%`,
                recommendation: recommendation
            },
            evaluated_at: new Date().toISOString()
        });

    } catch (error) {
        console.error('[ANALYTICS ERROR predictRisk]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Đã xảy ra lỗi trong quá trình dự báo nguy cơ mạng',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 4: DANH SÁCH TOP TRẠM NGUY CƠ CAO NHẤT CẦN XỬ LÝ KHẨN CẤP
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/top-risk?limit=5
 * Nghiệp vụ (Business Logic):
 * - Sắp xếp trạm phát sóng theo thứ tự ưu tiên xử lý sự cố mạng:
 *   1. Mức rủi ro: HIGH (ưu tiên 1), MEDIUM (ưu tiên 2), LOW (ưu tiên 3).
 *   2. Tỷ lệ mất gói tin (packet_loss_rate) giảm dần.
 *   3. Độ trễ (latency_ms) giảm dần.
 * - Phục vụ hiển thị trên bảng cảnh báo khẩn cấp (Emergency Alert Panel) của trung tâm điều hành NOC.
 */
const getTopRiskStations = async (req, res) => {
    try {
        const { limit = 5 } = req.query;
        const parsedLimit = parseInt(limit, 10);
        const safeLimit = (isNaN(parsedLimit) || parsedLimit <= 0) ? 5 : Math.min(parsedLimit, 50);

        const query = `
            SELECT 
                id,
                station_code,
                station_name,
                province,
                latitude,
                longitude,
                latency_ms,
                packet_loss_rate,
                jitter_ms,
                throughput_mbps,
                risk_level,
                is_anomaly,
                updated_at
            FROM stations
            ORDER BY 
                CASE 
                    WHEN risk_level = 'HIGH' THEN 1
                    WHEN risk_level = 'MEDIUM' THEN 2
                    ELSE 3
                END ASC,
                packet_loss_rate DESC,
                latency_ms DESC
            LIMIT $1;
        `;

        const result = await db.query(query, [safeLimit]);

        return res.status(200).json({
            status: 'success',
            message: `Lấy danh sách top ${result.rowCount} trạm viễn thông có nguy cơ cao nhất thành công`,
            total_returned: result.rowCount,
            data: result.rows
        });

    } catch (error) {
        console.error('[ANALYTICS ERROR getTopRiskStations]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn cơ sở dữ liệu khi lấy danh sách trạm nguy cơ cao',
            details: error.message
        });
    }
};

// Xuất các hàm điều khiển để router sử dụng
/**
 * ==============================================================================
 * CHỨC NĂNG 5: ĐÁNH GIÁ SỨC KHỎE MẠNG THEO MÔ HÌNH CELL 4G LTE CỦA VNPT NET
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/vnpt-cell-health
 * Nghiệp vụ (Business Logic):
 * - Tổng hợp toàn bộ các Cell từ bảng network_cells (mô hình 1 Trạm - 3 Cell).
 * - Phân tách rõ số lượng Cell bất thường theo 2 bộ phận nghiệp vụ VNPT NET:
 *   + A1_rule_vh (Nhóm Vận hành): Lỗi cssr, service_drop_all, Traffic down.
 *   + A1_rule_kt (Nhóm Kỹ thuật): Lỗi Traffic up hoặc suy giảm user_dl_avg_thput.
 * - Tính trung bình 4 chỉ số KPI trọng tâm: cssr, service_drop_all, traffic_gb, user_dl_avg_thput.
 * - Thống kê chi tiết số lượng Cell lỗi theo từng mã tỉnh (CTO, BTE, AGG).
 */
const getVnptCellHealth = async (req, res) => {
    try {
        const summaryQuery = `
            SELECT
                COUNT(*)::int AS total_cells,
                COUNT(DISTINCT node_name)::int AS total_nodes,
                COUNT(*) FILTER (WHERE a1_rule_group = 'NORMAL')::int AS normal_cells,
                COUNT(*) FILTER (WHERE a1_rule_group = 'A1_rule_vh')::int AS vh_alert_cells,
                COUNT(*) FILTER (WHERE a1_rule_group = 'A1_rule_kt')::int AS kt_alert_cells,
                COUNT(*) FILTER (WHERE is_anomaly = TRUE)::int AS total_anomaly_cells,
                COALESCE(ROUND(AVG(cssr)::numeric, 2), 0) AS avg_cssr,
                COALESCE(ROUND(AVG(service_drop_all)::numeric, 2), 0) AS avg_service_drop_all,
                COALESCE(ROUND(AVG(traffic_gb)::numeric, 2), 0) AS avg_traffic_gb,
                COALESCE(ROUND(AVG(user_dl_avg_thput)::numeric, 2), 0) AS avg_user_dl_thput
            FROM network_cells;
        `;

        const provinceQuery = `
            SELECT
                province_code,
                province,
                COUNT(*)::int AS total_cells,
                COUNT(*) FILTER (WHERE is_anomaly = TRUE)::int AS anomaly_cells,
                COUNT(*) FILTER (WHERE a1_rule_group = 'A1_rule_vh')::int AS vh_alert_cells,
                COUNT(*) FILTER (WHERE a1_rule_group = 'A1_rule_kt')::int AS kt_alert_cells
            FROM network_cells
            GROUP BY province_code, province
            ORDER BY anomaly_cells DESC, province_code ASC;
        `;

        const [summaryRes, provinceRes] = await Promise.all([
            db.query(summaryQuery),
            db.query(provinceQuery)
        ]);

        const summary = summaryRes.rows[0];
        const systemStatus = summary.total_anomaly_cells > 0 ? 'WARNING' : 'STABLE';

        return res.status(200).json({
            status: 'success',
            message: 'Phân tích sức khỏe Cell 4G LTE theo chuẩn VNPT NET thành công',
            data: {
                ...summary,
                system_status: systemStatus,
                by_province: provinceRes.rows,
                evaluated_at: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error('[ANALYTICS ERROR getVnptCellHealth]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn cơ sở dữ liệu khi phân tích sức khỏe Cell VNPT NET',
            details: error.message
        });
    }
};

/**
 * Hàm dùng chung: Đánh giá 5 luật Anomaly Tầng 1 theo quy chuẩn VNPT NET
 */
function evaluateVnptRules(trafficVal, cssrVal, dropVal, trafficPctVal, thputPctVal) {
    const triggeredAnomalies = [];

    // Anomaly 1: Chỉ số thiết lập cuộc gọi cssr (%) - Nhóm Vận hành
    const isAnomaly1 =
        (trafficVal > 5 && cssrVal < 95) ||
        (trafficVal >= 1 && trafficVal <= 5 && cssrVal < 95) ||
        (trafficVal >= 0.1 && trafficVal < 1 && cssrVal < 90) ||
        (trafficVal < 0.1 && cssrVal < 75);
    if (isAnomaly1) {
        triggeredAnomalies.push({ code: 'Anomaly1', kpi: 'cssr', group: 'A1_rule_vh' });
    }

    // Anomaly 2: Chỉ số rớt cuộc gọi service_drop_all (%) - Nhóm Vận hành
    const isAnomaly2 =
        (trafficVal > 5 && dropVal > 5) ||
        (trafficVal >= 1 && trafficVal <= 5 && dropVal > 5) ||
        (trafficVal >= 0.1 && trafficVal < 1 && dropVal > 10) ||
        (trafficVal < 0.1 && dropVal > 20);
    if (isAnomaly2) {
        triggeredAnomalies.push({ code: 'Anomaly2', kpi: 'service_drop_all', group: 'A1_rule_vh' });
    }

    // Anomaly 3: Lưu lượng suy giảm bất thường (Traffic down) - Nhóm Vận hành
    const isAnomaly3 =
        (trafficVal > 7 && trafficPctVal < 10) ||
        (trafficVal >= 3 && trafficVal <= 7 && trafficPctVal < 10) ||
        (trafficVal >= 1 && trafficVal < 3 && trafficPctVal < 5);
    if (isAnomaly3) {
        triggeredAnomalies.push({ code: 'Anomaly3', kpi: 'traffic_down', group: 'A1_rule_vh' });
    }

    // Anomaly 4: Lưu lượng tăng cao bất thường (Traffic up) - Nhóm Kỹ thuật
    const isAnomaly4 =
        (trafficVal > 3 && trafficPctVal > 450) ||
        (trafficVal >= 0.5 && trafficVal <= 3 && trafficPctVal > 450) ||
        (trafficVal < 0.5 && trafficPctVal > 1000);
    if (isAnomaly4) {
        triggeredAnomalies.push({ code: 'Anomaly4', kpi: 'traffic_up', group: 'A1_rule_kt' });
    }

    // Anomaly 5: Thông lượng tải xuống người dùng suy giảm - Nhóm Kỹ thuật
    const isAnomaly5 =
        (trafficVal > 10 && thputPctVal < 30) ||
        (trafficVal >= 5 && trafficVal <= 10 && thputPctVal < 30) ||
        (trafficVal >= 2 && trafficVal < 5 && thputPctVal < 20) ||
        (trafficVal >= 1 && trafficVal < 2 && thputPctVal < 10) ||
        (trafficVal < 1 && thputPctVal < 5);
    if (isAnomaly5) {
        triggeredAnomalies.push({ code: 'Anomaly5', kpi: 'user_dl_avg_thput', group: 'A1_rule_kt' });
    }

    const isAnomaly = triggeredAnomalies.length > 0;
    const hasVh = triggeredAnomalies.some((a) => a.group === 'A1_rule_vh');
    const hasKt = triggeredAnomalies.some((a) => a.group === 'A1_rule_kt');
    const a1RuleGroup = hasVh ? 'A1_rule_vh' : (hasKt ? 'A1_rule_kt' : 'NORMAL');

    return { isAnomaly, a1RuleGroup, triggeredAnomalies };
}

/**
 * ==============================================================================
 * CHỨC NĂNG 6: ĐÁNH GIÁ RULE-BASE TẦNG 1 CHO 1 CELL THEO QUY CHUẨN VNPT NET
 * ==============================================================================
 * Tuyến đường (Route): POST /api/analytics/evaluate-vnpt-cell
 */
const evaluateVnptCellRule = async (req, res) => {
    try {
        const {
            traffic_gb,
            cssr,
            service_drop_all,
            traffic_percent_hour = 100,
            user_dl_avg_thput_percent_hour = 100
        } = req.body;

        if (traffic_gb === undefined || cssr === undefined || service_drop_all === undefined) {
            return res.status(400).json({
                status: 'error',
                message: 'Vui lòng cung cấp đầy đủ các chỉ số bắt buộc: traffic_gb, cssr, service_drop_all'
            });
        }

        const trafficVal = parseFloat(traffic_gb);
        const cssrVal = parseFloat(cssr);
        const dropVal = parseFloat(service_drop_all);
        const trafficPctVal = parseFloat(traffic_percent_hour);
        const thputPctVal = parseFloat(user_dl_avg_thput_percent_hour);

        if (
            isNaN(trafficVal) || isNaN(cssrVal) || isNaN(dropVal) ||
            isNaN(trafficPctVal) || isNaN(thputPctVal) ||
            trafficVal < 0 || cssrVal < 0 || cssrVal > 100 || dropVal < 0 || dropVal > 100
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Giá trị KPI Cell không hợp lệ (traffic_gb >= 0, 0 <= cssr <= 100, 0 <= service_drop_all <= 100)'
            });
        }

        const { isAnomaly, a1RuleGroup, triggeredAnomalies } = evaluateVnptRules(
            trafficVal, cssrVal, dropVal, trafficPctVal, thputPctVal
        );

        return res.status(200).json({
            status: 'success',
            message: 'Đánh giá quy chuẩn KPI Cell VNPT NET thành công',
            data: {
                is_anomaly: isAnomaly,
                a1_rule_group: a1RuleGroup,
                severity: isAnomaly ? 'Cell_Critical' : 'Normal',
                triggered_anomalies: triggeredAnomalies,
                evaluated_at: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error('[ANALYTICS ERROR evaluateVnptCellRule]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi xử lý đánh giá quy chuẩn KPI Cell VNPT NET',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 7: TRUY XUẤT CHUỖI LỊCH SỬ KPI 12 GIỜ THEO CELL
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/cell-history/:cellName?hours=12
 */
const getCellHistory = async (req, res) => {
    try {
        const rawCellName = (req.params.cellName || '').trim();
        if (!rawCellName || rawCellName.length < 3 || rawCellName.length > 60) {
            return res.status(400).json({
                status: 'error',
                message: 'Mã Cell (cellName) không hợp lệ (từ 3 đến 60 ký tự)'
            });
        }

        const parsedHours = parseInt(req.query.hours || '12', 10);
        if (isNaN(parsedHours) || parsedHours <= 0 || parsedHours > 72) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số hours phải là số nguyên trong khoảng 1 đến 72'
            });
        }

        const query = `
            SELECT
                cell_name,
                sta_datetime,
                cssr,
                service_drop_all,
                traffic_gb,
                traffic_percent_hour,
                user_dl_avg_thput,
                user_dl_avg_thput_percent_hour,
                a1_rule_group,
                a4_flags,
                is_anomaly
            FROM cell_kpi_history
            WHERE cell_name = $1
            ORDER BY sta_datetime DESC
            LIMIT $2;
        `;

        const result = await db.query(query, [rawCellName, parsedHours]);
        const chronological = [...result.rows].reverse();

        return res.status(200).json({
            status: 'success',
            message: `Lấy lịch sử KPI ${chronological.length} giờ gần nhất cho Cell ${rawCellName} thành công`,
            cell_name: rawCellName,
            hours_requested: parsedHours,
            total_records: chronological.length,
            data: chronological
        });
    } catch (error) {
        console.error('[ANALYTICS ERROR getCellHistory]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn lịch sử KPI theo Cell',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 8: AI GATEWAY DỰ BÁO NGUY CƠ SUY GIẢM CELL VNPT (FASTAPI + FALLBACK)
 * ==============================================================================
 * Tuyến đường (Route): POST /api/analytics/predict-cell
 */
const predictCellRisk = async (req, res) => {
    try {
        const {
            cell_name = 'UNKNOWN_CELL',
            traffic_gb,
            cssr,
            service_drop_all,
            traffic_percent_hour = 100,
            user_dl_avg_thput = 40,
            user_dl_avg_thput_percent_hour = 100,
            history_12h = []
        } = req.body;

        if (traffic_gb === undefined || cssr === undefined || service_drop_all === undefined) {
            return res.status(400).json({
                status: 'error',
                message: 'Vui lòng cung cấp đầy đủ các chỉ số bắt buộc: traffic_gb, cssr, service_drop_all'
            });
        }

        const trafficVal = parseFloat(traffic_gb);
        const cssrVal = parseFloat(cssr);
        const dropVal = parseFloat(service_drop_all);
        const trafficPctVal = parseFloat(traffic_percent_hour);
        const thputVal = parseFloat(user_dl_avg_thput);
        const thputPctVal = parseFloat(user_dl_avg_thput_percent_hour);

        if (
            isNaN(trafficVal) || isNaN(cssrVal) || isNaN(dropVal) ||
            isNaN(trafficPctVal) || isNaN(thputVal) || isNaN(thputPctVal) ||
            trafficVal < 0 || cssrVal < 0 || cssrVal > 100 ||
            dropVal < 0 || dropVal > 100 || thputVal < 0
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Chỉ số KPI Cell không hợp lệ (traffic_gb >= 0, 0 <= cssr <= 100, 0 <= service_drop_all <= 100)'
            });
        }

        const payload = {
            cell_name: String(cell_name).trim() || 'UNKNOWN_CELL',
            traffic_gb: trafficVal,
            cssr: cssrVal,
            service_drop_all: dropVal,
            traffic_percent_hour: trafficPctVal,
            user_dl_avg_thput: thputVal,
            user_dl_avg_thput_percent_hour: thputPctVal,
            history_12h: Array.isArray(history_12h) ? history_12h : []
        };

        const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        let dataSource = 'VNPT_AI_Gateway_FastAPI';
        let aiResult = null;

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);

            const aiResponse = await fetch(`${aiServiceUrl}/predict/vnpt-cell`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal
            });

            clearTimeout(timeoutId);

            if (aiResponse.ok) {
                aiResult = await aiResponse.json();
            } else {
                throw new Error(`AI Service trả về mã trạng thái ${aiResponse.status}`);
            }
        } catch (callError) {
            dataSource = 'Fallback_VNPT_Rule_Engine';
            const { isAnomaly, a1RuleGroup, triggeredAnomalies } = evaluateVnptRules(
                trafficVal, cssrVal, dropVal, trafficPctVal, thputPctVal
            );
            const probability = isAnomaly
                ? Math.min(0.96, 0.72 + triggeredAnomalies.length * 0.08)
                : 0.12;
            aiResult = {
                is_anomaly: isAnomaly,
                a1_rule_group: a1RuleGroup,
                risk_probability: probability,
                risk_level: isAnomaly ? 'HIGH' : 'LOW',
                triggered_anomalies: triggeredAnomalies
            };
        }

        const group = aiResult.a1_rule_group || 'NORMAL';
        const probability = typeof aiResult.risk_probability === 'number'
            ? aiResult.risk_probability
            : (aiResult.is_anomaly ? 0.85 : 0.15);

        let department = 'Ổn định';
        let riskLevelVn = 'An toàn';
        let recommendation = 'Cell vận hành bình thường, tiếp tục giám sát chu kỳ theo giờ.';

        if (group === 'A1_rule_vh') {
            department = 'Phòng Vận hành';
            riskLevelVn = 'Nguy cơ suy giảm cao (Vận hành)';
            recommendation = 'Kiểm tra ngay tỷ lệ thiết lập cuộc gọi (CSSR), tỷ lệ rớt kết nối (Drop) và cảnh báo vùng phủ vô tuyến tại trạm.';
        } else if (group === 'A1_rule_kt') {
            department = 'Phòng Kỹ thuật';
            riskLevelVn = 'Nguy cơ suy giảm (Kỹ thuật)';
            recommendation = 'Kiểm tra nghẽn lưu lượng giờ cao điểm, suy giảm thông lượng người dùng (Throughput) và tối ưu tham số cân bằng tải.';
        }

        return res.status(200).json({
            status: 'success',
            message: 'Dự báo nguy cơ suy giảm Cell 4G LTE thành công',
            data_source: dataSource,
            cell_name: payload.cell_name,
            input_kpi: payload,
            prediction: {
                is_anomaly: Boolean(aiResult.is_anomaly),
                a1_rule_group: group,
                department,
                risk_level: aiResult.risk_level || (aiResult.is_anomaly ? 'HIGH' : 'LOW'),
                risk_level_vn: riskLevelVn,
                risk_probability: Number(probability.toFixed(4)),
                risk_percent: `${(probability * 100).toFixed(1)}%`,
                triggered_anomalies: aiResult.triggered_anomalies || [],
                recommendation
            },
            evaluated_at: new Date().toISOString()
        });
    } catch (error) {
        console.error('[ANALYTICS ERROR predictCellRisk]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Đã xảy ra lỗi khi dự báo nguy cơ suy giảm Cell',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * HÀM HỖ TRỢ NỘI BỘ: HỒI QUY TUYẾN TÍNH DỰ BÁO TIME-TO-BREACH (T+1H, T+3H)
 * ==============================================================================
 */
const getVnptBreachThresholds = (trafficGb) => {
    const t = Number(trafficGb) || 0;
    if (t >= 1) return { cssr: 95.0, service_drop_all: 5.0 };
    if (t >= 0.1) return { cssr: 90.0, service_drop_all: 10.0 };
    return { cssr: 75.0, service_drop_all: 20.0 };
};

const clampPercent = (val) => Number(Math.max(0, Math.min(100, val)).toFixed(2));

const fitLinearSeries = (points, key) => {
    const valid = points
        .map((row, idx) => ({
            t: row._hourOffset !== undefined ? row._hourOffset : idx,
            y: Number(row[key]),
            ts: row.sta_datetime
        }))
        .filter((pt) => Number.isFinite(pt.t) && Number.isFinite(pt.y));

    if (valid.length === 0) {
        return { slope: 0, current: 0, lastTs: new Date(), r2: 0, count: 0 };
    }
    if (valid.length < 2) {
        return {
            slope: 0,
            current: valid[valid.length - 1].y,
            lastTs: new Date(valid[valid.length - 1].ts || Date.now()),
            r2: 1,
            count: valid.length
        };
    }

    const n = valid.length;
    const meanT = valid.reduce((s, p) => s + p.t, 0) / n;
    const meanY = valid.reduce((s, p) => s + p.y, 0) / n;

    let num = 0;
    let den = 0;
    for (const p of valid) {
        const dt = p.t - meanT;
        num += dt * (p.y - meanY);
        den += dt * dt;
    }

    const slope = den > 1e-9 ? num / den : 0;
    const intercept = meanY - slope * meanT;
    const ssRes = valid.reduce((s, p) => s + (p.y - (intercept + slope * p.t)) ** 2, 0);
    const ssTot = valid.reduce((s, p) => s + (p.y - meanY) ** 2, 0);
    const r2 = ssTot === 0 ? (ssRes < 1e-9 ? 1 : 0) : Math.max(0, Math.min(1, 1 - ssRes / ssTot));

    const last = valid[n - 1];
    return {
        slope,
        current: last.y,
        lastTs: new Date(last.ts || Date.now()),
        r2: Number(r2.toFixed(4)),
        count: n
    };
};

const computeLinearTimeToBreachFallback = (historyRows, trafficGb) => {
    const baseMs = historyRows.length > 0 && historyRows[0].sta_datetime
        ? new Date(historyRows[0].sta_datetime).getTime()
        : Date.now();

    const withOffset = historyRows.map((row, idx) => {
        const ms = row.sta_datetime ? new Date(row.sta_datetime).getTime() : baseMs + idx * 3600000;
        const offset = Number.isFinite(ms) && Number.isFinite(baseMs) ? (ms - baseMs) / 3600000 : idx;
        return { ...row, _hourOffset: offset };
    });

    const thresholds = getVnptBreachThresholds(trafficGb);
    const cssrFit = fitLinearSeries(withOffset, 'cssr');
    const dropFit = fitLinearSeries(withOffset, 'service_drop_all');

    const t_plus_1h = {
        cssr: clampPercent(cssrFit.current + cssrFit.slope * 1),
        service_drop_all: clampPercent(dropFit.current + dropFit.slope * 1)
    };
    const t_plus_3h = {
        cssr: clampPercent(cssrFit.current + cssrFit.slope * 3),
        service_drop_all: clampPercent(dropFit.current + dropFit.slope * 3)
    };

    const candidates = [];
    if (cssrFit.count >= 3) {
        if (cssrFit.current < thresholds.cssr) {
            candidates.push({ hours_to_breach: 0, kpi: 'cssr', confidence: cssrFit.r2, lastTs: cssrFit.lastTs });
        } else if (cssrFit.slope < -1e-9) {
            const h = (thresholds.cssr - cssrFit.current) / cssrFit.slope;
            if (Number.isFinite(h) && h >= 0) {
                candidates.push({ hours_to_breach: Number(h.toFixed(2)), kpi: 'cssr', confidence: cssrFit.r2, lastTs: cssrFit.lastTs });
            }
        }
    }

    if (dropFit.count >= 3) {
        if (dropFit.current > thresholds.service_drop_all) {
            candidates.push({ hours_to_breach: 0, kpi: 'service_drop_all', confidence: dropFit.r2, lastTs: dropFit.lastTs });
        } else if (dropFit.slope > 1e-9) {
            const h = (thresholds.service_drop_all - dropFit.current) / dropFit.slope;
            if (Number.isFinite(h) && h >= 0) {
                candidates.push({ hours_to_breach: Number(h.toFixed(2)), kpi: 'service_drop_all', confidence: dropFit.r2, lastTs: dropFit.lastTs });
            }
        }
    }

    candidates.sort((a, b) => a.hours_to_breach - b.hours_to_breach);
    const winner = candidates[0] || null;
    const hoursToBreach = winner ? winner.hours_to_breach : null;
    const severity = hoursToBreach !== null && hoursToBreach <= 2
        ? 'CRITICAL'
        : (hoursToBreach !== null && hoursToBreach <= 6 ? 'WARNING' : 'SAFE');

    const breachAt = winner
        ? new Date(winner.lastTs.getTime() + winner.hours_to_breach * 3600000).toISOString()
        : null;

    return {
        hours_to_breach: hoursToBreach,
        kpi: winner ? winner.kpi : null,
        breach_at: breachAt,
        confidence: winner ? winner.confidence : Math.max(cssrFit.r2, dropFit.r2),
        severity,
        thresholds,
        t_plus_1h,
        t_plus_3h
    };
};

const buildFallbackSeries12h = (cellName) => {
    const now = Date.now();
    const isDegrading = /01|03|11|CRA|CTO/i.test(cellName);
    const series = [];
    for (let i = 11; i >= 0; i--) {
        const step = 11 - i;
        const staDatetime = new Date(now - i * 3600000).toISOString();
        const cssr = isDegrading
            ? Number((98.2 - step * 0.25).toFixed(2))
            : Number((98.8 + (step % 3) * 0.1).toFixed(2));
        const drop = isDegrading
            ? Number((1.4 + step * 0.28).toFixed(2))
            : Number((0.8 + (step % 2) * 0.05).toFixed(2));
        series.push({
            cell_name: cellName,
            sta_datetime: staDatetime,
            cssr,
            service_drop_all: drop,
            traffic_gb: 24.5
        });
    }
    return series;
};

/**
 * ==============================================================================
 * CHỨC NĂNG 9: DỰ BÁO TIME-TO-BREACH T+1H, T+3H & XU HƯỚNG 12H (TÍNH NĂNG #7)
 * ==============================================================================
 * Tuyến đường (Route): GET /api/analytics/time-to-breach/:cellName
 */
const getTimeToBreach = async (req, res) => {
    try {
        const rawCellName = (req.params.cellName || '').trim();
        if (!rawCellName || rawCellName.length < 3 || rawCellName.length > 60) {
            return res.status(400).json({
                status: 'error',
                message: 'Mã Cell (cellName) không hợp lệ (từ 3 đến 60 ký tự)'
            });
        }

        let historyRows = [];
        let historySource = 'PostgreSQL_cell_kpi_history';
        try {
            const query = `
                SELECT
                    cell_name,
                    sta_datetime,
                    cssr,
                    service_drop_all,
                    traffic_gb
                FROM cell_kpi_history
                WHERE cell_name = $1
                ORDER BY sta_datetime DESC
                LIMIT 12;
            `;
            const result = await db.query(query, [rawCellName]);
            historyRows = Array.isArray(result?.rows) ? [...result.rows].reverse() : [];
        } catch (dbErr) {
            historySource = 'Fallback_Seed_Series12h';
            historyRows = buildFallbackSeries12h(rawCellName);
        }

        if (historyRows.length === 0) {
            historySource = 'Fallback_Seed_Series12h';
            historyRows = buildFallbackSeries12h(rawCellName);
        }

        const latestTrafficGb = Number(historyRows[historyRows.length - 1]?.traffic_gb) || 10.0;
        const linearBaseline = computeLinearTimeToBreachFallback(historyRows, latestTrafficGb);

        const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        let dataSource = 'VNPT_TTB_FastAPI';
        let aiResult = null;

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            const aiResponse = await fetch(`${aiServiceUrl}/predict/time-to-breach`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    cell_name: rawCellName,
                    traffic_gb: latestTrafficGb,
                    history_12h: historyRows.map((r) => ({
                        sta_datetime: r.sta_datetime,
                        cssr: Number(r.cssr),
                        service_drop_all: Number(r.service_drop_all),
                        traffic_gb: Number(r.traffic_gb) || latestTrafficGb
                    }))
                }),
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            if (aiResponse.ok) {
                aiResult = await aiResponse.json();
            } else {
                throw new Error(`AI Service trả về mã trạng thái ${aiResponse.status}`);
            }
        } catch (callError) {
            dataSource = 'Fallback_Linear_Regression_Node';
            aiResult = linearBaseline;
        }

        const hoursToBreach = aiResult.hours_to_breach !== undefined
            ? aiResult.hours_to_breach
            : linearBaseline.hours_to_breach;
        const severity = aiResult.severity || (
            hoursToBreach !== null && hoursToBreach <= 2
                ? 'CRITICAL'
                : (hoursToBreach !== null && hoursToBreach <= 6 ? 'WARNING' : 'SAFE')
        );

        const series12h = historyRows.map((r) => ({
            sta_datetime: r.sta_datetime,
            cssr: Number(r.cssr),
            service_drop_all: Number(r.service_drop_all),
            traffic_gb: Number(r.traffic_gb) || latestTrafficGb
        }));

        return res.status(200).json({
            status: 'success',
            message: `Dự báo Time-to-Breach cho Cell ${rawCellName} thành công`,
            data_source: dataSource,
            history_source: historySource,
            data: {
                cell_name: rawCellName,
                hours_to_breach: hoursToBreach,
                kpi: aiResult.kpi !== undefined ? aiResult.kpi : linearBaseline.kpi,
                breach_at: aiResult.breach_at !== undefined ? aiResult.breach_at : linearBaseline.breach_at,
                confidence: aiResult.confidence !== undefined ? aiResult.confidence : linearBaseline.confidence,
                severity,
                thresholds: aiResult.thresholds || linearBaseline.thresholds,
                t_plus_1h: aiResult.t_plus_1h || linearBaseline.t_plus_1h,
                t_plus_3h: aiResult.t_plus_3h || linearBaseline.t_plus_3h,
                series_12h: series12h
            },
            evaluated_at: new Date().toISOString()
        });
    } catch (error) {
        console.error('[ANALYTICS ERROR getTimeToBreach]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Đã xảy ra lỗi khi dự báo Time-to-Breach cho Cell',
            details: error.message
        });
    }
};

// Xuất các hàm điều khiển để router sử dụng
module.exports = {
    getNetworkHealth,
    getStationsNearby,
    predictRisk,
    getTopRiskStations,
    getVnptCellHealth,
    evaluateVnptCellRule,
    getCellHistory,
    predictCellRisk,
    getTimeToBreach
};
