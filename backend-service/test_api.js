// ==============================================================================
// TẬP LỆNH KIỂM THỬ TỰ ĐỘNG (AUTOMATED TEST SUITE) CHO BACKEND SERVICE
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Core Developer)
// ==============================================================================

const http = require('http');
const app = require('./server');

const TEST_PORT = 5055;
let server;

// Hàm gửi request HTTP tiện ích phục vụ kiểm thử
function sendRequest(options, postData = null) {
    return new Promise((resolve, reject) => {
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => {
                data += chunk;
            });
            res.on('end', () => {
                let parsed = null;
                try {
                    parsed = JSON.parse(data);
                } catch {
                    parsed = data;
                }
                resolve({ statusCode: res.statusCode, body: parsed });
            });
        });

        req.on('error', (err) => {
            reject(err);
        });

        if (postData) {
            req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
        }
        req.end();
    });
}

async function runTests() {
    console.log('[BAT DAU KIEM THU TU DONG BACKEND API]');
    console.log('----------------------------------------------------');

    let totalTests = 0;
    let passedTests = 0;

    function assert(condition, testName) {
        totalTests++;
        if (condition) {
            passedTests++;
            console.log(`[PASS] Test ${totalTests}: ${testName}`);
        } else {
            console.error(`[FAIL] Test ${totalTests}: ${testName}`);
        }
    }

    // Khởi động server test trên cổng riêng
    server = app.listen(TEST_PORT);

    try {
        // Test 1: Kiểm tra route Health Check
        const res1 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/health',
            method: 'GET'
        });
        assert(res1.statusCode === 200 && res1.body.status === 'success', 'GET /api/health tra ve status 200 va success');

        // Test 2: Dự báo rủi ro an toàn (KPI binh thuong)
        const normalKpi = {
            latency_ms: 18.5,
            packet_loss_rate: 0.2,
            jitter_ms: 2.1,
            throughput_mbps: 115.0
        };
        const res2 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-risk',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, normalKpi);
        assert(
            res2.statusCode === 200 &&
            res2.body.status === 'success' &&
            res2.body.prediction.risk_level === 'LOW',
            'POST /api/analytics/predict-risk voi KPI tot du bao muc LOW (An toan)'
        );

        // Test 3: Dự báo rủi ro cao (KPI suy giam nang)
        const highRiskKpi = {
            latency_ms: 85.0,
            packet_loss_rate: 6.5,
            jitter_ms: 19.2,
            throughput_mbps: 14.0
        };
        const res3 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-risk',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, highRiskKpi);
        assert(
            res3.statusCode === 200 &&
            res3.body.status === 'success' &&
            res3.body.prediction.is_anomaly === true &&
            res3.body.prediction.risk_level === 'HIGH',
            'POST /api/analytics/predict-risk voi KPI kem du bao muc HIGH (Nguy co suy giam cao)'
        );

        // Test 4: Kiểm tra bắt lỗi khi thiếu chỉ số KPI đầu vào
        const missingKpi = {
            latency_ms: 25.0
        };
        const res4 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-risk',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, missingKpi);
        assert(
            res4.statusCode === 400 &&
            res4.body.status === 'error',
            'POST /api/analytics/predict-risk bat loi 400 khi thieu tham so KPI'
        );

        // Test 5: Kiểm tra bắt lỗi khi giá trị KPI ngoài phạm vi hợp lệ
        const invalidKpi = {
            latency_ms: -10,
            packet_loss_rate: 150,
            jitter_ms: -2,
            throughput_mbps: -50
        };
        const res5 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-risk',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, invalidKpi);
        assert(
            res5.statusCode === 400 &&
            res5.body.status === 'error',
            'POST /api/analytics/predict-risk bat loi 400 khi gia tri KPI ngoai bien cho phep'
        );

        // Test 6: Kiểm tra xác thực tham số tọa độ nearby
        const res6 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/nearby',
            method: 'GET'
        });
        assert(
            res6.statusCode === 400 &&
            res6.body.status === 'error',
            'GET /api/analytics/nearby bat loi 400 khi thieu lat va lng'
        );

        // Test 7: Danh gia KPI Cell VNPT NET - Nhom Van hanh (A1_rule_vh) khi cssr < 95% va drop > 5%
        const res7 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/evaluate-vnpt-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { traffic_gb: 6.2, cssr: 91.2, service_drop_all: 6.4 });
        assert(
            res7.statusCode === 200 &&
            res7.body.data.is_anomaly === true &&
            res7.body.data.a1_rule_group === 'A1_rule_vh',
            'POST /api/analytics/evaluate-vnpt-cell phat hien dung loi A1_rule_vh (Van hanh)'
        );

        // Test 8: Danh gia KPI Cell VNPT NET - Nhom Ky thuat (A1_rule_kt) khi Traffic tang > 450%
        const res8 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/evaluate-vnpt-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { traffic_gb: 4.0, cssr: 98.5, service_drop_all: 1.0, traffic_percent_hour: 520 });
        assert(
            res8.statusCode === 200 &&
            res8.body.data.is_anomaly === true &&
            res8.body.data.a1_rule_group === 'A1_rule_kt',
            'POST /api/analytics/evaluate-vnpt-cell phat hien dung loi A1_rule_kt (Ky thuat)'
        );

        // Test 9: Bat loi 400 khi thieu tham so VNPT Cell
        const res9 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/evaluate-vnpt-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { traffic_gb: 4.0 });
        assert(
            res9.statusCode === 400 &&
            res9.body.status === 'error',
            'POST /api/analytics/evaluate-vnpt-cell bat loi 400 khi thieu cssr va service_drop_all'
        );

        // Test 10: Kiem tra bat loi 400 khi cellName qua ngan (< 3 ky tu)
        const res10 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/cell-history/AB',
            method: 'GET'
        });
        assert(
            res10.statusCode === 400 &&
            res10.body.status === 'error',
            'GET /api/analytics/cell-history/:cellName bat loi 400 khi cellName khong hop le'
        );

        // Test 11: Kiem tra bat loi 400 khi tham so hours vuot nguong 72
        const res11 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/cell-history/SIM-01-11-SMA?hours=200',
            method: 'GET'
        });
        assert(
            res11.statusCode === 400 &&
            res11.body.status === 'error',
            'GET /api/analytics/cell-history/:cellName bat loi 400 khi hours > 72'
        );

        // Test 12: Du bao Cell binh thuong qua AI Gateway (POST /api/analytics/predict-cell)
        const res12 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { cell_name: 'SIM-01-13-SMA', traffic_gb: 3.6, cssr: 99.4, service_drop_all: 0.4 });
        assert(
            res12.statusCode === 200 &&
            res12.body.prediction.is_anomaly === false &&
            res12.body.prediction.a1_rule_group === 'NORMAL',
            'POST /api/analytics/predict-cell voi KPI on dinh tra ve NORMAL'
        );

        // Test 13: Du bao Cell suy giam nhom Van hanh (A1_rule_vh)
        const res13 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { cell_name: 'SIM-01-11-SMA', traffic_gb: 5.8, cssr: 90.8, service_drop_all: 6.7 });
        assert(
            res13.statusCode === 200 &&
            res13.body.prediction.is_anomaly === true &&
            res13.body.prediction.a1_rule_group === 'A1_rule_vh' &&
            res13.body.prediction.department === 'Phòng Vận hành',
            'POST /api/analytics/predict-cell phat hien dung A1_rule_vh (Phong Van hanh)'
        );

        // Test 14: Du bao Cell suy giam nhom Ky thuat (A1_rule_kt)
        const res14 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { cell_name: 'SIM-02-12-CTO', traffic_gb: 4.4, cssr: 98.0, service_drop_all: 1.3, traffic_percent_hour: 480 });
        assert(
            res14.statusCode === 200 &&
            res14.body.prediction.is_anomaly === true &&
            res14.body.prediction.a1_rule_group === 'A1_rule_kt' &&
            res14.body.prediction.department === 'Phòng Kỹ thuật',
            'POST /api/analytics/predict-cell phat hien dung A1_rule_kt (Phong Ky thuat)'
        );

        // Test 15: Bat loi 400 khi thieu tham so predict-cell
        const res15 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/predict-cell',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, { cell_name: 'SIM-01-11-SMA' });
        assert(
            res15.statusCode === 400 &&
            res15.body.status === 'error',
            'POST /api/analytics/predict-cell bat loi 400 khi thieu chi so KPI bat buoc'
        );

        // Test 16: Xep hang uu tien thiet hai thue bao P1/P2/P3 (GET /api/priority/ranking)
        const res16 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/priority/ranking',
            method: 'GET'
        });
        assert(
            res16.statusCode === 200 &&
            res16.body.status === 'success' &&
            Array.isArray(res16.body.data) &&
            res16.body.data.length === 15 &&
            res16.body.summary.p1_count >= 1 &&
            res16.body.data[0].priority_score >= res16.body.data[res16.body.data.length - 1].priority_score &&
            ['P1', 'P2', 'P3'].includes(res16.body.data[0].priority_tier),
            'GET /api/priority/ranking xep hang dung 15 Cell suy giam theo diem uu tien P1/P2/P3 giam dan'
        );

        // Test 17: Loc bang xep hang uu tien theo tinh HCM va tier P1
        const res17 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/priority/ranking?province=HCM&tier=P1',
            method: 'GET'
        });
        assert(
            res17.statusCode === 200 &&
            res17.body.status === 'success' &&
            res17.body.data.length >= 1 &&
            res17.body.data.every((item) => item.province_code === 'HCM' && item.priority_tier === 'P1'),
            'GET /api/priority/ranking?province=HCM&tier=P1 loc dung cac Cell khan cap tai TP.HCM'
        );

        // Test 18: Bat loi 400 khi tham so tier khong hop le
        const res18 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/priority/ranking?tier=P9',
            method: 'GET'
        });
        assert(
            res18.statusCode === 400 &&
            res18.body.status === 'error',
            'GET /api/priority/ranking bat loi 400 khi tham so tier ngoai P1/P2/P3'
        );

        // Test 19: Bat loi 400 khi tham so limit vuot nguong cho phep
        const res19 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/priority/ranking?limit=500',
            method: 'GET'
        });
        assert(
            res19.statusCode === 400 &&
            res19.body.status === 'error',
            'GET /api/priority/ranking bat loi 400 khi limit > 100'
        );

        // ======================================================================
        // KIỂM THỬ MODULE CÂY CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL
        // Phụ trách: Võ Anh Thao - Backend Developer
        // ======================================================================

        // Sử dụng dữ liệu giả lập để kiểm thử độc lập 3 nhánh chẩn đoán.
        // Không INSERT, UPDATE hoặc DELETE dữ liệu trong PostgreSQL.
        const diagnosisDb = require('./config/dbConfig');
        const originalQuery = diagnosisDb.query;

        // Hàm tạo dữ liệu KPI giả lập của một Cell thuộc cùng trạm
        const createDiagnosisCell = (
            cellId,
            isAnomaly,
            flags = [],
            dropRate = 0.5
        ) => ({
            cell_name: `TEST-DIAG-${cellId}`,
            node_name: 'TEST-DIAG',
            enodeb_id: 999001,
            cell_id: cellId,
            province_code: 'CTO',
            cssr: isAnomaly ? 91.2 : 99.5,
            service_drop_all: dropRate,
            traffic_gb: 6.2,
            a1_rule_group: isAnomaly ? 'A1_rule_vh' : 'NORMAL',
            a4_flags: flags,
            is_anomaly: isAnomaly,
            sta_datetime: '2026-12-06T08:00:00.000Z',
            kpi_hour: '2026-12-06 08:00:00'
        });

        // Hàm gửi yêu cầu kiểm thử API Diagnosis với dữ liệu giả lập
        const requestDiagnosis = async (cells) => {
            diagnosisDb.query = async (sql, params) => {
                // Chỉ thay thế truy vấn dữ liệu của API chẩn đoán
                if (
                    sql.includes('WITH target_cell AS') &&
                    params &&
                    params[0] === 'TEST-DIAG-11'
                ) {
                    return {
                        rowCount: cells.length,
                        rows: cells
                    };
                }

                // Các truy vấn khác vẫn sử dụng kết nối database ban đầu
                return originalQuery(sql, params);
            };

            try {
                return await sendRequest({
                    hostname: 'localhost',
                    port: TEST_PORT,
                    path: '/api/diagnosis/TEST-DIAG-11',
                    method: 'GET'
                });
            } finally {
                // Khôi phục kết nối database sau mỗi lần kiểm thử
                diagnosisDb.query = originalQuery;
            }
        };

        // Test 20: Chỉ một Cell cùng trạm lỗi RRC
        // Kỳ vọng: Nghi lỗi hướng ăng-ten, đề xuất đi hiện trường
        const res20 = await requestDiagnosis([
            createDiagnosisCell(
                11,
                true,
                ['A4_rrcfailure']
            ),
            createDiagnosisCell(12, false),
            createDiagnosisCell(13, false)
        ]);

        assert(
            res20.statusCode === 200 &&
            res20.body.status === 'success' &&
            res20.body.data.diagnosis === 'RRC' &&
            res20.body.data.total_cells === 3 &&
            res20.body.data.affected_cells === 1 &&
            res20.body.data.department === 'Phòng Vận hành' &&
            res20.body.data.recommendation === 'Đi hiện trường',
            'GET /api/diagnosis/:cellName chan doan dung loi RRC khi chi mot Cell bi loi'
        );

        // Test 21: Cả 3 Cell cùng trạm bị lỗi báo hiệu S1
        // Kỳ vọng: Nghi lỗi truyền dẫn chung của trạm
        const res21 = await requestDiagnosis([
            createDiagnosisCell(
                11,
                true,
                ['A4_s1signallingfailure']
            ),
            createDiagnosisCell(
                12,
                true,
                ['A4_s1signallingfailure']
            ),
            createDiagnosisCell(
                13,
                true,
                ['A4_s1signallingfailure']
            )
        ]);

        assert(
            res21.statusCode === 200 &&
            res21.body.status === 'success' &&
            res21.body.data.diagnosis === 'S1' &&
            res21.body.data.total_cells === 3 &&
            res21.body.data.affected_cells === 3 &&
            res21.body.data.department === 'Phòng Vận hành' &&
            res21.body.data.recommendation === 'Đi hiện trường',
            'GET /api/diagnosis/:cellName chan doan dung loi S1 khi ca 3 Cell cung tram bi loi'
        );

        // Test 22: Cell có tỷ lệ rớt kết nối cao và cờ E-RAB bất thường
        // Kỳ vọng: Chẩn đoán E-RAB và đề xuất kiểm tra từ xa trước
        const res22 = await requestDiagnosis([
            createDiagnosisCell(
                11,
                true,
                ['A4_erabrelabnormal'],
                8.2
            ),
            createDiagnosisCell(12, false),
            createDiagnosisCell(13, false)
        ]);

        assert(
            res22.statusCode === 200 &&
            res22.body.status === 'success' &&
            res22.body.data.diagnosis === 'E-RAB' &&
            res22.body.data.kpi.service_drop_all === 8.2 &&
            res22.body.data.department === 'Phòng Vận hành' &&
            res22.body.data.recommendation === 'Fix từ xa',
            'GET /api/diagnosis/:cellName chan doan dung loi E-RAB khi ty le rot ket noi cao'
        );
        
        // ======================================================================
        // KIỂM THỬ PHÁC ĐỒ XỬ LÝ VÀ GPS GOOGLE MAPS (TÍNH NĂNG #2a - TUẦN 7)
        // Phụ trách: Võ Anh Thao - Backend Developer
        // ======================================================================

        // Kiểm tra phác đồ có từ 3 đến 4 bước xử lý hợp lệ
        const isValidPlaybook = (steps) =>
            Array.isArray(steps) &&
            steps.length >= 3 &&
            steps.length <= 4 &&
            steps.every(
                (step) =>
                    typeof step === 'string' &&
                    step.trim().length > 0
            );

        // Test #2a.1: Kiểm tra phác đồ xử lý lỗi RRC
        // Kỳ vọng: Đi hiện trường, có các bước xử lý và thời gian 60 phút
        assert(
            res20.statusCode === 200 &&
            res20.body.data?.action_mode === 'FIELD_DISPATCH' &&
            isValidPlaybook(res20.body.data?.playbook_steps) &&
            res20.body.data?.estimated_minutes === 60,
            'Diagnosis tra ve phac do xu ly loi RRC hop le'
        );

        // Test #2a.2: Kiểm tra phác đồ xử lý lỗi S1
        // Kỳ vọng: Đi hiện trường và thời gian xử lý 90 phút
        assert(
            res21.statusCode === 200 &&
            res21.body.data?.action_mode === 'FIELD_DISPATCH' &&
            isValidPlaybook(res21.body.data?.playbook_steps) &&
            res21.body.data?.estimated_minutes === 90,
            'Diagnosis tra ve phac do xu ly loi S1 hop le'
        );

        // Test #2a.3: Kiểm tra phác đồ xử lý lỗi E-RAB
        // Kỳ vọng: Fix từ xa và thời gian xử lý 30 phút
        assert(
            res22.statusCode === 200 &&
            res22.body.data?.action_mode === 'REMOTE_FIX' &&
            isValidPlaybook(res22.body.data?.playbook_steps) &&
            res22.body.data?.estimated_minutes === 30,
            'Diagnosis tra ve phac do xu ly loi E-RAB hop le'
        );

        // Test #2a.4: Kiểm tra liên kết chỉ đường Google Maps
        // Sử dụng tọa độ giả lập của Cell cần chẩn đoán
        const resGoogleMaps = await requestDiagnosis([
            {
                ...createDiagnosisCell(11, true, ['A4_rrcfailure']),
                latitude: '10.045',
                longitude: '105.746'
            },
            createDiagnosisCell(12, false),
            createDiagnosisCell(13, false)
        ]);

        assert(
            resGoogleMaps.statusCode === 200 &&
            resGoogleMaps.body.data?.google_maps_url ===
                'https://www.google.com/maps/dir/?api=1&destination=10.045,105.746',
            'Diagnosis tao dung lien ket chi duong Google Maps'
        );

        // Test #2a.5: Kiểm tra tọa độ GPS thiếu hoặc không hợp lệ
        // Kỳ vọng: Không tạo đường dẫn Google Maps sai
        const resInvalidGPS = await requestDiagnosis([
            {
                ...createDiagnosisCell(11, true, ['A4_rrcfailure']),
                latitude: 100,
                longitude: 200
            },
            createDiagnosisCell(12, false),
            createDiagnosisCell(13, false)
        ]);

        assert(
            resInvalidGPS.statusCode === 200 &&
            resInvalidGPS.body.data?.google_maps_url === null &&
            res20.body.data?.google_maps_url === null,
            'Diagnosis xu ly an toan khi toa do GPS thieu hoac khong hop le'
        );

        // Test #2a.6: Kiểm tra trường hợp Cell bình thường
        // Kỳ vọng: Không đề xuất phác đồ khi chưa xác định nguyên nhân lỗi
        const resPlaybookNone = await requestDiagnosis([
            createDiagnosisCell(11, false),
            createDiagnosisCell(12, false),
            createDiagnosisCell(13, false)
        ]);

        assert(
            resPlaybookNone.statusCode === 200 &&
            resPlaybookNone.body.data?.diagnosis === 'NONE' &&
            resPlaybookNone.body.data?.action_mode === null &&
            Array.isArray(resPlaybookNone.body.data?.playbook_steps) &&
            resPlaybookNone.body.data.playbook_steps.length === 0 &&
            resPlaybookNone.body.data?.estimated_minutes === null,
            'Diagnosis khong de xuat phac do khi Cell binh thuong'
        );


        // ======================================================================
        // KIỂM THỬ MODULE QUẠT PHỦ SÓNG 3 CÁNH ĐỊNH HƯỚNG (TÍNH NĂNG #6 - SECTORS)
        // Phụ trách: Đỗ Ngọc Lân (Full-stack API Không gian - PostGIS)
        // ======================================================================

        // Test 23: Lấy toàn bộ GeoJSON đa giác quạt phủ sóng 33 Cell (bán kính 500m)
        const res23 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/sectors',
            method: 'GET'
        });
        const sectorFeatures = res23.body?.data?.features || [];
        const firstSector = sectorFeatures[0];
        const firstRing = firstSector?.geometry?.coordinates?.[0] || [];
        const isClosedPolygon =
            firstSector?.geometry?.type === 'Polygon' &&
            firstRing.length >= 14 &&
            firstRing[0][0] === firstRing[firstRing.length - 1][0] &&
            firstRing[0][1] === firstRing[firstRing.length - 1][1];
        const hasRequiredSectorProps =
            firstSector?.properties &&
            typeof firstSector.properties.cell_name === 'string' &&
            typeof firstSector.properties.azimuth_deg === 'number' &&
            typeof firstSector.properties.a1_rule_group === 'string' &&
            typeof firstSector.properties.cqi_bad_ratio === 'number' &&
            typeof firstSector.properties.coverage_issue === 'string';

        assert(
            res23.statusCode === 200 &&
            res23.body.status === 'success' &&
            res23.body.data?.type === 'FeatureCollection' &&
            sectorFeatures.length === 33 &&
            res23.body.sector_params?.radius_meters === 500 &&
            isClosedPolygon &&
            hasRequiredSectorProps,
            'GET /api/spatial/sectors tra ve FeatureCollection 33 da giac Polygon khep kin va du 5 thuoc tinh bat buoc'
        );

        // Test 24: Lọc quạt phủ sóng theo tỉnh Cần Thơ (?province=CTO)
        const res24 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/sectors?province=CTO',
            method: 'GET'
        });
        const ctoSectors = res24.body?.data?.features || [];
        assert(
            res24.statusCode === 200 &&
            res24.body.status === 'success' &&
            ctoSectors.length === 9 &&
            ctoSectors.every((f) => f.properties.province_code === 'CTO') &&
            ctoSectors.some((f) => f.properties.coverage_issue === 'COVERAGE_HOLE'),
            'GET /api/spatial/sectors?province=CTO loc dung 9 Cell Can Tho kem nhan COVERAGE_HOLE'
        );

        // Test 25: Lọc quạt phủ sóng kết hợp tỉnh Bến Tre và nhãn nghẽn tải CONGESTION
        const res25 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/sectors?province=BTE&coverage_issue=CONGESTION',
            method: 'GET'
        });
        const bteCongestion = res25.body?.data?.features || [];
        assert(
            res25.statusCode === 200 &&
            res25.body.status === 'success' &&
            bteCongestion.length === 3 &&
            bteCongestion.every(
                (f) => f.properties.province_code === 'BTE' && f.properties.coverage_issue === 'CONGESTION'
            ),
            'GET /api/spatial/sectors?province=BTE&coverage_issue=CONGESTION loc dung 3 Cell nghen tai Ben Tre'
        );

        // Test 26: Bắt lỗi HTTP 400 khi tham số radius <= 0 hoặc coverage_issue không hợp lệ
        const res26a = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/sectors?radius=-100',
            method: 'GET'
        });
        const res26b = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/sectors?coverage_issue=UNKNOWN_TYPE',
            method: 'GET'
        });
        assert(
            res26a.statusCode === 400 &&
            res26a.body.status === 'error' &&
            res26b.statusCode === 400 &&
            res26b.body.status === 'error',
            'GET /api/spatial/sectors bat loi 400 khi radius <= 0 hoac coverage_issue khong hop le'
        );

        // ======================================================================
        // KIỂM THỬ MODULE HIỆU ỨNG DOMINO LAN TRUYỀN NGHẼN SÓNG (TÍNH NĂNG #1 - TUẦN 7)
        // Phụ trách: Đỗ Ngọc Lân (Full-stack API Không gian - PostGIS)
        // ======================================================================

        // Test #1.1: Phân tích toàn mạng luồng Domino trong bán kính 3000m (fallback 33 Cell)
        const resDominoAll = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?radius=3000',
            method: 'GET'
        });
        const dominoFlows = resDominoAll.body?.flows || [];
        const dominoFeatures = resDominoAll.body?.data?.features || [];
        const validDominoSchema =
            dominoFlows.length > 0 &&
            dominoFlows.length === dominoFeatures.length &&
            dominoFlows.every(
                (f) =>
                    typeof f.source_cell === 'string' &&
                    typeof f.target_cell === 'string' &&
                    typeof f.impact_score === 'number' &&
                    f.impact_score >= 0 &&
                    f.impact_score <= 1 &&
                    typeof f.predicted_load_delta_pct === 'number' &&
                    f.predicted_load_delta_pct > 0 &&
                    typeof f.source_lat === 'number' &&
                    typeof f.source_lng === 'number' &&
                    typeof f.target_lat === 'number' &&
                    typeof f.target_lng === 'number' &&
                    typeof f.distance_m === 'number' &&
                    f.distance_m <= 3000 &&
                    f.geometry?.type === 'LineString' &&
                    Array.isArray(f.geometry?.coordinates) &&
                    f.geometry.coordinates.length === 2
            );
        const sortedDominoByImpact = dominoFlows.every(
            (f, idx) => idx === 0 || dominoFlows[idx - 1].impact_score >= f.impact_score
        );

        assert(
            resDominoAll.statusCode === 200 &&
            resDominoAll.body.status === 'success' &&
            resDominoAll.body.data?.type === 'FeatureCollection' &&
            dominoFlows.length === 7 &&
            validDominoSchema &&
            sortedDominoByImpact,
            'GET /api/spatial/domino?radius=3000 tra ve 7 luong Domino GeoJSON LineString voi impact_score 0..1 va predicted_load_delta_pct hop le'
        );

        // Test #1.2: Lọc luồng Domino tại TP.HCM (?province=HCM&radius=3000)
        const resDominoHcm = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?province=HCM&radius=3000',
            method: 'GET'
        });
        const hcmFlows = resDominoHcm.body?.flows || [];
        assert(
            resDominoHcm.statusCode === 200 &&
            resDominoHcm.body.status === 'success' &&
            hcmFlows.length === 1 &&
            hcmFlows[0].source_cell === 'SIM-07-12-HCM' &&
            hcmFlows[0].target_cell === 'SIM-08-13-HCM' &&
            hcmFlows[0].impact_score >= 0.75 &&
            hcmFlows[0].impact_level === 'HIGH' &&
            hcmFlows[0].impact_color === '#ff3b5c',
            'GET /api/spatial/domino?province=HCM&radius=3000 phat hien dung luong Domino HIGH tu SIM-07-12-HCM sang SIM-08-13-HCM'
        );

        // Test #1.3: Lọc luồng Domino tại Cần Thơ (?province=CTO&radius=3000)
        const resDominoCto = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?province=CTO&radius=3000',
            method: 'GET'
        });
        const ctoFlows = resDominoCto.body?.flows || [];
        assert(
            resDominoCto.statusCode === 200 &&
            resDominoCto.body.status === 'success' &&
            ctoFlows.length === 2 &&
            ctoFlows.every((f) => f.source_province_code === 'CTO' && f.distance_m <= 1100),
            'GET /api/spatial/domino?province=CTO&radius=3000 loc dung 2 luong Domino doi dien tai Can Tho'
        );

        // Test #1.4: Bắt lỗi HTTP 400 khi radius, max_angle_diff hoặc min_impact không hợp lệ
        const resDominoBadRadius = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?radius=-500',
            method: 'GET'
        });
        const resDominoBadAngle = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?max_angle_diff=250',
            method: 'GET'
        });
        const resDominoBadImpact = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/domino?min_impact=1.5',
            method: 'GET'
        });
        assert(
            resDominoBadRadius.statusCode === 400 &&
            resDominoBadRadius.body.status === 'error' &&
            resDominoBadAngle.statusCode === 400 &&
            resDominoBadAngle.body.status === 'error' &&
            resDominoBadImpact.statusCode === 400 &&
            resDominoBadImpact.body.status === 'error',
            'GET /api/spatial/domino bat loi 400 khi radius, max_angle_diff hoac min_impact khong hop le'
        );

        // ======================================================================
        // KIỂM THỬ MODULE SON SAN TẢI BEFORE VS AFTER (TÍNH NĂNG #9 - TUẦN 8)
        // Phụ trách: Đỗ Ngọc Lân (Full-stack API Không gian - PostGIS)
        // ======================================================================

        // Test #9.1: Lập phương án SON cho Cell nghẽn TP.HCM (SIM-08-12-HCM -> SIM-07-13-HCM)
        const resSonHcm = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/SIM-08-12-HCM',
            method: 'GET'
        });
        const sonHcmData = resSonHcm.body?.data || {};
        assert(
            resSonHcm.statusCode === 200 &&
            resSonHcm.body.status === 'success' &&
            sonHcmData.recommended_target_cell === 'SIM-07-13-HCM' &&
            sonHcmData.offload_pct >= 10 &&
            sonHcmData.offload_pct <= 30 &&
            sonHcmData.before &&
            sonHcmData.after &&
            sonHcmData.after.source_load_pct < sonHcmData.before.source_load_pct &&
            sonHcmData.after.source_cssr > sonHcmData.before.source_cssr &&
            sonHcmData.after.target_load_pct <= 75 &&
            Array.isArray(sonHcmData.positions) &&
            sonHcmData.positions.length === 2 &&
            Array.isArray(resSonHcm.body.positions) &&
            resSonHcm.body.positions.length === 2 &&
            sonHcmData.geojson?.features?.length === 1,
            'GET /api/spatial/son-plan/SIM-08-12-HCM de xuat dung SIM-07-13-HCM kem Before vs After va positions hop le'
        );

        // Test #9.2: Lập phương án SON cho cặp Cần Thơ (SIM-02-12-CTO -> SIM-01-13-SMA, tải < 50%, <= 3000m)
        const resSonCto = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/SIM-02-12-CTO?radius=3000&max_load=50',
            method: 'GET'
        });
        const sonCtoData = resSonCto.body?.data || {};
        assert(
            resSonCto.statusCode === 200 &&
            resSonCto.body.status === 'success' &&
            sonCtoData.recommended_target_cell === 'SIM-01-13-SMA' &&
            sonCtoData.target_cell?.traffic_percent_hour < 50 &&
            sonCtoData.distance_m <= 3000 &&
            sonCtoData.positions?.length === 2,
            'GET /api/spatial/son-plan/SIM-02-12-CTO tim dung hang xom ranh tai SIM-01-13-SMA (< 50%, <= 3000m)'
        );

        // Test #9.3: Cell cách xa trạm khác (> 3000m) trả về không có hàng xóm phù hợp nhưng vẫn an toàn (HTTP 200)
        const resSonIsolated = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/4G-CRA032M11-CTO?radius=3000',
            method: 'GET'
        });
        const sonIsoData = resSonIsolated.body?.data || {};
        assert(
            resSonIsolated.statusCode === 200 &&
            resSonIsolated.body.status === 'success' &&
            sonIsoData.recommended_target_cell === null &&
            sonIsoData.offload_pct === 0 &&
            Array.isArray(sonIsoData.positions) &&
            sonIsoData.positions.length === 0 &&
            sonIsoData.before?.source_load_pct === sonIsoData.after?.source_load_pct,
            'GET /api/spatial/son-plan/:cellName xu ly an toan khi khong co hang xom ranh tai trong 3000m'
        );

        // Test #9.4: Bắt lỗi HTTP 404 khi Cell không tồn tại
        const resSonNotFound = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/UNKNOWN-CELL-999',
            method: 'GET'
        });
        assert(
            resSonNotFound.statusCode === 404 &&
            resSonNotFound.body.status === 'error',
            'GET /api/spatial/son-plan/:cellName tra loi 404 khi khong tim thay Cell'
        );

        // Test #9.5: Bắt lỗi HTTP 400 khi cellName, radius hoặc max_load không hợp lệ
        const resSonBadName = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/ab',
            method: 'GET'
        });
        const resSonBadRadius = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/SIM-08-12-HCM?radius=-100',
            method: 'GET'
        });
        const resSonBadLoad = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/spatial/son-plan/SIM-08-12-HCM?max_load=150',
            method: 'GET'
        });
        assert(
            resSonBadName.statusCode === 400 &&
            resSonBadName.body.status === 'error' &&
            resSonBadRadius.statusCode === 400 &&
            resSonBadRadius.body.status === 'error' &&
            resSonBadLoad.statusCode === 400 &&
            resSonBadLoad.body.status === 'error',
            'GET /api/spatial/son-plan/:cellName bat loi 400 khi cellName, radius hoac max_load khong hop le'
        );

        // ======================================================================
        // KIỂM THỬ MODULE TIME-TO-BREACH T+1H, T+3H (TÍNH NĂNG #7 - TUẦN 7)
        // Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Backend Gateway)
        // ======================================================================
        const ttbDb = require('./config/dbConfig');
        const withMockedDbQuery = async (mockFn, taskFn) => {
            const orig = ttbDb.query;
            ttbDb.query = mockFn;
            try {
                return await taskFn();
            } finally {
                ttbDb.query = orig;
            }
        };

        // Test 27: Du bao suy giam nhanh sap cham nguong (CRITICAL <= 2h) voi fallback hoi quy tuyen tinh
        const degradingRows = Array.from({ length: 12 }, (_, i) => ({
            cell_name: '4G-CRA032M11-CTO',
            sta_datetime: new Date(Date.UTC(2026, 11, 13, i, 0, 0)).toISOString(),
            cssr: Number((98.0 - i * 0.25).toFixed(2)),
            service_drop_all: Number((1.6 + i * 0.28).toFixed(2)),
            traffic_gb: 22.5
        })).reverse();

        const res27 = await withMockedDbQuery(
            async () => ({ rows: degradingRows, rowCount: degradingRows.length }),
            () => sendRequest({
                hostname: 'localhost',
                port: TEST_PORT,
                path: '/api/analytics/time-to-breach/4G-CRA032M11-CTO',
                method: 'GET'
            })
        );
        assert(
            res27.statusCode === 200 &&
            res27.body.status === 'success' &&
            res27.body.data?.series_12h?.length === 12 &&
            typeof res27.body.data?.t_plus_1h?.cssr === 'number' &&
            typeof res27.body.data?.t_plus_3h?.service_drop_all === 'number' &&
            typeof res27.body.data?.hours_to_breach === 'number' &&
            res27.body.data.hours_to_breach <= 2 &&
            res27.body.data.severity === 'CRITICAL',
            'GET /api/analytics/time-to-breach/:cellName du bao dung CRITICAL, T+1h, T+3h va series 12h'
        );

        // Test 28: Chuoi phang on dinh khong chia cho 0 va tra nhan SAFE
        const flatRows = Array.from({ length: 12 }, (_, i) => ({
            cell_name: '4G-STABLE-HCM',
            sta_datetime: new Date(Date.UTC(2026, 11, 13, i, 0, 0)).toISOString(),
            cssr: 99.2,
            service_drop_all: 0.5,
            traffic_gb: 15.0
        })).reverse();

        const res28 = await withMockedDbQuery(
            async () => ({ rows: flatRows, rowCount: flatRows.length }),
            () => sendRequest({
                hostname: 'localhost',
                port: TEST_PORT,
                path: '/api/analytics/time-to-breach/4G-STABLE-HCM',
                method: 'GET'
            })
        );
        assert(
            res28.statusCode === 200 &&
            res28.body.data?.hours_to_breach === null &&
            res28.body.data?.severity === 'SAFE' &&
            res28.body.data?.t_plus_1h?.cssr === 99.2,
            'GET /api/analytics/time-to-breach/:cellName xu ly an toan chuoi phang va tra SAFE'
        );

        // Test 29: Tu dong fallback series 12h khi PostgreSQL ngoai tuyen
        const res29 = await withMockedDbQuery(
            async () => { throw new Error('DB offline'); },
            () => sendRequest({
                hostname: 'localhost',
                port: TEST_PORT,
                path: '/api/analytics/time-to-breach/4G-OFFLINE-01',
                method: 'GET'
            })
        );
        assert(
            res29.statusCode === 200 &&
            res29.body.history_source === 'Fallback_Seed_Series12h' &&
            res29.body.data?.series_12h?.length === 12 &&
            typeof res29.body.data?.severity === 'string',
            'GET /api/analytics/time-to-breach/:cellName tu dong fallback 12h khi CSDL ngoai tuyen'
        );

        // Test 30: Bat loi HTTP 400 khi ma Cell khong hop le (< 3 ky tu)
        const res30 = await sendRequest({
            hostname: 'localhost',
            port: TEST_PORT,
            path: '/api/analytics/time-to-breach/ab',
            method: 'GET'
        });
        assert(
            res30.statusCode === 400 &&
            res30.body.status === 'error',
            'GET /api/analytics/time-to-breach/:cellName bat loi 400 khi cellName < 3 ky tu'
        );


        // ======================================================================
        // KIỂM THỬ AUTO-SCAN, DISCORD/VIBER, XAI VÀ WHAT-IF (GỘP TUẦN 8-9)
        // Phụ trách: Võ Anh Thao - Backend Developer
        // Tính năng #5a, #2b và #3
        // ======================================================================

        // Hàm gửi request kiểm thử các API mới
        const requestThaoApi = async (
            path,
            method = 'GET',
            body = null
        ) => {
            return sendRequest({
                hostname: 'localhost',
                port: TEST_PORT,
                path,
                method,
                headers: {
                    'Content-Type': 'application/json'
                }
            }, body);
        };

        // ======================================================================
        // NHÓM 1: KIỂM THỬ AUTO-SCAN VÀ WEBHOOK (#5a)
        // ======================================================================

        // Test #5a.1: Quét cảnh báo toàn mạng
        // Kỳ vọng: Chỉ trả về Cell P1 hoặc CRITICAL
        const resAutoScan = await requestThaoApi(
            '/api/alerts/auto-scan'
        );

        assert(
            resAutoScan.statusCode === 200 &&
            resAutoScan.body.status === 'success' &&
            Array.isArray(resAutoScan.body.data) &&
            resAutoScan.body.data.every(
                (cell) =>
                    cell.priority_tier === 'P1' ||
                    cell.severity === 'CRITICAL'
            ) &&
            resAutoScan.body.summary?.total_alerts ===
                resAutoScan.body.data.length,
            'GET /api/alerts/auto-scan chi tra ve Cell P1 hoac CRITICAL'
        );

        // Test #5a.2: Quét cảnh báo theo tỉnh Cần Thơ
        const resAutoScanCTO = await requestThaoApi(
            '/api/alerts/auto-scan?province=CTO'
        );

        assert(
            resAutoScanCTO.statusCode === 200 &&
            Array.isArray(resAutoScanCTO.body.data) &&
            resAutoScanCTO.body.data.every(
                (cell) => cell.province_code === 'CTO'
            ),
            'GET /api/alerts/auto-scan loc dung tinh Can Tho'
        );

        // Dữ liệu cảnh báo giả lập phục vụ kiểm thử Webhook
        const mockAlert = {
            cell_name: '4G-CRA032M11-CTO',
            priority_tier: 'P1',
            priority_score: 85,
            severity: 'CRITICAL',
            channel: 'DISCORD',
            dry_run: true
        };

        // Test #5a.3: Discord Webhook ở chế độ Dry Run
        // Không gửi tin nhắn thật đến Discord
        const resDiscordDryRun = await requestThaoApi(
            '/api/alerts/dispatch',
            'POST',
            mockAlert
        );

        assert(
            resDiscordDryRun.statusCode === 200 &&
            resDiscordDryRun.body.status === 'success' &&
            resDiscordDryRun.body.dry_run === true &&
            resDiscordDryRun.body.data?.channel === 'DISCORD' &&
            resDiscordDryRun.body.data?.status === 'DRY_RUN' &&
            resDiscordDryRun.body.data?.sent === false &&
            Array.isArray(
                resDiscordDryRun.body.data?.payload?.embeds
            ) &&
            resDiscordDryRun.body.data.payload.embeds.length === 1,
            'POST /api/alerts/dispatch tao Discord Embed an toan bang Dry Run'
        );

        // Test #5a.4: Kiểm tra adapter Viber
        const resViberDryRun = await requestThaoApi(
            '/api/alerts/dispatch',
            'POST',
            {
                ...mockAlert,
                channel: 'VIBER'
            }
        );

        assert(
            resViberDryRun.statusCode === 200 &&
            resViberDryRun.body.data?.channel === 'VIBER' &&
            resViberDryRun.body.data?.status === 'DRY_RUN' &&
            resViberDryRun.body.data?.sent === false,
            'POST /api/alerts/dispatch ho tro adapter Viber Dry Run'
        );

        // Test #5a.5: Không gửi cảnh báo mức ưu tiên thấp
        const resLowAlert = await requestThaoApi(
            '/api/alerts/dispatch',
            'POST',
            {
                ...mockAlert,
                priority_tier: 'P3',
                severity: 'SAFE'
            }
        );

        assert(
            resLowAlert.statusCode === 400 &&
            resLowAlert.body.status === 'error',
            'POST /api/alerts/dispatch tu choi canh bao P3 va SAFE'
        );

        // Test #5a.6: Từ chối kênh gửi không hợp lệ
        const resInvalidChannel = await requestThaoApi(
            '/api/alerts/dispatch',
            'POST',
            {
                ...mockAlert,
                channel: 'INVALID'
            }
        );

        assert(
            resInvalidChannel.statusCode === 400 &&
            resInvalidChannel.body.status === 'error',
            'POST /api/alerts/dispatch bat loi kenh gui khong hop le'
        );

        // Test #5a.7: Kiểm tra kiểu dữ liệu dry_run
        const resInvalidDryRun = await requestThaoApi(
            '/api/alerts/dispatch',
            'POST',
            {
                ...mockAlert,
                dry_run: 'false'
            }
        );

        assert(
            resInvalidDryRun.statusCode === 400 &&
            resInvalidDryRun.body.status === 'error',
            'POST /api/alerts/dispatch tu choi dry_run khong phai boolean'
        );

        // ======================================================================
        // NHÓM 2: KIỂM THỬ GATEWAY GIẢI THÍCH AI (#2b - XAI)
        // ======================================================================

        // Giả lập PostgreSQL ngoại tuyến để tái sử dụng
        // bộ dữ liệu dự phòng của Priority Controller.
        const withOfflineThaoDb = (task) =>
            withMockedDbQuery(
                async () => {
                    throw new Error('DB offline - Thao test');
                },
                task
            );

        // Test #2b.1: Kiểm tra cấu trúc phản hồi XAI
        const resXaiExplain = await withOfflineThaoDb(
            () => requestThaoApi(
                '/api/analytics/xai/4G-CRA032M11-CTO'
            )
        );

        assert(
            resXaiExplain.statusCode === 200 &&
            resXaiExplain.body.status === 'success' &&
            typeof resXaiExplain.body.data?.ai_risk_score ===
                'number' &&
            resXaiExplain.body.data.ai_risk_score >= 0 &&
            resXaiExplain.body.data.ai_risk_score <= 100 &&
            typeof resXaiExplain.body.data?.summary_vn ===
                'string' &&
            Array.isArray(
                resXaiExplain.body.data?.contributions
            ) &&
            resXaiExplain.body.data.contributions.length === 4,
            'GET /api/analytics/xai tra diem rui ro va 4 yeu to dong gop'
        );

        // Test #2b.2: Tổng tỷ trọng đóng góp phải bằng 100%
        const xaiContributions =
            resXaiExplain.body?.data?.contributions || [];

        const xaiTotalImpact = xaiContributions.reduce(
            (sum, item) => sum + Number(item.impact_pct),
            0
        );

        assert(
            resXaiExplain.statusCode === 200 &&
            xaiContributions.length === 4 &&
            Math.abs(xaiTotalImpact - 100) < 0.01 &&
            xaiContributions.every(
                (item) =>
                    ['risk_up', 'risk_down'].includes(
                        item.direction
                    )
            ),
            'GET /api/analytics/xai tong ty trong dong gop bang 100 phan tram'
        );

        // Test #2b.3: Tên Cell không hợp lệ
        const resXaiInvalid = await requestThaoApi(
            '/api/analytics/xai/ab'
        );

        assert(
            resXaiInvalid.statusCode === 400 &&
            resXaiInvalid.body.status === 'error',
            'GET /api/analytics/xai bat loi ten Cell khong hop le'
        );

        // Test #2b.4: Không tìm thấy Cell
        const resXaiNotFound = await withOfflineThaoDb(
            () => requestThaoApi(
                '/api/analytics/xai/TEST-CELL-NOT-FOUND'
            )
        );

        assert(
            resXaiNotFound.statusCode === 404 &&
            resXaiNotFound.body.status === 'error',
            'GET /api/analytics/xai tra 404 khi Cell khong ton tai'
        );

        // ======================================================================
        // NHÓM 3: KIỂM THỬ GIẢ LẬP LƯU LƯỢNG WHAT-IF (#3)
        // ======================================================================

        // Test #3.1: Giả lập lưu lượng tăng gấp 3 lần
        // Sử dụng bộ dữ liệu dự phòng 33 Cell của nhóm
        const resWhatIf = await withOfflineThaoDb(
            () => requestThaoApi(
                '/api/simulation/what-if',
                'POST',
                {
                    multiplier: 3,
                    province: 'ALL'
                }
            )
        );

        assert(
            resWhatIf.statusCode === 200 &&
            resWhatIf.body.status === 'success' &&
            resWhatIf.body.data?.multiplier === 3 &&
            resWhatIf.body.data?.summary?.total_cells === 33 &&
            Array.isArray(
                resWhatIf.body.data?.impacted_cells
            ) &&
            resWhatIf.body.data.impacted_cells.length === 33,
            'POST /api/simulation/what-if gia lap x3 tren 33 Cell'
        );

        // Test #3.2: Kiểm tra giới hạn CSSR, tải và nhãn rủi ro
        const whatIfCells =
            resWhatIf.body?.data?.impacted_cells || [];

        assert(
            resWhatIf.statusCode === 200 &&
            whatIfCells.length === 33 &&
            whatIfCells.every(
                (cell) =>
                    Number.isFinite(cell.cssr_after) &&
                    cell.cssr_after >= 65 &&
                    cell.cssr_after <= 100 &&
                    Number.isFinite(cell.load_after_pct) &&
                    cell.load_after_pct >= 0 &&
                    cell.load_after_pct <= 250 &&
                    ['LOW', 'MEDIUM', 'HIGH'].includes(
                        cell.risk_after
                    )
            ),
            'POST /api/simulation/what-if tra KPI va nhan rui ro hop le'
        );

        // Test #3.3: Giả lập riêng các Cell tại Cần Thơ
        const resWhatIfCTO = await withOfflineThaoDb(
            () => requestThaoApi(
                '/api/simulation/what-if',
                'POST',
                {
                    multiplier: 1.5,
                    province: 'CTO'
                }
            )
        );

        assert(
            resWhatIfCTO.statusCode === 200 &&
            Array.isArray(
                resWhatIfCTO.body.data?.impacted_cells
            ) &&
            resWhatIfCTO.body.data.impacted_cells.length > 0 &&
            resWhatIfCTO.body.data.impacted_cells.every(
                (cell) => cell.province_code === 'CTO'
            ),
            'POST /api/simulation/what-if loc dung Cell Can Tho'
        );

        // Test #3.4: Từ chối hệ số lưu lượng ngoài phạm vi
        const resWhatIfInvalid = await requestThaoApi(
            '/api/simulation/what-if',
            'POST',
            {
                multiplier: 20,
                province: 'ALL'
            }
        );

        assert(
            resWhatIfInvalid.statusCode === 400 &&
            resWhatIfInvalid.body.status === 'error',
            'POST /api/simulation/what-if bat loi multiplier ngoai pham vi'
        );
    
    } catch (err) {
        console.error('[LOI TRONG QUA TRINH TEST]:', err.message);
    } finally {
        server.close();
        console.log('----------------------------------------------------');
        console.log(`[KET QUA]: ${passedTests}/${totalTests} tests da vuot qua thanh cong!`);
        if (passedTests === totalTests && totalTests > 0) {
            console.log('[DANH GIA]: TOAN BO KIEM THU BACKEND DAT CHUAN 100%');
            process.exit(0);
        } else {
            console.error('[DANH GIA]: CO TEST THAT BAI!');
            process.exit(1);
        }
    }
}

runTests();
