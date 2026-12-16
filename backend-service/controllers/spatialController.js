// ==============================================================================
// CONTROLLER: XỬ LÝ, LỌC & GOM CỤM DỮ LIỆU KHÔNG GIAN POSTGIS CHUẨN VNPT NET
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Ngọc Lân (Full-stack API Không gian - PostGIS)
// ==============================================================================

// Nạp module kết nối CSDL PostgreSQL + PostGIS qua Connection Pool
const db = require('../config/dbConfig');

// Danh sách các mức độ rủi ro hợp lệ theo thiết kế CSDL (init.sql)
const VALID_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH'];

// Danh sách các nhóm quy tắc Tầng 1 (A1 Rule Group) chuẩn VNPT NET
const VALID_A1_GROUPS = ['A1_RULE_VH', 'A1_RULE_KT', 'NORMAL', 'INSUFFICIENT_DATA'];

// Danh sách phân loại vấn đề vùng phủ sóng v2 (tính năng #6 - CQI / Coverage)
const VALID_COVERAGE_ISSUES = ['COVERAGE_HOLE', 'CONGESTION', 'NONE'];

// Tham số hình học mặc định của quạt phủ sóng định hướng 3 cánh (Sector Polygon)
const DEFAULT_SECTOR_RADIUS_METERS = 500;
const DEFAULT_SECTOR_BEAMWIDTH_DEG = 65;
const SECTOR_ARC_STEPS = 12;

// Tham số mặc định cho phân tích hiệu ứng Domino lan truyền nghẽn sóng (Tính năng #1 - Tuần 7)
const DEFAULT_DOMINO_RADIUS_METERS = 3000;
const DEFAULT_DOMINO_MAX_ANGLE_DIFF_DEG = 65;

// Tham số mặc định cho đề xuất san tải SON sang trạm hàng xóm rảnh tải (Tính năng #9 - Tuần 8)
const DEFAULT_SON_RADIUS_METERS = 3000;
const DEFAULT_SON_MAX_NEIGHBOR_LOAD_PCT = 50;

// Dữ liệu bổ sung kịch bản SON giữa kỳ (đồng bộ ai-service/data/vnpt_cell_snapshot_cqi_v2.csv - 4 cặp tỉnh)
// Chỉ áp dụng trong chế độ dự phòng Offline của SON, giữ nguyên FALLBACK_SECTOR_CELLS cho Sector/Domino
const SON_MIDTERM_CELL_OVERRIDES = {
    'SIM-01-13-SMA': { traffic_percent_hour: 16.72, cssr: 99.4, service_drop_all: 0.4, traffic_gb: 3.6, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-02-13-CTO': { traffic_percent_hour: 34.0, cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.8, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-03-13-SMB': { traffic_percent_hour: 16.96, cssr: 99.5, service_drop_all: 0.4, traffic_gb: 3.2, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-04-12-BTE': { traffic_percent_hour: 142.86, cssr: 95.18, service_drop_all: 2.6, traffic_gb: 11.2, is_anomaly: true, a1_rule_group: 'A1_rule_kt', coverage_issue: 'CONGESTION' },
    'SIM-04-13-BTE': { traffic_percent_hour: 29.5, cssr: 99.7, service_drop_all: 0.2, traffic_gb: 2.9, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-05-13-AGG': { traffic_percent_hour: 17.45, cssr: 99.4, service_drop_all: 0.4, traffic_gb: 2.7, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-06-13-AGG': { traffic_percent_hour: 31.0, cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.0, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-07-13-HCM': { traffic_percent_hour: 18.03, cssr: 99.5, service_drop_all: 0.4, traffic_gb: 6.8, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' },
    'SIM-08-12-HCM': { traffic_percent_hour: 142.84, cssr: 94.8, service_drop_all: 3.2, traffic_gb: 12.5, is_anomaly: true, a1_rule_group: 'A1_rule_kt', coverage_issue: 'CONGESTION' },
    'SIM-08-13-HCM': { traffic_percent_hour: 32.0, cssr: 99.7, service_drop_all: 0.3, traffic_gb: 5.9, is_anomaly: false, a1_rule_group: 'NORMAL', coverage_issue: 'NONE' }
};

// Bảng ánh xạ mức độ lan truyền Domino theo impact_score (0..1) đồng bộ thiết kế Web GIS
const DOMINO_IMPACT_METADATA = {
    HIGH: { label_vn: 'Nguy cơ lan truyền cao', color: '#ff3b5c' },
    MEDIUM: { label_vn: 'Nguy cơ lan truyền trung bình', color: '#f59e0b' },
    LOW: { label_vn: 'Nguy cơ lan truyền thấp', color: '#38bdf8' }
};

// Bảng ánh xạ hiển thị cho phân loại vùng phủ sóng (Lõm sóng vật lý vs Nghẽn tải)
const COVERAGE_ISSUE_METADATA = {
    COVERAGE_HOLE: { label_vn: 'Lõm sóng vật lý', color: '#7c3aed' },
    CONGESTION: { label_vn: 'Nghẽn tải lưu lượng', color: '#f59e0b' },
    NONE: { label_vn: 'Phủ sóng ổn định', color: '#22c55e' }
};

// Bộ dữ liệu dự phòng 33 Cell v2 đồng bộ 100% với database/init.sql (azimuth, beamwidth, CQI)
// Phục vụ chế độ dự phòng khi môi trường kiểm thử chưa khởi động Docker PostgreSQL/PostGIS
const FALLBACK_SECTOR_CELLS = [
    { id: 1, node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M11-CTO', enodeb_id: 620251, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.0341, longitude: 105.7875, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 8.15, cqi_bad_ratio: 24.5, coverage_issue: 'NONE', cssr: 91.2, service_drop_all: 6.4, traffic_gb: 6.2, traffic_percent_hour: 85.0, user_dl_avg_thput: 28.5, user_dl_avg_thput_percent_hour: 72.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { id: 2, node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M12-CTO', enodeb_id: 620251, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.0365, longitude: 105.7892, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 4.2, cqi_bad_ratio: 76.0, coverage_issue: 'COVERAGE_HOLE', cssr: 92.8, service_drop_all: 5.8, traffic_gb: 5.5, traffic_percent_hour: 8.5, user_dl_avg_thput: 24.0, user_dl_avg_thput_percent_hour: 65.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabfailure'], is_anomaly: true },
    { id: 3, node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M13-CTO', enodeb_id: 620251, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.0318, longitude: 105.7848, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.6, cqi_bad_ratio: 0.5, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 4.8, traffic_percent_hour: 104.0, user_dl_avg_thput: 48.0, user_dl_avg_thput_percent_hour: 102.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 4, node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M11-BTE', enodeb_id: 650052, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.2433, longitude: 106.3755, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 10.8, cqi_bad_ratio: 12.5, coverage_issue: 'CONGESTION', cssr: 98.1, service_drop_all: 1.2, traffic_gb: 4.2, traffic_percent_hour: 510.0, user_dl_avg_thput: 18.0, user_dl_avg_thput_percent_hour: 42.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease'], is_anomaly: true },
    { id: 5, node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M12-BTE', enodeb_id: 650052, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.245, longitude: 106.378, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 10.2, cqi_bad_ratio: 15.0, coverage_issue: 'CONGESTION', cssr: 97.6, service_drop_all: 1.8, traffic_gb: 11.4, traffic_percent_hour: 135.0, user_dl_avg_thput: 9.5, user_dl_avg_thput_percent_hour: 24.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoprepfailure', 'A4_hoexefailure'], is_anomaly: true },
    { id: 6, node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M13-BTE', enodeb_id: 650052, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.372, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.75, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.9, traffic_percent_hour: 98.5, user_dl_avg_thput: 52.0, user_dl_avg_thput_percent_hour: 105.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 7, node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M11-AGG', enodeb_id: 630724, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.3864, longitude: 105.4352, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 7.85, cqi_bad_ratio: 27.0, coverage_issue: 'NONE', cssr: 88.5, service_drop_all: 8.2, traffic_gb: 2.4, traffic_percent_hour: 92.0, user_dl_avg_thput: 21.0, user_dl_avg_thput_percent_hour: 60.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_erabrelabnormal'], is_anomaly: true },
    { id: 8, node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M12-AGG', enodeb_id: 630724, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.388, longitude: 105.4375, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 12.45, cqi_bad_ratio: 1.0, coverage_issue: 'NONE', cssr: 99.2, service_drop_all: 0.6, traffic_gb: 3.1, traffic_percent_hour: 101.0, user_dl_avg_thput: 46.5, user_dl_avg_thput_percent_hour: 99.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 9, node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M13-AGG', enodeb_id: 630724, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.3845, longitude: 105.4328, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.5, cqi_bad_ratio: 0.8, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.5, traffic_gb: 2.8, traffic_percent_hour: 97.0, user_dl_avg_thput: 44.0, user_dl_avg_thput_percent_hour: 96.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 10, node_name: 'SIM-01', cell_name: 'SIM-01-11-SMA', enodeb_id: 910000, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 3.53, cqi_bad_ratio: 88.0, coverage_issue: 'COVERAGE_HOLE', cssr: 90.8, service_drop_all: 6.7, traffic_gb: 5.8, traffic_percent_hour: 95.0, user_dl_avg_thput: 25.4, user_dl_avg_thput_percent_hour: 68.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { id: 11, node_name: 'SIM-01', cell_name: 'SIM-01-12-SMA', enodeb_id: 910000, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 4.45, cqi_bad_ratio: 72.0, coverage_issue: 'COVERAGE_HOLE', cssr: 93.2, service_drop_all: 5.4, traffic_gb: 4.9, traffic_percent_hour: 8.1, user_dl_avg_thput: 18.2, user_dl_avg_thput_percent_hour: 45.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabfailure'], is_anomaly: true },
    { id: 12, node_name: 'SIM-01', cell_name: 'SIM-01-13-SMA', enodeb_id: 910000, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.73, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 3.6, traffic_percent_hour: 102.0, user_dl_avg_thput: 46.5, user_dl_avg_thput_percent_hour: 101.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 13, node_name: 'SIM-02', cell_name: 'SIM-02-11-CTO', enodeb_id: 910001, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 47, beamwidth_deg: 65, cqi_avg: 8.32, cqi_bad_ratio: 22.0, coverage_issue: 'NONE', cssr: 92.1, service_drop_all: 5.9, traffic_gb: 6.1, traffic_percent_hour: 90.0, user_dl_avg_thput: 22.8, user_dl_avg_thput_percent_hour: 61.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure'], is_anomaly: true },
    { id: 14, node_name: 'SIM-02', cell_name: 'SIM-02-12-CTO', enodeb_id: 910001, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 167, beamwidth_deg: 65, cqi_avg: 12.36, cqi_bad_ratio: 8.0, coverage_issue: 'CONGESTION', cssr: 98.0, service_drop_all: 1.3, traffic_gb: 4.4, traffic_percent_hour: 480.0, user_dl_avg_thput: 16.5, user_dl_avg_thput_percent_hour: 38.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease'], is_anomaly: true },
    { id: 15, node_name: 'SIM-02', cell_name: 'SIM-02-13-CTO', enodeb_id: 910001, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 287, beamwidth_deg: 65, cqi_avg: 12.54, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.8, traffic_percent_hour: 99.5, user_dl_avg_thput: 49.0, user_dl_avg_thput_percent_hour: 103.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 16, node_name: 'SIM-03', cell_name: 'SIM-03-11-SMB', enodeb_id: 910002, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 94, beamwidth_deg: 65, cqi_avg: 3.81, cqi_bad_ratio: 88.0, coverage_issue: 'COVERAGE_HOLE', cssr: 91.5, service_drop_all: 6.2, traffic_gb: 4.7, traffic_percent_hour: 94.0, user_dl_avg_thput: 26.0, user_dl_avg_thput_percent_hour: 70.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_erabrelabnormal'], is_anomaly: true },
    { id: 17, node_name: 'SIM-03', cell_name: 'SIM-03-12-SMB', enodeb_id: 910002, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 214, beamwidth_deg: 65, cqi_avg: 12.68, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.1, service_drop_all: 0.5, traffic_gb: 5.1, traffic_percent_hour: 105.0, user_dl_avg_thput: 44.0, user_dl_avg_thput_percent_hour: 98.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 18, node_name: 'SIM-03', cell_name: 'SIM-03-13-SMB', enodeb_id: 910002, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 334, beamwidth_deg: 65, cqi_avg: 12.68, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.4, traffic_gb: 3.2, traffic_percent_hour: 97.0, user_dl_avg_thput: 47.0, user_dl_avg_thput_percent_hour: 100.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 19, node_name: 'SIM-04', cell_name: 'SIM-04-11-BTE', enodeb_id: 910003, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 141, beamwidth_deg: 65, cqi_avg: 11.4, cqi_bad_ratio: 11.0, coverage_issue: 'CONGESTION', cssr: 98.2, service_drop_all: 1.1, traffic_gb: 4.8, traffic_percent_hour: 490.0, user_dl_avg_thput: 14.2, user_dl_avg_thput_percent_hour: 27.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoprepfailure'], is_anomaly: true },
    { id: 20, node_name: 'SIM-04', cell_name: 'SIM-04-12-BTE', enodeb_id: 910003, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 261, beamwidth_deg: 65, cqi_avg: 12.74, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.3, service_drop_all: 0.5, traffic_gb: 4.0, traffic_percent_hour: 100.0, user_dl_avg_thput: 45.2, user_dl_avg_thput_percent_hour: 99.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 21, node_name: 'SIM-04', cell_name: 'SIM-04-13-BTE', enodeb_id: 910003, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 21, beamwidth_deg: 65, cqi_avg: 12.37, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.7, service_drop_all: 0.2, traffic_gb: 2.9, traffic_percent_hour: 96.5, user_dl_avg_thput: 50.1, user_dl_avg_thput_percent_hour: 104.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 22, node_name: 'SIM-05', cell_name: 'SIM-05-11-AGG', enodeb_id: 910004, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 188, beamwidth_deg: 65, cqi_avg: 7.9, cqi_bad_ratio: 26.0, coverage_issue: 'NONE', cssr: 89.4, service_drop_all: 7.8, traffic_gb: 3.5, traffic_percent_hour: 88.0, user_dl_avg_thput: 20.5, user_dl_avg_thput_percent_hour: 58.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { id: 23, node_name: 'SIM-05', cell_name: 'SIM-05-12-AGG', enodeb_id: 910004, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 308, beamwidth_deg: 65, cqi_avg: 12.58, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.0, service_drop_all: 0.7, traffic_gb: 3.8, traffic_percent_hour: 102.0, user_dl_avg_thput: 43.0, user_dl_avg_thput_percent_hour: 97.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 24, node_name: 'SIM-05', cell_name: 'SIM-05-13-AGG', enodeb_id: 910004, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 68, beamwidth_deg: 65, cqi_avg: 12.64, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 2.7, traffic_percent_hour: 98.0, user_dl_avg_thput: 46.8, user_dl_avg_thput_percent_hour: 101.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 25, node_name: 'SIM-06', cell_name: 'SIM-06-11-AGG', enodeb_id: 910005, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 235, beamwidth_deg: 65, cqi_avg: 12.53, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.2, service_drop_all: 0.5, traffic_gb: 4.1, traffic_percent_hour: 103.0, user_dl_avg_thput: 48.0, user_dl_avg_thput_percent_hour: 102.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 26, node_name: 'SIM-06', cell_name: 'SIM-06-12-AGG', enodeb_id: 910005, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 355, beamwidth_deg: 65, cqi_avg: 11.1, cqi_bad_ratio: 13.5, coverage_issue: 'CONGESTION', cssr: 97.9, service_drop_all: 1.4, traffic_gb: 6.3, traffic_percent_hour: 140.0, user_dl_avg_thput: 12.8, user_dl_avg_thput_percent_hour: 25.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoexefailure'], is_anomaly: true },
    { id: 27, node_name: 'SIM-06', cell_name: 'SIM-06-13-AGG', enodeb_id: 910005, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 115, beamwidth_deg: 65, cqi_avg: 12.8, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.0, traffic_percent_hour: 99.0, user_dl_avg_thput: 47.5, user_dl_avg_thput_percent_hour: 100.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 28, node_name: 'SIM-07', cell_name: 'SIM-07-11-HCM', enodeb_id: 910006, cell_id: 11, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 282, beamwidth_deg: 65, cqi_avg: 8.05, cqi_bad_ratio: 25.0, coverage_issue: 'NONE', cssr: 90.2, service_drop_all: 7.1, traffic_gb: 8.4, traffic_percent_hour: 86.0, user_dl_avg_thput: 23.0, user_dl_avg_thput_percent_hour: 62.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_s1signallingfailure'], is_anomaly: true },
    { id: 29, node_name: 'SIM-07', cell_name: 'SIM-07-12-HCM', enodeb_id: 910006, cell_id: 12, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 42, beamwidth_deg: 65, cqi_avg: 10.9, cqi_bad_ratio: 14.0, coverage_issue: 'CONGESTION', cssr: 97.4, service_drop_all: 1.9, traffic_gb: 9.2, traffic_percent_hour: 510.0, user_dl_avg_thput: 15.0, user_dl_avg_thput_percent_hour: 28.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease', 'A4_hoprepfailure'], is_anomaly: true },
    { id: 30, node_name: 'SIM-07', cell_name: 'SIM-07-13-HCM', enodeb_id: 910006, cell_id: 13, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 162, beamwidth_deg: 65, cqi_avg: 12.76, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.4, traffic_gb: 6.8, traffic_percent_hour: 104.0, user_dl_avg_thput: 51.0, user_dl_avg_thput_percent_hour: 105.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 31, node_name: 'SIM-08', cell_name: 'SIM-08-11-HCM', enodeb_id: 910007, cell_id: 11, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 329, beamwidth_deg: 65, cqi_avg: 12.55, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.3, service_drop_all: 0.5, traffic_gb: 7.1, traffic_percent_hour: 101.5, user_dl_avg_thput: 49.5, user_dl_avg_thput_percent_hour: 103.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 32, node_name: 'SIM-08', cell_name: 'SIM-08-12-HCM', enodeb_id: 910007, cell_id: 12, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 89, beamwidth_deg: 65, cqi_avg: 12.39, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.1, service_drop_all: 0.6, traffic_gb: 6.5, traffic_percent_hour: 99.0, user_dl_avg_thput: 47.2, user_dl_avg_thput_percent_hour: 99.5, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { id: 33, node_name: 'SIM-08', cell_name: 'SIM-08-13-HCM', enodeb_id: 910007, cell_id: 13, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 209, beamwidth_deg: 65, cqi_avg: 12.49, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.7, service_drop_all: 0.3, traffic_gb: 5.9, traffic_percent_hour: 98.0, user_dl_avg_thput: 52.4, user_dl_avg_thput_percent_hour: 106.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false }
];

// Bảng ánh xạ nhãn tiếng Việt và mã màu chuẩn NOC cho từng mức độ rủi ro
const RISK_METADATA = {
    HIGH: { label_vn: 'Nguy cơ cao', color: '#ef4444', default_score: 85 },
    MEDIUM: { label_vn: 'Cảnh báo', color: '#eab308', default_score: 55 },
    LOW: { label_vn: 'An toàn', color: '#22c55e', default_score: 20 }
};

// Bảng ánh xạ thông tin nhóm lỗi Tầng 1 (A1) theo tài liệu KPI VNPT NET
const A1_GROUP_METADATA = {
    A1_rule_vh: {
        group_code: 'A1_rule_vh',
        group_name_vn: 'Nhóm Vận hành',
        severity: 'Cell_Critical',
        risk_level: 'HIGH',
        color: '#ef4444',
        description: 'Suy giảm KPI Vận hành (CSSR thấp, Service Drop cao hoặc Traffic sụt giảm bất thường)'
    },
    A1_rule_kt: {
        group_code: 'A1_rule_kt',
        group_name_vn: 'Nhóm Kỹ thuật',
        severity: 'Cell_Critical',
        risk_level: 'HIGH',
        color: '#f97316',
        description: 'Bất thường KPI Kỹ thuật (Traffic tăng đột biến hoặc suy giảm thông lượng User DL Throughput)'
    },
    NORMAL: {
        group_code: 'NORMAL',
        group_name_vn: 'Bình thường',
        severity: 'Normal',
        risk_level: 'LOW',
        color: '#22c55e',
        description: 'Các chỉ số KPI Cell vận hành ổn định trong ngưỡng quy chuẩn VNPT NET'
    }
};

// Từ điển giải thích 7 cờ nguyên nhân gốc Tầng 2 (A4 Anomaly Detection) từ file quy chuẩn Excel VNPT NET
const A4_FLAG_DICTIONARY = {
    A4_rrcincrease: {
        code: 'A4_rrcincrease',
        attribute: 'rrcincrease',
        related_kpi: 'CSSR, Traffic',
        explain_vn: 'Chỉ số báo hiệu RRC tăng bất thường (vi phạm 8 giờ liên tục khung 6h-22h); lưu lượng tăng cao gây suy giảm CSSR'
    },
    A4_rrcfailure: {
        code: 'A4_rrcfailure',
        attribute: 'rrcfailure',
        related_kpi: 'CSSR',
        explain_vn: 'Báo hiệu RRC không thành công chiếm tỷ lệ lớn (Top 10% rrcfailureweight theo tỉnh trong 6 giờ liên tục khung 6h-22h) làm giảm CSSR'
    },
    A4_s1signallingfailure: {
        code: 'A4_s1signallingfailure',
        attribute: 's1signallingfailure',
        related_kpi: 'CSSR',
        explain_vn: 'Báo hiệu S1 không thành công chiếm tỷ lệ lớn (Top 10% s1signallingfailureweight theo tỉnh trong 6 giờ liên tục khung 6h-22h) làm giảm CSSR'
    },
    A4_erabfailure: {
        code: 'A4_erabfailure',
        attribute: 'erabfailure',
        related_kpi: 'CSSR',
        explain_vn: 'Thiết lập E-RAB không thành công chiếm tỷ lệ lớn (Top 10% erabfailureweight theo tỉnh trong 6 giờ liên tục khung 6h-22h) làm giảm CSSR'
    },
    A4_hoprepfailure: {
        code: 'A4_hoprepfailure',
        attribute: 'hoprepfailure',
        related_kpi: 'Handover (HO)',
        explain_vn: 'Handover giai đoạn Preparation fail chiếm tỷ lệ lớn (Top 10% theo tỉnh 6 giờ liên tục) -> Cell chuyển giao sang Cell lân cận kém, cảnh báo Cell lân cận có vấn đề'
    },
    A4_hoexefailure: {
        code: 'A4_hoexefailure',
        attribute: 'hoexefailure',
        related_kpi: 'Handover (HO)',
        explain_vn: 'Handover giai đoạn Execution fail chiếm tỷ lệ lớn (Top 10% theo tỉnh 6 giờ liên tục) -> Cell chuyển giao sang Cell lân cận kém, cảnh báo Cell lân cận có vấn đề'
    },
    A4_erabrelabnormal: {
        code: 'A4_erabrelabnormal',
        attribute: 'erabrelabnormal',
        related_kpi: 'Service Drop All',
        explain_vn: 'Tỷ lệ rớt E-RAB bất thường chiếm tỷ lệ lớn (Top 10% erabrelabnormalweight theo tỉnh trong 6 giờ liên tục) làm tăng cao tỷ lệ rớt dịch vụ service_drop_all'
    }
};

const parseSafeNumber = (value, fallback) => {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Hàm tính khoảng cách địa cầu Haversine (đơn vị: mét) giữa 2 tọa độ WGS 84
 * phục vụ xác định bán kính bao phủ tối thiểu của cụm Cell suy giảm.
 */
const calculateHaversineMeters = (lat1, lng1, lat2, lng2) => {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) *
            Math.cos(toRad(lat2)) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
};

/**
 * Hàm đánh giá chi tiết 5 điều kiện Anomaly Tầng 1 (Anomaly1..Anomaly5) theo đúng quy chuẩn Excel VNPT NET
 */
const evaluateCellA1Anomalies = (cell) => {
    const traffic = parseSafeNumber(cell.traffic_gb, 0);
    const cssr = parseSafeNumber(cell.cssr, 100);
    const drop = parseSafeNumber(cell.service_drop_all, 0);
    const trafficPct = parseSafeNumber(cell.traffic_percent_hour, 100);
    const thputPct = parseSafeNumber(cell.user_dl_avg_thput_percent_hour, 100);

    const anomalies = [];

    // Anomaly 1: Traffic vs CSSR (%) - Nhóm Vận hành
    if (
        (traffic > 5 && cssr < 95) ||
        (traffic >= 1 && traffic <= 5 && cssr < 95) ||
        (traffic >= 0.1 && traffic < 1 && cssr < 90) ||
        (traffic < 0.1 && cssr < 75)
    ) {
        anomalies.push({
            code: 'Anomaly1',
            kpi: 'cssr',
            group: 'A1_rule_vh',
            group_name_vn: 'Nhóm Vận hành',
            detail: `CSSR suy giảm (${cssr}%) tại mức lưu lượng ${traffic} GB`
        });
    }

    // Anomaly 2: Traffic vs Service Drop All (%) - Nhóm Vận hành
    if (
        (traffic > 5 && drop > 5) ||
        (traffic >= 1 && traffic <= 5 && drop > 5) ||
        (traffic >= 0.1 && traffic < 1 && drop > 10) ||
        (traffic < 0.1 && drop > 20)
    ) {
        anomalies.push({
            code: 'Anomaly2',
            kpi: 'service_drop_all',
            group: 'A1_rule_vh',
            group_name_vn: 'Nhóm Vận hành',
            detail: `Tỷ lệ rớt dịch vụ cao (${drop}%) tại mức lưu lượng ${traffic} GB`
        });
    }

    // Anomaly 3: Traffic vs Traffic Percent Hour (Traffic Down) - Nhóm Vận hành
    if (
        (traffic > 7 && trafficPct < 10) ||
        (traffic >= 3 && traffic <= 7 && trafficPct < 10) ||
        (traffic >= 1 && traffic < 3 && trafficPct < 5)
    ) {
        anomalies.push({
            code: 'Anomaly3',
            kpi: 'traffic_down',
            group: 'A1_rule_vh',
            group_name_vn: 'Nhóm Vận hành',
            detail: `Lưu lượng sụt giảm bất thường còn ${trafficPct}% so với trung bình 12 tuần`
        });
    }

    // Anomaly 4: Traffic vs Traffic Percent Hour (Traffic Up) - Nhóm Kỹ thuật
    if (
        (traffic > 3 && trafficPct > 450) ||
        (traffic >= 0.5 && traffic <= 3 && trafficPct > 450) ||
        (traffic < 0.5 && trafficPct > 1000)
    ) {
        anomalies.push({
            code: 'Anomaly4',
            kpi: 'traffic_up',
            group: 'A1_rule_kt',
            group_name_vn: 'Nhóm Kỹ thuật',
            detail: `Lưu lượng tăng đột biến (${trafficPct}%) so với trung bình 12 tuần`
        });
    }

    // Anomaly 5: Traffic vs User DL Avg Throughput Percent Hour - Nhóm Kỹ thuật
    if (
        (traffic > 10 && thputPct < 30) ||
        (traffic >= 5 && traffic <= 10 && thputPct < 30) ||
        (traffic >= 2 && traffic < 5 && thputPct < 20) ||
        (traffic >= 1 && traffic < 2 && thputPct < 10) ||
        (traffic < 1 && thputPct < 5)
    ) {
        anomalies.push({
            code: 'Anomaly5',
            kpi: 'user_dl_avg_thput',
            group: 'A1_rule_kt',
            group_name_vn: 'Nhóm Kỹ thuật',
            detail: `Thông lượng tải xuống người dùng suy giảm còn ${thputPct}% so với trung bình 12 tuần`
        });
    }

    return anomalies;
};

/**
 * Hàm giải mã danh sách cờ A4 (a4_flags) thành danh sách chẩn đoán nguyên nhân gốc tiếng Việt
 */
const decodeA4Flags = (a4Flags = []) => {
    if (!Array.isArray(a4Flags)) return [];
    return a4Flags
        .map((flag) => {
            const cleanFlag = String(flag).trim();
            return (
                A4_FLAG_DICTIONARY[cleanFlag] || {
                    code: cleanFlag,
                    attribute: cleanFlag.replace(/^A4_/, ''),
                    related_kpi: 'KPI RAN',
                    explain_vn: `Cảnh báo nguyên nhân gốc ${cleanFlag}`
                }
            );
        });
};

/**
 * Hàm tính điểm rủi ro (0 - 100) cho một Cell 4G LTE dựa trên KPI Tầng 1 và số cờ A4 Tầng 2
 */
const calculateCellRiskScore = (cell) => {
    const isAnomaly = Boolean(cell.is_anomaly) || ['A1_rule_vh', 'A1_rule_kt'].includes(cell.a1_rule_group);
    if (!isAnomaly) {
        return 20;
    }

    const cssrPenalty = Math.max(0, 96 - (parseFloat(cell.cssr) || 96)) * 1.5;
    const dropPenalty = Math.max(0, (parseFloat(cell.service_drop_all) || 0)) * 1.8;
    const a4Count = Array.isArray(cell.a4_flags) ? cell.a4_flags.length : 0;
    const score = Math.round(75 + Math.min(24, cssrPenalty + dropPenalty + a4Count * 4));
    return Math.min(99, Math.max(70, score));
};

/**
 * Hàm tính điểm rủi ro ước lượng (thang 0 - 100) cho bảng stations truyền thống
 */
const calculateStationRiskScore = (row) => {
    const riskKey = String(row.risk_level || 'LOW').toUpperCase();
    const baseScore = RISK_METADATA[riskKey]?.default_score ?? 20;
    const latency = parseFloat(row.latency_ms) || 0;
    const packetLoss = parseFloat(row.packet_loss_rate) || 0;

    const bonus = Math.min(12, Math.round(packetLoss * 1.2 + latency / 25));
    return Math.min(99, baseScore + bonus);
};

/**
 * ==============================================================================
 * CHỨC NĂNG 1: GOM CỤM KHU VỰC SUY GIẢM CHẤT LƯỢNG MẠNG VNPT NET (POSTGIS CLUSTERING)
 * ==============================================================================
 * Tuyến đường (Routes):
 * - GET /api/spatial/clusters-geojson
 * - GET /api/spatial/vnpt-clusters
 * - GET /api/spatial/degraded-clusters
 * - GET /api/spatial/clusters
 *
 * Tham số truy vấn tùy chọn (Query Parameters):
 * - radius (mét): Bán kính gom cụm không gian PostGIS (mặc định 3000m = 3km)
 * - min_cells: Số lượng Cell suy giảm tối thiểu để tạo thành cụm (mặc định 1; truyền 2 để chỉ lấy cụm đa Cell)
 * - province / province_code / area: Lọc theo tỉnh hoặc mã tỉnh 3 ký tự cuối của CELL_NAME (VD: CTO, BTE, AGG)
 * - a1_rule_group / group: Lọc theo nhóm lỗi Tầng 1 ('A1_rule_vh', 'A1_rule_kt', 'ALL')
 * - a4_flag: Lọc các cụm có chứa cờ nguyên nhân gốc Tầng 2 cụ thể (VD: 'A4_rrcfailure', 'A4_hoprepfailure')
 * - include_normal: Mặc định false (chỉ gom cụm các Cell đang suy giảm); nếu 'true' sẽ xét toàn bộ Cell
 *
 * Nghiệp vụ (Business Logic):
 * - Áp dụng thuật toán gom cụm mật độ không gian PostGIS `ST_ClusterDBSCAN` kết hợp
 *   hàm kiểm tra khoảng cách địa cầu `ST_DWithin` và `ST_AsGeoJSON` trên bảng `network_cells`.
 * - Các Cell suy giảm nằm gần nhau trong phạm vi `radius` mét được gom vào cùng 1 cụm (`cluster_id`).
 * - Mỗi cụm trả về 1 GeoJSON `Feature` đại diện cho **Khu vực suy giảm chất lượng mạng**:
 *   + `geometry`: Tọa độ tâm cụm (`Point [center_longitude, center_latitude]`).
 *   + `properties`: Thông tin tổng hợp của khu vực suy giảm, thống kê KPI trung bình,
 *     phân loại nhóm Vận hành (`A1_rule_vh`) / Kỹ thuật (`A1_rule_kt`), chẩn đoán nguyên nhân gốc A4,
 *     cảnh báo liên đới Handover (`neighbor_handover_issue`), và **danh sách chi tiết các Cell lỗi bên trong (`cells`)**.
 */
const getDegradedClustersGeoJSON = async (req, res) => {
    try {
        const {
            radius = 3000,
            min_cells = 1,
            minPoints,
            province,
            province_code,
            area,
            a1_rule_group,
            group,
            a4_flag,
            include_normal = 'false'
        } = req.query;

        const clusterRadiusMeters = parseFloat(radius);
        const minCellsPerCluster = parseInt(minPoints ?? min_cells, 10);

        if (isNaN(clusterRadiusMeters) || clusterRadiusMeters <= 0) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số radius (bán kính gom cụm) phải là số dương hợp lệ (đơn vị: mét)'
            });
        }

        if (isNaN(minCellsPerCluster) || minCellsPerCluster < 1) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số min_cells phải là số nguyên lớn hơn hoặc bằng 1'
            });
        }

        const conditions = [];
        // $1 dùng cho bán kính gom cụm (mét) trong ST_ClusterDBSCAN & ST_DWithin
        const values = [clusterRadiusMeters];

        // 1. Mặc định chỉ lấy các Cell bị suy giảm (is_anomaly = TRUE hoặc thuộc nhóm A1_rule_vh / A1_rule_kt)
        const shouldIncludeNormal = String(include_normal).trim().toLowerCase() === 'true';
        if (!shouldIncludeNormal) {
            conditions.push(`(c.is_anomaly = TRUE OR c.a1_rule_group IN ('A1_rule_vh', 'A1_rule_kt'))`);
        }

        // 2. Bộ lọc theo nhóm quy tắc Tầng 1 (A1_rule_vh / A1_rule_kt)
        const rawGroupFilter = a1_rule_group ?? group;
        let appliedGroupFilter = 'ALL';

        if (rawGroupFilter !== undefined && String(rawGroupFilter).trim() !== '') {
            const normGroup = String(rawGroupFilter).trim().toUpperCase();
            if (normGroup !== 'ALL') {
                let mappedGroup = normGroup;
                if (normGroup === 'VH' || normGroup === 'A1_RULE_VH') mappedGroup = 'A1_rule_vh';
                else if (normGroup === 'KT' || normGroup === 'A1_RULE_KT') mappedGroup = 'A1_rule_kt';
                else if (!VALID_A1_GROUPS.includes(normGroup)) {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số a1_rule_group không hợp lệ. Chỉ chấp nhận: ALL, A1_rule_vh, A1_rule_kt, NORMAL'
                    });
                }

                values.push(mappedGroup);
                conditions.push(`UPPER(c.a1_rule_group) = UPPER($${values.length})`);
                appliedGroupFilter = mappedGroup;
            }
        }

        // 3. Bộ lọc theo tỉnh hoặc mã tỉnh 3 ký tự cuối (CTO, BTE, AGG)
        const rawArea = province_code ?? province ?? area;
        let appliedAreaFilter = 'ALL';

        if (rawArea !== undefined && String(rawArea).trim() !== '') {
            const trimmedArea = String(rawArea).trim();
            if (trimmedArea.toUpperCase() !== 'ALL') {
                values.push(trimmedArea.toUpperCase());
                const codeIdx = values.length;
                values.push(`%${trimmedArea}%`);
                const textIdx = values.length;

                conditions.push(
                    `(UPPER(c.province_code) = $${codeIdx} OR UPPER(Right(c.cell_name, 3)) = $${codeIdx} OR c.province ILIKE $${textIdx} OR c.node_name ILIKE $${textIdx})`
                );
                appliedAreaFilter = trimmedArea;
            }
        }

        // 4. Bộ lọc theo cờ nguyên nhân gốc A4 (VD: A4_rrcfailure, A4_hoprepfailure)
        let appliedA4Filter = 'ALL';
        if (a4_flag !== undefined && String(a4_flag).trim() !== '') {
            const trimmedFlag = String(a4_flag).trim();
            if (trimmedFlag.toUpperCase() !== 'ALL') {
                values.push(trimmedFlag);
                conditions.push(`$${values.length} = ANY(c.a4_flags)`);
                appliedA4Filter = trimmedFlag;
            }
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        // Câu truy vấn không gian PostGIS kết hợp ST_ClusterDBSCAN, ST_DWithin và ST_AsGeoJSON:
        // - ST_ClusterDBSCAN(cell_geom, eps_degrees, 1) OVER () gom các Cell suy giảm trong bán kính $1 mét
        //   (quy đổi $1 / 111320.0 độ trên hệ tọa độ WGS 84 - EPSG:4326).
        // - ST_DWithin(cell_geom::geography, nb.cell_geom::geography, $1) đếm chính xác số Cell suy giảm lân cận theo mét.
        // - ST_AsGeoJSON(cell_geom)::json chuyển đổi tọa độ từng Cell sang chuẩn GeoJSON Geometry.
        const query = `
            WITH filtered_cells AS (
                SELECT
                    c.id,
                    c.station_id,
                    c.node_name,
                    c.cell_name,
                    c.enodeb_id,
                    c.cell_id,
                    c.province,
                    COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                    c.latitude,
                    c.longitude,
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom,
                    c.cssr,
                    c.service_drop_all,
                    c.traffic_gb,
                    c.traffic_percent_hour,
                    c.user_dl_avg_thput,
                    c.user_dl_avg_thput_percent_hour,
                    c.a1_rule_group,
                    COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
                    c.is_anomaly,
                    c.sta_datetime
                FROM network_cells c
                ${whereClause}
            ),
            clustered_cells AS (
                SELECT
                    fc.*,
                    ST_ClusterDBSCAN(fc.cell_geom, $1 / 111320.0, 1) OVER () AS cluster_id,
                    (
                        SELECT COUNT(*)::int
                        FROM filtered_cells nb
                        WHERE ST_DWithin(fc.cell_geom::geography, nb.cell_geom::geography, $1)
                    ) AS nearby_degraded_count,
                    ST_AsGeoJSON(fc.cell_geom)::json AS geometry
                FROM filtered_cells fc
            )
            SELECT *
            FROM clustered_cells
            ORDER BY cluster_id ASC, id ASC;
        `;

        const result = await db.query(query, values);

        // Gom nhóm các bản ghi Cell theo cluster_id để tạo GeoJSON Feature cho từng Khu vực suy giảm
        const clusterMap = new Map();

        result.rows.forEach((row) => {
            const cid = row.cluster_id ?? 0;
            if (!clusterMap.has(cid)) {
                clusterMap.set(cid, []);
            }
            clusterMap.get(cid).push(row);
        });

        const clusterFeatures = [];
        let sequentialClusterNumber = 1;

        for (const [, rawCells] of clusterMap.entries()) {
            // Áp dụng điều kiện số lượng Cell suy giảm tối thiểu trong 1 cụm (min_cells)
            if (rawCells.length < minCellsPerCluster) {
                continue;
            }

            const clusterIndex = sequentialClusterNumber++;
            const firstCell = rawCells[0];
            const provinceName = firstCell.province;
            const provinceCode = firstCell.province_code || String(firstCell.cell_name || '').slice(-3);

            // Tính tọa độ tâm cụm (Centroid) và bán kính bao phủ thực tế của khu vực suy giảm
            const centerLat = Number(
                (rawCells.reduce((sum, c) => sum + Number(c.latitude), 0) / rawCells.length).toFixed(6)
            );
            const centerLng = Number(
                (rawCells.reduce((sum, c) => sum + Number(c.longitude), 0) / rawCells.length).toFixed(6)
            );
            const maxSpreadMeters = Number(
                rawCells
                    .reduce((maxDist, c) => {
                        const dist = calculateHaversineMeters(
                            centerLat,
                            centerLng,
                            Number(c.latitude),
                            Number(c.longitude)
                        );
                        return Math.max(maxDist, dist);
                    }, 0)
                    .toFixed(1)
            );
            // Đảm bảo bán kính vùng phủ (radius_meters) luôn bao trọn toàn bộ Cell lỗi trong cụm
            const baseClusterRadius = Math.max(1200, rawCells.length * 800);
            const computedRadiusMeters = Math.round(
                Math.max(
                    Math.min(baseClusterRadius, clusterRadiusMeters),
                    maxSpreadMeters + 450
                )
            );

            // Chuẩn hóa danh sách các Cell lỗi bên trong cụm kèm chẩn đoán A1 & A4
            const degradedCells = rawCells.map((cell) => {
                const a1Meta = A1_GROUP_METADATA[cell.a1_rule_group] || A1_GROUP_METADATA.NORMAL;
                const triggeredA1 = evaluateCellA1Anomalies(cell);
                const a4Diagnoses = decodeA4Flags(cell.a4_flags);
                const cellScore = calculateCellRiskScore(cell);

                return {
                    id: cell.id,
                    station_id: cell.station_id,
                    node_name: cell.node_name,
                    cell_name: cell.cell_name,
                    enodeb_id: cell.enodeb_id,
                    cell_id: cell.cell_id,
                    province: cell.province,
                    province_code: cell.province_code,
                    latitude: Number(cell.latitude),
                    longitude: Number(cell.longitude),
                    position: [Number(cell.latitude), Number(cell.longitude)],
                    geometry: typeof cell.geometry === 'string' ? JSON.parse(cell.geometry) : cell.geometry,
                    cssr: Number(cell.cssr),
                    service_drop_all: Number(cell.service_drop_all),
                    traffic_gb: Number(cell.traffic_gb),
                    traffic_percent_hour: Number(cell.traffic_percent_hour),
                    user_dl_avg_thput: Number(cell.user_dl_avg_thput),
                    user_dl_avg_thput_percent_hour: Number(cell.user_dl_avg_thput_percent_hour),
                    a1_rule_group: cell.a1_rule_group,
                    a1_group_name_vn: a1Meta.group_name_vn,
                    severity: a1Meta.severity,
                    risk_level: a1Meta.risk_level,
                    risk_color: a1Meta.color,
                    risk_score: cellScore,
                    triggered_a1_rules: triggeredA1,
                    a4_flags: cell.a4_flags || [],
                    a4_diagnoses: a4Diagnoses,
                    nearby_degraded_count: Number(cell.nearby_degraded_count) || rawCells.length,
                    is_anomaly: Boolean(cell.is_anomaly),
                    sta_datetime: cell.sta_datetime
                };
            });

            // Thống kê tổng hợp cấp cụm (Khu vực suy giảm chất lượng mạng)
            const vhCount = degradedCells.filter((c) => c.a1_rule_group === 'A1_rule_vh').length;
            const ktCount = degradedCells.filter((c) => c.a1_rule_group === 'A1_rule_kt').length;
            const affectedNodes = [...new Set(degradedCells.map((c) => c.node_name))];
            const allA4Flags = [...new Set(degradedCells.flatMap((c) => c.a4_flags))];
            const clusterA4Diagnoses = decodeA4Flags(allA4Flags);

            // Kiểm tra cảnh báo liên đới Handover sang Cell lân cận theo quy chuẩn File 2
            const neighborHandoverIssue = allA4Flags.some(
                (flag) => flag === 'A4_hoprepfailure' || flag === 'A4_hoexefailure'
            );

            let dominantRuleGroup = 'NORMAL';
            let dominantGroupLabelVn = 'Bình thường';
            let clusterColor = '#22c55e';

            if (vhCount > 0 && ktCount > 0) {
                dominantRuleGroup = 'A1_rule_vh';
                dominantGroupLabelVn = 'Kết hợp Vận hành & Kỹ thuật';
                clusterColor = '#ef4444';
            } else if (vhCount > 0) {
                dominantRuleGroup = 'A1_rule_vh';
                dominantGroupLabelVn = 'Nhóm Vận hành (A1_rule_vh)';
                clusterColor = '#ef4444';
            } else if (ktCount > 0) {
                dominantRuleGroup = 'A1_rule_kt';
                dominantGroupLabelVn = 'Nhóm Kỹ thuật (A1_rule_kt)';
                clusterColor = '#f97316';
            }

            const avgCssr = Number(
                (degradedCells.reduce((s, c) => s + c.cssr, 0) / degradedCells.length).toFixed(2)
            );
            const avgDrop = Number(
                (degradedCells.reduce((s, c) => s + c.service_drop_all, 0) / degradedCells.length).toFixed(2)
            );
            const totalTrafficGb = Number(
                degradedCells.reduce((s, c) => s + c.traffic_gb, 0).toFixed(2)
            );
            const avgThput = Number(
                (degradedCells.reduce((s, c) => s + c.user_dl_avg_thput, 0) / degradedCells.length).toFixed(2)
            );
            const maxCellScore = Math.max(...degradedCells.map((c) => c.risk_score));
            const clusterScore = Math.min(99, maxCellScore + (degradedCells.length > 1 ? 4 : 0));

            let recommendation = 'Theo dõi định kỳ các chỉ số KPI của cụm Cell.';
            if (neighborHandoverIssue) {
                recommendation =
                    'Cảnh báo lỗi Handover (A4_hoprepfailure / A4_hoexefailure) cao: Cần kiểm tra ngay thông số chuyển giao và tình trạng quá tải/lỗi của các Cell lân cận trong cụm.';
            } else if (vhCount > 0) {
                recommendation =
                    'Nhóm Vận hành (A1_rule_vh): Ưu tiên kiểm tra suy giảm CSSR và rớt dịch vụ E-RAB (A4_rrcfailure / A4_s1signallingfailure / A4_erabrelabnormal) tại các trạm trong khu vực.';
            } else if (ktCount > 0) {
                recommendation =
                    'Nhóm Kỹ thuật (A1_rule_kt): Kiểm tra nghẽn tài nguyên vô tuyến do lưu lượng tăng đột biến (A4_rrcincrease) và tối ưu thông lượng tải xuống User DL Throughput.';
            }

            const clusterCode = `CLUSTER_${provinceCode}_${String(clusterIndex).padStart(2, '0')}`;
            const clusterName = `Khu vực suy giảm mạng ${provinceName} (${affectedNodes.join(', ')})`;

            clusterFeatures.push({
                type: 'Feature',
                id: clusterIndex,
                geometry: {
                    type: 'Point',
                    coordinates: [centerLng, centerLat]
                },
                properties: {
                    cluster_id: clusterIndex,
                    cluster_code: clusterCode,
                    cluster_name: clusterName,
                    name: clusterName,
                    province: provinceName,
                    province_code: provinceCode,
                    center_lat: centerLat,
                    center_lng: centerLng,
                    center_latitude: centerLat,
                    center_longitude: centerLng,
                    radius_meters: computedRadiusMeters,
                    max_spread_meters: maxSpreadMeters,
                    cluster_type: degradedCells.length >= 2 ? 'MULTI_CELL_HOTSPOT' : 'SINGLE_CELL_ZONE',
                    cell_count: degradedCells.length,
                    degraded_cell_count: degradedCells.length,
                    error_cell_count: degradedCells.length,
                    node_count: affectedNodes.length,
                    affected_nodes: affectedNodes,
                    affected_cell_names: degradedCells.map((c) => c.cell_name),
                    risk_level: vhCount > 0 || ktCount > 0 ? 'HIGH' : 'LOW',
                    risk_label_vn: vhCount > 0 || ktCount > 0 ? 'Nguy cơ cao' : 'An toàn',
                    severity: vhCount > 0 || ktCount > 0 ? 'Cell_Critical' : 'Normal',
                    dominant_rule_group: dominantRuleGroup,
                    dominant_group_label_vn: dominantGroupLabelVn,
                    vh_cell_count: vhCount,
                    kt_cell_count: ktCount,
                    risk_color: clusterColor,
                    risk_score: clusterScore,
                    avg_kpi: {
                        avg_cssr: avgCssr,
                        avg_service_drop_all: avgDrop,
                        total_traffic_gb: totalTrafficGb,
                        avg_user_dl_thput: avgThput
                    },
                    a4_root_causes: allA4Flags,
                    a4_diagnoses: clusterA4Diagnoses,
                    neighbor_handover_issue: neighborHandoverIssue,
                    recommendation,
                    cells: degradedCells
                }
            });
        }

        const totalDegradedCells = clusterFeatures.reduce(
            (sum, feature) => sum + feature.properties.cell_count,
            0
        );

        const summary = {
            total_clusters: clusterFeatures.length,
            multi_cell_clusters: clusterFeatures.filter((f) => f.properties.cell_count >= 2).length,
            single_cell_clusters: clusterFeatures.filter((f) => f.properties.cell_count === 1).length,
            total_degraded_cells: totalDegradedCells,
            vh_alert_cells: clusterFeatures.reduce((s, f) => s + f.properties.vh_cell_count, 0),
            kt_alert_cells: clusterFeatures.reduce((s, f) => s + f.properties.kt_cell_count, 0),
            handover_warning_clusters: clusterFeatures.filter(
                (f) => f.properties.neighbor_handover_issue
            ).length
        };

        return res.status(200).json({
            status: 'success',
            message: `Gom cụm không gian PostGIS thành công: Phát hiện ${clusterFeatures.length} khu vực suy giảm chất lượng mạng (${totalDegradedCells} Cell lỗi)`,
            clustering_params: {
                algorithm: 'PostGIS ST_ClusterDBSCAN + ST_DWithin',
                radius_meters: clusterRadiusMeters,
                min_cells: minCellsPerCluster
            },
            filters: {
                area: appliedAreaFilter,
                a1_rule_group: appliedGroupFilter,
                a4_flag: appliedA4Filter,
                include_normal: shouldIncludeNormal
            },
            summary,
            total_clusters: clusterFeatures.length,
            total_degraded_cells: totalDegradedCells,
            data: {
                type: 'FeatureCollection',
                features: clusterFeatures
            }
        });

    } catch (error) {
        console.error('[SPATIAL ERROR getDegradedClustersGeoJSON]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn gom cụm không gian PostGIS trên bảng network_cells',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 2: XUẤT GEOJSON CHI TIẾT TỪNG CELL 4G LTE VNPT NET (1 TRẠM - 3 CELL)
 * ==============================================================================
 * Tuyến đường (Routes):
 * - GET /api/spatial/cells-geojson
 * - GET /api/spatial/vnpt-cells
 *
 * Tham số truy vấn hỗ trợ lọc:
 * - province / province_code / area: Lọc theo tỉnh hoặc mã tỉnh (CTO, BTE, AGG)
 * - a1_rule_group / group: Lọc theo nhóm lỗi ('A1_rule_vh', 'A1_rule_kt', 'NORMAL', 'ALL')
 * - is_anomaly: Lọc theo trạng thái bất thường ('true' / 'false')
 * - node_name: Lọc theo mã trạm eNodeB (VD: 4G-CRA032M-CTO)
 * - search: Tìm kiếm theo cell_name, node_name hoặc province
 */
const getVnptCellsGeoJSON = async (req, res) => {
    try {
        const {
            province,
            province_code,
            area,
            a1_rule_group,
            group,
            is_anomaly,
            node_name,
            search
        } = req.query;

        const conditions = [];
        const values = [];

        // 1. Lọc theo nhóm quy tắc A1
        const rawGroup = a1_rule_group ?? group;
        let appliedGroup = 'ALL';
        if (rawGroup !== undefined && String(rawGroup).trim() !== '') {
            const normGroup = String(rawGroup).trim().toUpperCase();
            if (normGroup !== 'ALL') {
                let mappedGroup = normGroup;
                if (normGroup === 'VH' || normGroup === 'A1_RULE_VH') mappedGroup = 'A1_rule_vh';
                else if (normGroup === 'KT' || normGroup === 'A1_RULE_KT') mappedGroup = 'A1_rule_kt';
                else if (normGroup === 'NORMAL') mappedGroup = 'NORMAL';
                else if (!VALID_A1_GROUPS.includes(normGroup)) {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số a1_rule_group không hợp lệ. Chỉ chấp nhận: ALL, A1_rule_vh, A1_rule_kt, NORMAL'
                    });
                }
                values.push(mappedGroup);
                conditions.push(`UPPER(a1_rule_group) = UPPER($${values.length})`);
                appliedGroup = mappedGroup;
            }
        }

        // 2. Lọc theo khu vực / mã tỉnh (CTO, BTE, AGG)
        const rawArea = province_code ?? province ?? area;
        let appliedArea = 'ALL';
        if (rawArea !== undefined && String(rawArea).trim() !== '') {
            const trimmedArea = String(rawArea).trim();
            if (trimmedArea.toUpperCase() !== 'ALL') {
                values.push(trimmedArea.toUpperCase());
                const codeIdx = values.length;
                values.push(`%${trimmedArea}%`);
                const textIdx = values.length;
                conditions.push(
                    `(UPPER(province_code) = $${codeIdx} OR UPPER(RIGHT(cell_name, 3)) = $${codeIdx} OR province ILIKE $${textIdx})`
                );
                appliedArea = trimmedArea;
            }
        }

        // 3. Lọc theo trạng thái bất thường (is_anomaly)
        let appliedAnomaly = 'ALL';
        if (is_anomaly !== undefined && String(is_anomaly).trim() !== '') {
            const normAnomaly = String(is_anomaly).trim().toLowerCase();
            if (normAnomaly !== 'all') {
                if (normAnomaly !== 'true' && normAnomaly !== 'false') {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số is_anomaly chỉ chấp nhận giá trị boolean: true hoặc false'
                    });
                }
                values.push(normAnomaly === 'true');
                conditions.push(`is_anomaly = $${values.length}`);
                appliedAnomaly = normAnomaly === 'true';
            }
        }

        // 4. Lọc theo mã trạm eNodeB (node_name)
        if (node_name !== undefined && String(node_name).trim() !== '') {
            values.push(String(node_name).trim());
            conditions.push(`UPPER(node_name) = UPPER($${values.length})`);
        }

        // 5. Tìm kiếm theo từ khóa (cell_name, node_name, province)
        let appliedSearch = '';
        if (search !== undefined && String(search).trim() !== '') {
            const trimmedSearch = String(search).trim();
            values.push(`%${trimmedSearch}%`);
            conditions.push(
                `(cell_name ILIKE $${values.length} OR node_name ILIKE $${values.length} OR province ILIKE $${values.length})`
            );
            appliedSearch = trimmedSearch;
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        const query = `
            SELECT
                id,
                station_id,
                node_name,
                cell_name,
                enodeb_id,
                cell_id,
                province,
                COALESCE(NULLIF(province_code, ''), RIGHT(cell_name, 3)) AS province_code,
                latitude,
                longitude,
                cssr,
                service_drop_all,
                traffic_gb,
                traffic_percent_hour,
                user_dl_avg_thput,
                user_dl_avg_thput_percent_hour,
                a1_rule_group,
                COALESCE(a4_flags, '{}'::text[]) AS a4_flags,
                is_anomaly,
                sta_datetime,
                ST_AsGeoJSON(
                    COALESCE(geom, ST_SetSRID(ST_MakePoint(longitude, latitude), 4326))
                )::json AS geometry
            FROM network_cells
            ${whereClause}
            ORDER BY id ASC;
        `;

        const result = await db.query(query, values);

        const features = result.rows.map((row) => {
            const a1Meta = A1_GROUP_METADATA[row.a1_rule_group] || A1_GROUP_METADATA.NORMAL;
            const triggeredA1 = evaluateCellA1Anomalies(row);
            const a4Diagnoses = decodeA4Flags(row.a4_flags);
            const riskScore = calculateCellRiskScore(row);

            return {
                type: 'Feature',
                id: row.id,
                geometry: typeof row.geometry === 'string' ? JSON.parse(row.geometry) : row.geometry,
                properties: {
                    id: row.id,
                    station_id: row.station_id,
                    node_name: row.node_name,
                    cell_name: row.cell_name,
                    station_code: row.cell_name,
                    station_name: `${row.cell_name} (${row.node_name})`,
                    enodeb_id: row.enodeb_id,
                    cell_id: row.cell_id,
                    province: row.province,
                    province_code: row.province_code,
                    latitude: Number(row.latitude),
                    longitude: Number(row.longitude),
                    cssr: Number(row.cssr),
                    service_drop_all: Number(row.service_drop_all),
                    traffic_gb: Number(row.traffic_gb),
                    traffic_percent_hour: Number(row.traffic_percent_hour),
                    user_dl_avg_thput: Number(row.user_dl_avg_thput),
                    user_dl_avg_thput_percent_hour: Number(row.user_dl_avg_thput_percent_hour),
                    a1_rule_group: row.a1_rule_group,
                    a1_group_name_vn: a1Meta.group_name_vn,
                    severity: a1Meta.severity,
                    risk_level: a1Meta.risk_level,
                    risk_label_vn: RISK_METADATA[a1Meta.risk_level]?.label_vn || 'An toàn',
                    risk_color: a1Meta.color,
                    risk_score: riskScore,
                    triggered_a1_rules: triggeredA1,
                    a4_flags: row.a4_flags || [],
                    a4_diagnoses: a4Diagnoses,
                    is_anomaly: Boolean(row.is_anomaly),
                    sta_datetime: row.sta_datetime
                }
            };
        });

        const summary = {
            total_cells: features.length,
            normal_cells: features.filter((f) => f.properties.a1_rule_group === 'NORMAL').length,
            vh_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_vh').length,
            kt_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_kt').length,
            anomaly_cells: features.filter((f) => f.properties.is_anomaly).length
        };

        return res.status(200).json({
            status: 'success',
            message: `Chuyển đổi tọa độ ${features.length} Cell 4G LTE chuẩn VNPT NET sang GeoJSON thành công`,
            filters: {
                area: appliedArea,
                a1_rule_group: appliedGroup,
                is_anomaly: appliedAnomaly,
                search: appliedSearch
            },
            summary,
            total_features: features.length,
            data: {
                type: 'FeatureCollection',
                features
            }
        });

    } catch (error) {
        console.error('[SPATIAL ERROR getVnptCellsGeoJSON]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi lấy dữ liệu GeoJSON của bảng network_cells',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 3: TRUY VẤN & LỌC DỮ LIỆU KHÔNG GIAN TRẠM PHÁT SÓNG CHUẨN GEOJSON
 * ==============================================================================
 * Tuyến đường (Route): GET /api/spatial/stations-geojson
 * Tương thích ngược 100% với bảng `stations` và hỗ trợ thêm tham số:
 * - ?mode=clusters (hoặc ?cluster=true): Tự động chuyển sang gom cụm Khu vực suy giảm VNPT NET
 * - ?source=cells (hoặc ?source=network_cells): Tự động lấy danh sách Cell 4G LTE VNPT NET
 */
const getStationsGeoJSON = async (req, res) => {
    try {
        const {
            mode,
            cluster,
            source,
            risk_level,
            risk,
            province,
            area,
            region,
            district,
            search,
            is_anomaly,
            bbox
        } = req.query;

        // Cho phép gọi trực tiếp chế độ gom cụm hoặc danh sách Cell qua tham số query
        if (
            String(mode || '').toLowerCase() === 'clusters' ||
            String(cluster || '').toLowerCase() === 'true'
        ) {
            return getDegradedClustersGeoJSON(req, res);
        }

        if (['cells', 'network_cells', 'vnpt_cells'].includes(String(source || '').toLowerCase())) {
            return getVnptCellsGeoJSON(req, res);
        }

        const conditions = [];
        const values = [];

        // 1. Bộ lọc theo mức độ rủi ro (hỗ trợ cả ?risk_level=... và ?risk=..., bỏ qua nếu là 'ALL')
        const rawRiskFilter = risk_level !== undefined ? risk_level : risk;
        let appliedRiskFilter = 'ALL';

        if (rawRiskFilter !== undefined && String(rawRiskFilter).trim() !== '') {
            const normalizedRiskInput = String(rawRiskFilter).trim().toUpperCase();

            if (normalizedRiskInput !== 'ALL') {
                const riskLevels = normalizedRiskInput
                    .split(',')
                    .map((item) => item.trim())
                    .filter(Boolean);

                const invalidLevels = riskLevels.filter((lvl) => !VALID_RISK_LEVELS.includes(lvl));
                if (invalidLevels.length > 0) {
                    return res.status(400).json({
                        status: 'error',
                        message: `Tham số risk_level không hợp lệ. Chỉ chấp nhận: ALL, ${VALID_RISK_LEVELS.join(', ')}`
                    });
                }

                if (riskLevels.length === 1) {
                    values.push(riskLevels[0]);
                    conditions.push(`UPPER(risk_level) = $${values.length}`);
                    appliedRiskFilter = riskLevels[0];
                } else if (riskLevels.length > 1) {
                    values.push(riskLevels);
                    conditions.push(`UPPER(risk_level) = ANY($${values.length}::text[])`);
                    appliedRiskFilter = riskLevels.join(',');
                }
            }
        }

        // 2. Bộ lọc theo khu vực địa lý (hỗ trợ province, area, region, district)
        const rawAreaFilter = province ?? area ?? region ?? district;
        let appliedAreaFilter = 'ALL';

        if (rawAreaFilter !== undefined && String(rawAreaFilter).trim() !== '') {
            const trimmedArea = String(rawAreaFilter).trim();
            if (trimmedArea.toUpperCase() !== 'ALL') {
                values.push(`%${trimmedArea}%`);
                conditions.push(
                    `(province ILIKE $${values.length} OR station_name ILIKE $${values.length})`
                );
                appliedAreaFilter = trimmedArea;
            }
        }

        // 3. Bộ lọc từ khóa tìm kiếm theo tên trạm hoặc mã trạm (đồng bộ với Sidebar.jsx)
        let appliedSearchFilter = '';
        if (search !== undefined && String(search).trim() !== '') {
            const trimmedSearch = String(search).trim();
            values.push(`%${trimmedSearch}%`);
            conditions.push(
                `(station_name ILIKE $${values.length} OR station_code ILIKE $${values.length} OR province ILIKE $${values.length})`
            );
            appliedSearchFilter = trimmedSearch;
        }

        // 4. Bộ lọc theo cờ cảnh báo bất thường AI (is_anomaly: true / false)
        let appliedAnomalyFilter = 'ALL';
        if (is_anomaly !== undefined && String(is_anomaly).trim() !== '') {
            const normalizedAnomaly = String(is_anomaly).trim().toLowerCase();
            if (normalizedAnomaly !== 'all') {
                if (normalizedAnomaly !== 'true' && normalizedAnomaly !== 'false') {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số is_anomaly chỉ chấp nhận giá trị boolean: true hoặc false'
                    });
                }
                values.push(normalizedAnomaly === 'true');
                conditions.push(`is_anomaly = $${values.length}`);
                appliedAnomalyFilter = normalizedAnomaly === 'true';
            }
        }

        // 5. Bộ lọc khung nhìn không gian PostGIS Bounding Box (?bbox=minLng,minLat,maxLng,maxLat)
        if (bbox !== undefined && String(bbox).trim() !== '') {
            const bboxParts = String(bbox)
                .split(',')
                .map((coord) => parseFloat(coord.trim()));

            if (bboxParts.length !== 4 || bboxParts.some((coord) => isNaN(coord))) {
                return res.status(400).json({
                    status: 'error',
                    message: 'Tham số bbox không hợp lệ. Định dạng chuẩn: minLng,minLat,maxLng,maxLat'
                });
            }

            const [minLng, minLat, maxLng, maxLat] = bboxParts;
            values.push(minLng, minLat, maxLng, maxLat);
            const p1 = values.length - 3;
            const p2 = values.length - 2;
            const p3 = values.length - 1;
            const p4 = values.length;

            conditions.push(
                `ST_Intersects(COALESCE(geom, ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)), ST_MakeEnvelope($${p1}, $${p2}, $${p3}, $${p4}, 4326))`
            );
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        // Câu truy vấn không gian PostGIS chuyển đổi tọa độ trạm sang chuẩn GeoJSON Geometry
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
                updated_at,
                ST_AsGeoJSON(
                    COALESCE(geom, ST_SetSRID(ST_MakePoint(longitude, latitude), 4326))
                )::json AS geometry
            FROM stations
            ${whereClause}
            ORDER BY id ASC;
        `;

        const result = await db.query(query, values);

        // Chuẩn hóa kết quả theo cấu trúc GeoJSON FeatureCollection (RFC 7946)
        const features = result.rows.map((row) => {
            const riskKey = String(row.risk_level || 'LOW').toUpperCase();
            const riskMeta = RISK_METADATA[riskKey] || RISK_METADATA.LOW;
            const riskScore = calculateStationRiskScore(row);

            return {
                type: 'Feature',
                id: row.id,
                geometry: typeof row.geometry === 'string' ? JSON.parse(row.geometry) : row.geometry,
                properties: {
                    id: row.id,
                    station_code: row.station_code,
                    station_name: row.station_name,
                    province: row.province,
                    latitude: row.latitude,
                    longitude: row.longitude,
                    latency_ms: row.latency_ms,
                    packet_loss_rate: row.packet_loss_rate,
                    jitter_ms: row.jitter_ms,
                    throughput_mbps: row.throughput_mbps,
                    risk_level: row.risk_level,
                    risk_label_vn: riskMeta.label_vn,
                    risk_color: riskMeta.color,
                    risk_score: riskScore,
                    is_anomaly: row.is_anomaly,
                    updated_at: row.updated_at
                }
            };
        });

        // Thống kê nhanh số lượng trạm theo mức độ rủi ro trong tập kết quả GeoJSON
        const summary = {
            total: features.length,
            high_risk: features.filter((f) => f.properties.risk_level === 'HIGH').length,
            medium_risk: features.filter((f) => f.properties.risk_level === 'MEDIUM').length,
            low_risk: features.filter((f) => f.properties.risk_level === 'LOW').length
        };

        const geojsonFeatureCollection = {
            type: 'FeatureCollection',
            features
        };

        return res.status(200).json({
            status: 'success',
            message: `Chuyển đổi tọa độ ${features.length} trạm phát sóng sang chuẩn GeoJSON thành công`,
            filters: {
                risk_level: appliedRiskFilter,
                area: appliedAreaFilter,
                search: appliedSearchFilter,
                is_anomaly: appliedAnomalyFilter
            },
            summary,
            total_features: features.length,
            data: geojsonFeatureCollection
        });

    } catch (error) {
        console.error('[SPATIAL ERROR getStationsGeoJSON]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi chuyển đổi dữ liệu trạm sang GeoJSON',
            details: error.message
        });
    }
};

/**
 * ==============================================================================
 * CHỨC NĂNG 4: QUÉT CÁC CELL 4G LÂN CẬN QUANH TÂM SỰ CỐ (POSTGIS ST_DWithin)
 * ==============================================================================
 * Tuyến đường (Route): GET /api/spatial/nearby-cells?lat=...&lng=...&radius=3000
 * Tham số truy vấn (Query Parameters):
 * - lat (bắt buộc): Vĩ độ tâm sự cố (-90 đến 90)
 * - lng (bắt buộc): Kinh độ tâm sự cố (-180 đến 180)
 * - radius (tùy chọn): Bán kính quét tính bằng mét (mặc định 3000m)
 * - exclude_cell (tùy chọn): Loại trừ mã Cell tâm sự cố nếu chỉ muốn xem Cell lân cận
 * - only_anomaly (tùy chọn): 'true' để chỉ lấy các Cell lân cận đang bất thường (mặc định 'false')
 * - a1_rule_group / group (tùy chọn): Lọc theo nhóm lỗi Tầng 1 ('A1_rule_vh', 'A1_rule_kt', 'NORMAL', 'ALL')
 * - limit (tùy chọn): Số lượng Cell tối đa trả về (mặc định 50, tối đa 200)
 *
 * Nghiệp vụ (Business Logic):
 * - Sử dụng hàm không gian PostGIS `ST_DWithin` và `ST_Distance` trên kiểu `GEOGRAPHY`
 *   (hệ tọa độ WGS 84 - EPSG:4326) để tính khoảng cách mặt cầu chính xác theo mét.
 * - Sắp xếp kết quả theo khoảng cách tăng dần (`distance_meters ASC`) để:
 *   1. Kiểm tra nguyên nhân lỗi chuyển vùng Handover (`A4_hoprepfailure`, `A4_hoexefailure`)
 *      sang các Cell lân cận (xác định Cell lân cận có đang quá tải/lỗi hay còn ổn định để san tải).
 *   2. Điều phối kỹ sư hiện trường tiếp cận trạm/Cell gần tâm sự cố nhất.
 */
const getNearbyCells = async (req, res) => {
    try {
        const {
            lat,
            lng,
            radius = 3000,
            exclude_cell,
            only_anomaly = 'false',
            a1_rule_group,
            group,
            limit = 50
        } = req.query;

        // 1. Kiểm tra hợp lệ tham số tọa độ bắt buộc
        if (lat === undefined || lng === undefined || String(lat).trim() === '' || String(lng).trim() === '') {
            return res.status(400).json({
                status: 'error',
                message: 'Vui lòng cung cấp đầy đủ tham số tọa độ tâm sự cố: lat (vĩ độ) và lng (kinh độ)'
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

        if (centerLat < -90 || centerLat > 90 || centerLng < -180 || centerLng > 180) {
            return res.status(400).json({
                status: 'error',
                message: 'Tọa độ không hợp lệ: lat phải thuộc [-90, 90] và lng phải thuộc [-180, 180]'
            });
        }

        if (searchRadiusMeters <= 0 || searchRadiusMeters > 500000) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số radius (mét) phải lớn hơn 0 và không vượt quá 500000 mét'
            });
        }

        const parsedLimit = parseInt(limit, 10);
        const safeLimit = isNaN(parsedLimit) || parsedLimit <= 0 ? 50 : Math.min(parsedLimit, 200);

        // $1 = centerLng (kinh độ X), $2 = centerLat (vĩ độ Y), $3 = searchRadiusMeters (mét)
        const values = [centerLng, centerLat, searchRadiusMeters];
        const conditions = [
            `ST_DWithin(
                COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))::geography,
                ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
                $3
            )`
        ];

        // 2. Loại trừ mã Cell gốc nếu người vận hành muốn xem thuần các Cell lân cận
        let appliedExcludeCell = '';
        if (exclude_cell !== undefined && String(exclude_cell).trim() !== '') {
            appliedExcludeCell = String(exclude_cell).trim();
            values.push(appliedExcludeCell);
            conditions.push(`UPPER(c.cell_name) <> UPPER($${values.length})`);
        }

        // 3. Tùy chọn chỉ lọc các Cell lân cận đang bất thường
        const normalizedOnlyAnomaly = String(only_anomaly).trim().toLowerCase();
        if (normalizedOnlyAnomaly !== 'true' && normalizedOnlyAnomaly !== 'false') {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số only_anomaly chỉ chấp nhận giá trị boolean: true hoặc false'
            });
        }
        const filterOnlyAnomaly = normalizedOnlyAnomaly === 'true';
        if (filterOnlyAnomaly) {
            conditions.push(`(c.is_anomaly = TRUE OR c.a1_rule_group IN ('A1_rule_vh', 'A1_rule_kt'))`);
        }

        // 4. Tùy chọn lọc theo nhóm lỗi Tầng 1 (A1_rule_vh / A1_rule_kt / NORMAL)
        const rawGroupFilter = a1_rule_group ?? group;
        let appliedGroupFilter = 'ALL';
        if (rawGroupFilter !== undefined && String(rawGroupFilter).trim() !== '') {
            const normGroup = String(rawGroupFilter).trim().toUpperCase();
            if (normGroup !== 'ALL') {
                let mappedGroup = normGroup;
                if (normGroup === 'VH' || normGroup === 'A1_RULE_VH') mappedGroup = 'A1_rule_vh';
                else if (normGroup === 'KT' || normGroup === 'A1_RULE_KT') mappedGroup = 'A1_rule_kt';
                else if (normGroup === 'NORMAL') mappedGroup = 'NORMAL';
                else if (!VALID_A1_GROUPS.includes(normGroup)) {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số a1_rule_group không hợp lệ. Chỉ chấp nhận: ALL, A1_rule_vh, A1_rule_kt, NORMAL'
                    });
                }

                values.push(mappedGroup);
                conditions.push(`UPPER(c.a1_rule_group) = UPPER($${values.length})`);
                appliedGroupFilter = mappedGroup;
            }
        }

        values.push(safeLimit);
        const limitPlaceholder = `$${values.length}`;

        const query = `
            SELECT
                c.id,
                c.station_id,
                c.node_name,
                c.cell_name,
                c.enodeb_id,
                c.cell_id,
                c.province,
                COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                c.latitude,
                c.longitude,
                c.cssr,
                c.service_drop_all,
                c.traffic_gb,
                c.traffic_percent_hour,
                c.user_dl_avg_thput,
                c.user_dl_avg_thput_percent_hour,
                c.a1_rule_group,
                COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
                c.is_anomaly,
                c.sta_datetime,
                ROUND(
                    ST_Distance(
                        COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))::geography,
                        ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
                    )::numeric,
                    1
                ) AS distance_meters,
                ST_AsGeoJSON(
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326))
                )::json AS geometry
            FROM network_cells c
            WHERE ${conditions.join(' AND ')}
            ORDER BY distance_meters ASC, c.id ASC
            LIMIT ${limitPlaceholder};
        `;

        const result = await db.query(query, values);

        const nearbyCells = result.rows.map((row) => {
            const a1Meta = A1_GROUP_METADATA[row.a1_rule_group] || A1_GROUP_METADATA.NORMAL;
            const triggeredA1 = evaluateCellA1Anomalies(row);
            const a4Flags = Array.isArray(row.a4_flags) ? row.a4_flags : [];
            const a4Diagnoses = decodeA4Flags(a4Flags);
            const riskScore = calculateCellRiskScore(row);
            const distanceMeters = Number(row.distance_meters) || 0;
            const hasHandoverIssue = a4Flags.some(
                (flag) => flag === 'A4_hoprepfailure' || flag === 'A4_hoexefailure'
            );
            const isHealthyNeighbor = !Boolean(row.is_anomaly) && row.a1_rule_group === 'NORMAL';

            return {
                id: row.id,
                station_id: row.station_id,
                node_name: row.node_name,
                cell_name: row.cell_name,
                enodeb_id: row.enodeb_id,
                cell_id: row.cell_id,
                province: row.province,
                province_code: row.province_code,
                latitude: Number(row.latitude),
                longitude: Number(row.longitude),
                position: [Number(row.latitude), Number(row.longitude)],
                geometry: typeof row.geometry === 'string' ? JSON.parse(row.geometry) : row.geometry,
                distance_meters: distanceMeters,
                distance_km: Number((distanceMeters / 1000).toFixed(3)),
                cssr: Number(row.cssr),
                service_drop_all: Number(row.service_drop_all),
                traffic_gb: Number(row.traffic_gb),
                traffic_percent_hour: Number(row.traffic_percent_hour),
                user_dl_avg_thput: Number(row.user_dl_avg_thput),
                user_dl_avg_thput_percent_hour: Number(row.user_dl_avg_thput_percent_hour),
                a1_rule_group: row.a1_rule_group,
                a1_group_name_vn: a1Meta.group_name_vn,
                severity: a1Meta.severity,
                risk_level: a1Meta.risk_level,
                risk_color: a1Meta.color,
                risk_score: riskScore,
                triggered_a1_rules: triggeredA1,
                a4_flags: a4Flags,
                a4_diagnoses: a4Diagnoses,
                has_handover_issue: hasHandoverIssue,
                handover_candidate: isHealthyNeighbor,
                is_anomaly: Boolean(row.is_anomaly),
                sta_datetime: row.sta_datetime
            };
        });

        const anomalyCellsCount = nearbyCells.filter((c) => c.is_anomaly).length;
        const normalCellsCount = nearbyCells.filter((c) => !c.is_anomaly).length;
        const vhAlertCellsCount = nearbyCells.filter((c) => c.a1_rule_group === 'A1_rule_vh').length;
        const ktAlertCellsCount = nearbyCells.filter((c) => c.a1_rule_group === 'A1_rule_kt').length;
        const handoverIssueCellsCount = nearbyCells.filter((c) => c.has_handover_issue).length;

        const nearestCell = nearbyCells[0] || null;
        const nearestHealthyCell = nearbyCells.find((c) => c.handover_candidate) || null;

        let dispatchRecommendation =
            'Không tìm thấy Cell 4G nào trong bán kính quét; thử mở rộng tham số radius.';
        if (nearbyCells.length > 0) {
            if (handoverIssueCellsCount > 0 || anomalyCellsCount >= 2) {
                dispatchRecommendation = nearestHealthyCell
                    ? `Phát hiện ${anomalyCellsCount} Cell suy giảm trong bán kính ${searchRadiusMeters}m. Ưu tiên kiểm tra chuyển vùng Handover và xem xét san tải sang Cell ổn định gần nhất: ${nearestHealthyCell.cell_name} (${nearestHealthyCell.distance_meters}m).`
                    : `Phát hiện ${anomalyCellsCount} Cell suy giảm tập trung trong bán kính ${searchRadiusMeters}m và chưa có Cell dự phòng ổn định gần đó. Cần điều phối khẩn cấp kỹ sư tới trạm ${nearestCell.node_name} (${nearestCell.distance_meters}m).`;
            } else if (anomalyCellsCount === 1) {
                dispatchRecommendation = `Có 1 Cell suy giảm cục bộ trong vùng quét. Kỹ sư tiếp cận trạm gần nhất ${nearestCell.node_name} (${nearestCell.distance_meters}m) để kiểm tra KPI vô tuyến.`;
            } else {
                dispatchRecommendation = `Toàn bộ ${nearbyCells.length} Cell 4G lân cận trong bán kính ${searchRadiusMeters}m đang vận hành ổn định, đủ điều kiện tiếp nhận chuyển vùng Handover.`;
            }
        }

        const geojson = {
            type: 'FeatureCollection',
            features: nearbyCells.map((cell) => ({
                type: 'Feature',
                id: cell.id,
                geometry: cell.geometry,
                properties: {
                    ...cell,
                    geometry: undefined
                }
            }))
        };

        return res.status(200).json({
            status: 'success',
            message: `Tìm thấy ${nearbyCells.length} Cell 4G trong bán kính ${searchRadiusMeters} mét quanh tâm sự cố`,
            center_point: {
                center_lat: centerLat,
                center_lng: centerLng,
                latitude: centerLat,
                longitude: centerLng
            },
            radius_meters: searchRadiusMeters,
            filters: {
                exclude_cell: appliedExcludeCell,
                only_anomaly: filterOnlyAnomaly,
                a1_rule_group: appliedGroupFilter,
                limit: safeLimit
            },
            total_found: nearbyCells.length,
            summary: {
                total_cells: nearbyCells.length,
                anomaly_cells: anomalyCellsCount,
                normal_cells: normalCellsCount,
                vh_alert_cells: vhAlertCellsCount,
                kt_alert_cells: ktAlertCellsCount,
                handover_issue_cells: handoverIssueCellsCount,
                nearest_cell: nearestCell
                    ? {
                          cell_name: nearestCell.cell_name,
                          node_name: nearestCell.node_name,
                          distance_meters: nearestCell.distance_meters,
                          a1_rule_group: nearestCell.a1_rule_group,
                          is_anomaly: nearestCell.is_anomaly
                      }
                    : null,
                nearest_healthy_cell: nearestHealthyCell
                    ? {
                          cell_name: nearestHealthyCell.cell_name,
                          node_name: nearestHealthyCell.node_name,
                          distance_meters: nearestHealthyCell.distance_meters
                      }
                    : null,
                dispatch_recommendation: dispatchRecommendation
            },
            data: nearbyCells,
            geojson
        });
    } catch (error) {
        console.error('[SPATIAL ERROR getNearbyCells]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi quét các Cell 4G lân cận',
            details: error.message
        });
    }
};

/**
 * Hàm chiếu điểm địa cầu (tương đương PostGIS ST_Project trên WGS 84)
 * Dùng cho chế độ dự phòng khi môi trường kiểm thử chưa bật Docker PostgreSQL/PostGIS.
 */
const projectDestinationPoint = (latDeg, lngDeg, distanceMeters, azimuthDeg) => {
    const R = 6371008.8;
    const angularDist = distanceMeters / R;
    const normalizedAzimuth = ((azimuthDeg % 360) + 360) % 360;
    const bearing = (normalizedAzimuth * Math.PI) / 180;
    const lat1 = (latDeg * Math.PI) / 180;
    const lng1 = (lngDeg * Math.PI) / 180;

    const sinLat1 = Math.sin(lat1);
    const cosLat1 = Math.cos(lat1);
    const sinAd = Math.sin(angularDist);
    const cosAd = Math.cos(angularDist);

    const lat2 = Math.asin(sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(bearing));
    const lng2 =
        lng1 +
        Math.atan2(
            Math.sin(bearing) * sinAd * cosLat1,
            cosAd - sinLat1 * Math.sin(lat2)
        );

    return [
        Number((lng2 * (180 / Math.PI)).toFixed(6)),
        Number((lat2 * (180 / Math.PI)).toFixed(6))
    ];
};

/**
 * Dựng đa giác GeoJSON hình quạt phủ sóng (Polygon khép kín) cho 1 Cell
 * từ tâm trạm (lat, lng), góc phương vị azimuth_deg, độ mở beamwidth_deg và bán kính radiusMeters.
 */
const buildSectorPolygonGeoJSON = (
    lat,
    lng,
    azimuthDeg,
    beamwidthDeg = DEFAULT_SECTOR_BEAMWIDTH_DEG,
    radiusMeters = DEFAULT_SECTOR_RADIUS_METERS,
    arcSteps = SECTOR_ARC_STEPS
) => {
    const centerPoint = [Number(Number(lng).toFixed(6)), Number(Number(lat).toFixed(6))];
    const startAngle = Number(azimuthDeg) - Number(beamwidthDeg) / 2;
    const stepAngle = Number(beamwidthDeg) / arcSteps;

    const ring = [centerPoint];
    for (let step = 0; step <= arcSteps; step += 1) {
        const angle = startAngle + stepAngle * step;
        ring.push(projectDestinationPoint(Number(lat), Number(lng), Number(radiusMeters), angle));
    }
    ring.push(centerPoint);

    return {
        type: 'Polygon',
        coordinates: [ring]
    };
};

/**
 * ==============================================================================
 * CHỨC NĂNG 5 (TÍNH NĂNG #6): SINH ĐA GIÁC GEOJSON QUẠT PHỦ SÓNG 3 CÁNH (SECTORS)
 * ==============================================================================
 * Tuyến đường (Routes):
 * - GET /api/spatial/sectors?province=...
 * - GET /api/spatial/sectors-geojson?province=...
 *
 * Tham số truy vấn tùy chọn (Query Parameters):
 * - province (hoặc province_code / area): Lọc theo mã tỉnh (CTO, BTE, AGG, HCM) hoặc tên tỉnh
 * - radius: Bán kính quạt phủ sóng tính bằng mét (mặc định 500 m, tối đa 10000 m)
 * - coverage_issue: Lọc theo phân loại vùng phủ ('ALL', 'COVERAGE_HOLE', 'CONGESTION', 'NONE')
 * - a1_rule_group / group: Lọc theo nhóm lỗi Tầng 1 ('ALL', 'A1_rule_vh', 'A1_rule_kt', 'NORMAL')
 * - node_name: Lọc theo tên trạm eNodeB
 *
 * Nghiệp vụ & Hình học PostGIS:
 * - Từ tọa độ trạm (geom), góc phương vị (azimuth_deg), góc mở búp sóng (beamwidth_deg = 65 độ)
 *   và bán kính mặc định 500 m, sử dụng PostGIS `ST_Project` nội suy cung tròn gồm 12 đoạn
 *   trong khoảng [azimuth_deg - beamwidth_deg/2, azimuth_deg + beamwidth_deg/2], khép kín về tâm
 *   bằng `ST_MakeLine` và dựng đa giác GeoJSON `Polygon` qua `ST_MakePolygon` + `ST_AsGeoJSON`.
 * - Thuộc tính trọng tâm: `cell_name`, `azimuth_deg`, `a1_rule_group`, `cqi_bad_ratio`, `coverage_issue`.
 */
const getSectorsGeoJSON = async (req, res) => {
    try {
        const {
            province,
            province_code,
            area,
            radius = DEFAULT_SECTOR_RADIUS_METERS,
            coverage_issue,
            a1_rule_group,
            group,
            node_name
        } = req.query;

        // 1. Xác thực bán kính quạt phủ sóng (mặc định 500 m)
        const sectorRadiusMeters = parseFloat(radius);
        if (isNaN(sectorRadiusMeters) || sectorRadiusMeters <= 0 || sectorRadiusMeters > 10000) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số radius (mét) của quạt phủ sóng phải là số dương trong khoảng (0, 10000]'
            });
        }

        // 2. Xác thực bộ lọc coverage_issue (nếu có)
        let appliedCoverageFilter = 'ALL';
        if (coverage_issue !== undefined && String(coverage_issue).trim() !== '') {
            const normCoverage = String(coverage_issue).trim().toUpperCase();
            if (normCoverage !== 'ALL') {
                if (!VALID_COVERAGE_ISSUES.includes(normCoverage)) {
                    return res.status(400).json({
                        status: 'error',
                        message: `Tham số coverage_issue không hợp lệ. Chỉ chấp nhận: ALL, ${VALID_COVERAGE_ISSUES.join(', ')}`
                    });
                }
                appliedCoverageFilter = normCoverage;
            }
        }

        // 3. Xác thực bộ lọc a1_rule_group (nếu có)
        const rawGroup = a1_rule_group ?? group;
        let appliedGroupFilter = 'ALL';
        if (rawGroup !== undefined && String(rawGroup).trim() !== '') {
            const normGroup = String(rawGroup).trim().toUpperCase();
            if (normGroup !== 'ALL') {
                let mappedGroup = normGroup;
                if (normGroup === 'VH' || normGroup === 'A1_RULE_VH') mappedGroup = 'A1_rule_vh';
                else if (normGroup === 'KT' || normGroup === 'A1_RULE_KT') mappedGroup = 'A1_rule_kt';
                else if (normGroup === 'NORMAL') mappedGroup = 'NORMAL';
                else if (!VALID_A1_GROUPS.includes(normGroup)) {
                    return res.status(400).json({
                        status: 'error',
                        message: 'Tham số a1_rule_group không hợp lệ. Chỉ chấp nhận: ALL, A1_rule_vh, A1_rule_kt, NORMAL'
                    });
                }
                appliedGroupFilter = mappedGroup;
            }
        }

        // 4. Chuẩn hóa bộ lọc tỉnh (province / province_code / area) và trạm (node_name)
        const rawProvince = province ?? province_code ?? area;
        let appliedProvinceFilter = 'ALL';
        if (rawProvince !== undefined && String(rawProvince).trim() !== '') {
            const trimmedProvince = String(rawProvince).trim();
            if (trimmedProvince.length > 80) {
                return res.status(400).json({
                    status: 'error',
                    message: 'Tham số province không hợp lệ (tối đa 80 ký tự)'
                });
            }
            if (trimmedProvince.toUpperCase() !== 'ALL') {
                appliedProvinceFilter = trimmedProvince;
            }
        }

        const appliedNodeFilter =
            node_name !== undefined && String(node_name).trim() !== ''
                ? String(node_name).trim()
                : '';

        // 5. Xây dựng điều kiện WHERE tham số hóa ($1 dành cho bán kính quạt trong ST_Project)
        const values = [sectorRadiusMeters];
        const conditions = [];

        if (appliedProvinceFilter !== 'ALL') {
            values.push(appliedProvinceFilter.toUpperCase());
            const codeIdx = values.length;
            values.push(`%${appliedProvinceFilter}%`);
            const textIdx = values.length;
            conditions.push(
                `(UPPER(c.province_code) = $${codeIdx} OR UPPER(RIGHT(c.cell_name, 3)) = $${codeIdx} OR c.province ILIKE $${textIdx})`
            );
        }

        if (appliedGroupFilter !== 'ALL') {
            values.push(appliedGroupFilter);
            conditions.push(`UPPER(COALESCE(c.a1_rule_group, 'NORMAL')) = UPPER($${values.length})`);
        }

        if (appliedCoverageFilter !== 'ALL') {
            values.push(appliedCoverageFilter);
            conditions.push(`UPPER(COALESCE(c.coverage_issue, 'NONE')) = $${values.length}`);
        }

        if (appliedNodeFilter !== '') {
            values.push(appliedNodeFilter);
            conditions.push(`UPPER(c.node_name) = UPPER($${values.length})`);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        // Câu truy vấn PostGIS sinh đa giác quạt phủ sóng bằng ST_Project + ST_MakePolygon + ST_AsGeoJSON
        const query = `
            WITH base_cells AS (
                SELECT
                    c.id,
                    c.node_name,
                    c.cell_name,
                    c.enodeb_id,
                    c.cell_id,
                    c.province,
                    COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                    c.latitude,
                    c.longitude,
                    COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
                    COALESCE(c.beamwidth_deg, ${DEFAULT_SECTOR_BEAMWIDTH_DEG}.0) AS beamwidth_deg,
                    COALESCE(c.cqi_avg, 12.5) AS cqi_avg,
                    COALESCE(c.cqi_bad_ratio, 0.0) AS cqi_bad_ratio,
                    COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
                    c.cssr,
                    c.service_drop_all,
                    c.traffic_gb,
                    c.traffic_percent_hour,
                    c.user_dl_avg_thput,
                    c.user_dl_avg_thput_percent_hour,
                    COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
                    COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
                    COALESCE(c.is_anomaly, FALSE) AS is_anomaly,
                    c.sta_datetime,
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom
                FROM network_cells c
                ${whereClause}
            )
            SELECT
                bc.id,
                bc.node_name,
                bc.cell_name,
                bc.enodeb_id,
                bc.cell_id,
                bc.province,
                bc.province_code,
                bc.latitude,
                bc.longitude,
                bc.azimuth_deg,
                bc.beamwidth_deg,
                bc.cqi_avg,
                bc.cqi_bad_ratio,
                bc.coverage_issue,
                bc.cssr,
                bc.service_drop_all,
                bc.traffic_gb,
                bc.traffic_percent_hour,
                bc.user_dl_avg_thput,
                bc.user_dl_avg_thput_percent_hour,
                bc.a1_rule_group,
                bc.a4_flags,
                bc.is_anomaly,
                bc.sta_datetime,
                ST_AsGeoJSON(
                    ST_MakePolygon(
                        ST_MakeLine(
                            ARRAY(
                                SELECT pt
                                FROM (
                                    SELECT 0 AS seq, bc.cell_geom AS pt
                                    UNION ALL
                                    SELECT
                                        step + 1 AS seq,
                                        ST_Project(
                                            bc.cell_geom::geography,
                                            $1::double precision,
                                            RADIANS(
                                                MOD(
                                                    MOD(
                                                        (bc.azimuth_deg - (bc.beamwidth_deg / 2.0) + (bc.beamwidth_deg * step / ${SECTOR_ARC_STEPS}.0))::numeric,
                                                        360
                                                    ) + 360,
                                                    360
                                                )::double precision
                                            )
                                        )::geometry AS pt
                                    FROM generate_series(0, ${SECTOR_ARC_STEPS}) AS step
                                    UNION ALL
                                    SELECT ${SECTOR_ARC_STEPS + 2} AS seq, bc.cell_geom AS pt
                                ) ring_points
                                ORDER BY seq ASC
                            )
                        )
                    )
                )::json AS geometry
            FROM base_cells bc
            ORDER BY bc.id ASC;
        `;

        let rows = [];
        let dataSource = 'PostgreSQL_PostGIS';

        try {
            const result = await db.query(query, values);
            rows = result.rows || [];
        } catch (dbErr) {
            // Cơ chế dự phòng đồng bộ 33 Cell v2 khi chưa bật Docker PostgreSQL/PostGIS
            dataSource = 'Fallback_Seed_Dataset';
            rows = FALLBACK_SECTOR_CELLS.filter((cell) => {
                if (appliedProvinceFilter !== 'ALL') {
                    const upperProv = appliedProvinceFilter.toUpperCase();
                    const matchesProv =
                        String(cell.province_code).toUpperCase() === upperProv ||
                        String(cell.cell_name).slice(-3).toUpperCase() === upperProv ||
                        String(cell.province).toUpperCase().includes(upperProv);
                    if (!matchesProv) return false;
                }
                if (
                    appliedGroupFilter !== 'ALL' &&
                    String(cell.a1_rule_group).toUpperCase() !== appliedGroupFilter.toUpperCase()
                ) {
                    return false;
                }
                if (
                    appliedCoverageFilter !== 'ALL' &&
                    String(cell.coverage_issue).toUpperCase() !== appliedCoverageFilter
                ) {
                    return false;
                }
                if (
                    appliedNodeFilter !== '' &&
                    String(cell.node_name).toUpperCase() !== appliedNodeFilter.toUpperCase()
                ) {
                    return false;
                }
                return true;
            }).map((cell) => ({
                ...cell,
                geometry: buildSectorPolygonGeoJSON(
                    cell.latitude,
                    cell.longitude,
                    cell.azimuth_deg,
                    cell.beamwidth_deg,
                    sectorRadiusMeters,
                    SECTOR_ARC_STEPS
                )
            }));
        }

        const features = rows.map((row) => {
            const azimuthDeg = parseSafeNumber(row.azimuth_deg, 0);
            const beamwidthDeg = parseSafeNumber(row.beamwidth_deg, DEFAULT_SECTOR_BEAMWIDTH_DEG);
            const cqiAvg = parseSafeNumber(row.cqi_avg, 12.5);
            const cqiBadRatio = parseSafeNumber(row.cqi_bad_ratio, 0);
            const coverageIssue = String(row.coverage_issue || 'NONE').toUpperCase();
            const a1RuleGroup = row.a1_rule_group || 'NORMAL';
            const a1Meta = A1_GROUP_METADATA[a1RuleGroup] || A1_GROUP_METADATA.NORMAL;
            const coverageMeta = COVERAGE_ISSUE_METADATA[coverageIssue] || COVERAGE_ISSUE_METADATA.NONE;

            const geometry =
                typeof row.geometry === 'string'
                    ? JSON.parse(row.geometry)
                    : row.geometry ||
                      buildSectorPolygonGeoJSON(
                          row.latitude,
                          row.longitude,
                          azimuthDeg,
                          beamwidthDeg,
                          sectorRadiusMeters,
                          SECTOR_ARC_STEPS
                      );

            // Màu quạt ưu tiên tách rõ Lõm sóng vật lý, Nghẽn tải và 2 nhóm lỗi A1
            const sectorColor =
                coverageIssue === 'COVERAGE_HOLE'
                    ? coverageMeta.color
                    : coverageIssue === 'CONGESTION'
                    ? coverageMeta.color
                    : a1Meta.color;

            return {
                type: 'Feature',
                id: row.id ?? row.cell_name,
                geometry,
                properties: {
                    id: row.id,
                    cell_name: row.cell_name,
                    node_name: row.node_name,
                    enodeb_id: row.enodeb_id,
                    cell_id: row.cell_id,
                    province: row.province,
                    province_code: row.province_code,
                    latitude: Number(row.latitude),
                    longitude: Number(row.longitude),
                    azimuth_deg: azimuthDeg,
                    beamwidth_deg: beamwidthDeg,
                    radius_meters: sectorRadiusMeters,
                    a1_rule_group: a1RuleGroup,
                    a1_group_name_vn: a1Meta.group_name_vn,
                    cqi_avg: cqiAvg,
                    cqi_bad_ratio: cqiBadRatio,
                    coverage_issue: coverageIssue,
                    coverage_issue_vn: coverageMeta.label_vn,
                    coverage_color: coverageMeta.color,
                    risk_level: a1Meta.risk_level,
                    risk_color: a1Meta.color,
                    sector_color: sectorColor,
                    cssr: parseSafeNumber(row.cssr, 99.5),
                    service_drop_all: parseSafeNumber(row.service_drop_all, 0.5),
                    traffic_gb: parseSafeNumber(row.traffic_gb, 4.0),
                    traffic_percent_hour: parseSafeNumber(row.traffic_percent_hour, 100.0),
                    user_dl_avg_thput: parseSafeNumber(row.user_dl_avg_thput, 42.0),
                    a4_flags: Array.isArray(row.a4_flags) ? row.a4_flags : [],
                    is_anomaly: Boolean(row.is_anomaly),
                    sta_datetime: row.sta_datetime || null
                }
            };
        });

        const summary = {
            total_sectors: features.length,
            coverage_hole_count: features.filter((f) => f.properties.coverage_issue === 'COVERAGE_HOLE').length,
            congestion_count: features.filter((f) => f.properties.coverage_issue === 'CONGESTION').length,
            normal_coverage_count: features.filter((f) => f.properties.coverage_issue === 'NONE').length,
            vh_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_vh').length,
            kt_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_kt').length
        };

        return res.status(200).json({
            status: 'success',
            message: `Sinh đa giác GeoJSON quạt phủ sóng cho ${features.length} Cell 4G LTE thành công`,
            data_source: dataSource,
            sector_params: {
                algorithm: 'PostGIS ST_Project + ST_MakePolygon',
                radius_meters: sectorRadiusMeters,
                default_beamwidth_deg: DEFAULT_SECTOR_BEAMWIDTH_DEG,
                arc_segments: SECTOR_ARC_STEPS
            },
            filters: {
                province: appliedProvinceFilter,
                a1_rule_group: appliedGroupFilter,
                coverage_issue: appliedCoverageFilter,
                node_name: appliedNodeFilter
            },
            summary,
            total_features: features.length,
            data: {
                type: 'FeatureCollection',
                features
            }
        });
    } catch (error) {
        console.error('[SPATIAL ERROR getSectorsGeoJSON]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi sinh đa giác quạt phủ sóng Cell',
            details: error.message
        });
    }
};

/**
 * Hàm tính góc phương vị mặt cầu (bearing, 0..360 độ theo chiều kim đồng hồ từ hướng Bắc)
 * từ tọa độ nguồn (lat1, lng1) tới tọa độ đích (lat2, lng2), tương đương DEGREES(ST_Azimuth(...)).
 */
const calculateForwardBearingDeg = (lat1, lng1, lat2, lng2) => {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const toDeg = (rad) => (rad * 180) / Math.PI;
    const phi1 = toRad(lat1);
    const phi2 = toRad(lat2);
    const dLng = toRad(lng2 - lng1);
    const y = Math.sin(dLng) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
};

/**
 * Hàm tính độ lệch góc vòng tròn nhỏ nhất giữa 2 góc phương vị (0..180 độ).
 */
const calculateCircularAngleDiffDeg = (angleA, angleB) => {
    const diff = (((Number(angleA) - Number(angleB)) % 360) + 540) % 360 - 180;
    return Math.abs(diff);
};

/**
 * Chuẩn hóa bản ghi cặp láng giềng Domino thành đối tượng luồng lan truyền kèm impact_score (0..1),
 * predicted_load_delta_pct và tọa độ nguồn -> đích (GeoJSON LineString & Leaflet positions).
 */
const evaluateDominoFlowPair = (pair, radiusMeters, maxAngleDiffDeg) => {
    const distanceM = Number(parseSafeNumber(pair.distance_m, 0).toFixed(1));
    const bearingAb = Number(parseSafeNumber(pair.bearing_ab, 0).toFixed(1));
    const sourceAngleDiff = Number(parseSafeNumber(pair.source_angle_diff, 0).toFixed(1));
    const targetAngleDiff = Number(parseSafeNumber(pair.target_angle_diff, 0).toFixed(1));
    const azimuthDiffDeg = Number(((sourceAngleDiff + targetAngleDiff) / 2).toFixed(1));
    const opposingAzimuthDiffDeg = Number(
        parseSafeNumber(
            pair.opposing_azimuth_diff_deg,
            calculateCircularAngleDiffDeg(
                pair.source_azimuth_deg,
                (parseSafeNumber(pair.target_azimuth_deg, 0) + 180) % 360
            )
        ).toFixed(1)
    );

    const sourceCoverage = String(pair.source_coverage_issue || 'NONE').toUpperCase();
    const sourceA1Group = pair.source_a1_rule_group || 'NORMAL';
    const sourceCssr = parseSafeNumber(pair.source_cssr, 95.0);
    const sourceDrop = parseSafeNumber(pair.source_service_drop_all, 1.0);
    const sourceTrafficGb = parseSafeNumber(pair.source_traffic_gb, 4.0);
    const sourceTrafficPct = parseSafeNumber(pair.source_traffic_percent_hour, 100.0);
    const sourceA4Flags = Array.isArray(pair.source_a4_flags) ? pair.source_a4_flags : [];

    const targetCoverage = String(pair.target_coverage_issue || 'NONE').toUpperCase();
    const targetA1Group = pair.target_a1_rule_group || 'NORMAL';
    const targetTrafficGb = parseSafeNumber(pair.target_traffic_gb, 4.0);
    const targetTrafficPct = parseSafeNumber(pair.target_traffic_percent_hour, 100.0);
    const targetIsAnomaly = Boolean(pair.target_is_anomaly);

    // 4 thành phần chuẩn hóa [0..1] tính điểm tác động Domino (impact_score trong đoạn 0..1)
    const proximityFactor = Math.max(0, Math.min(1, 1 - distanceM / radiusMeters));
    const alignmentFactor = Math.max(0, Math.min(1, 1 - azimuthDiffDeg / maxAngleDiffDeg));

    let sourceSeverityFactor = 0.6;
    if (sourceCoverage === 'CONGESTION') {
        sourceSeverityFactor = Math.min(1, Math.max(0.65, sourceTrafficPct / 500.0));
    } else {
        const vhIntensity = (100.0 - sourceCssr) / 15.0 + sourceDrop / 20.0;
        const holeBonus = sourceCoverage === 'COVERAGE_HOLE' ? 0.15 : 0;
        sourceSeverityFactor = Math.min(1, Math.max(0.55, vhIntensity) + holeBonus);
    }

    const hasHandoverFlag = sourceA4Flags.some(
        (flag) => flag === 'A4_hoprepfailure' || flag === 'A4_hoexefailure'
    );
    const targetLoadPressure = Math.min(1, Math.max(0, targetTrafficPct / 120.0));
    const handoverPressureFactor = hasHandoverFlag
        ? Math.min(1, 0.55 + 0.45 * targetLoadPressure)
        : Math.min(1, 0.4 * targetLoadPressure + (targetIsAnomaly ? 0.35 : 0.1));

    const rawImpactScore =
        0.35 * proximityFactor +
        0.3 * alignmentFactor +
        0.2 * sourceSeverityFactor +
        0.15 * handoverPressureFactor;
    const impactScore = Number(Math.min(1, Math.max(0, rawImpactScore)).toFixed(4));

    const impactLevel = impactScore >= 0.75 ? 'HIGH' : impactScore >= 0.4 ? 'MEDIUM' : 'LOW';
    const impactMeta = DOMINO_IMPACT_METADATA[impactLevel];

    // Ước lượng lưu lượng tràn sang Cell đích và tỷ lệ phần trăm tăng tải dự kiến (predicted_load_delta_pct)
    const spilloverRatio = (sourceCoverage === 'CONGESTION' ? 0.3 : 0.22) * impactScore;
    const predictedSpilloverGb = Number((sourceTrafficGb * spilloverRatio).toFixed(2));
    const predictedLoadDeltaPct = Number(
        Math.min(100, (predictedSpilloverGb / Math.max(1.0, targetTrafficGb)) * 100).toFixed(1)
    );
    const predictedTargetTrafficGb = Number((targetTrafficGb + predictedSpilloverGb).toFixed(2));
    const predictedTargetLoadPct = Number((targetTrafficPct + predictedLoadDeltaPct).toFixed(1));

    const sourceLat = Number(pair.source_lat);
    const sourceLng = Number(pair.source_lng);
    const targetLat = Number(pair.target_lat);
    const targetLng = Number(pair.target_lng);

    const geometry =
        typeof pair.geometry === 'string'
            ? JSON.parse(pair.geometry)
            : pair.geometry || {
                  type: 'LineString',
                  coordinates: [
                      [sourceLng, sourceLat],
                      [targetLng, targetLat]
                  ]
              };

    const flowId = `${pair.source_cell}__TO__${pair.target_cell}`;

    return {
        id: flowId,
        source_cell: pair.source_cell,
        source_node: pair.source_node,
        source_province: pair.source_province,
        source_province_code: pair.source_province_code,
        source_lat: sourceLat,
        source_lng: sourceLng,
        source_azimuth_deg: parseSafeNumber(pair.source_azimuth_deg, 0),
        source_beamwidth_deg: parseSafeNumber(pair.source_beamwidth_deg, DEFAULT_SECTOR_BEAMWIDTH_DEG),
        source_coverage_issue: sourceCoverage,
        source_a1_rule_group: sourceA1Group,
        source_traffic_gb: sourceTrafficGb,
        source_traffic_percent_hour: sourceTrafficPct,
        source_a4_flags: sourceA4Flags,
        target_cell: pair.target_cell,
        target_node: pair.target_node,
        target_province: pair.target_province,
        target_province_code: pair.target_province_code,
        target_lat: targetLat,
        target_lng: targetLng,
        target_azimuth_deg: parseSafeNumber(pair.target_azimuth_deg, 0),
        target_beamwidth_deg: parseSafeNumber(pair.target_beamwidth_deg, DEFAULT_SECTOR_BEAMWIDTH_DEG),
        target_coverage_issue: targetCoverage,
        target_a1_rule_group: targetA1Group,
        target_traffic_gb: targetTrafficGb,
        target_traffic_percent_hour: targetTrafficPct,
        target_is_anomaly: targetIsAnomaly,
        distance_m: distanceM,
        distance_meters: distanceM,
        bearing_ab: bearingAb,
        source_angle_diff: sourceAngleDiff,
        target_angle_diff: targetAngleDiff,
        azimuth_diff_deg: azimuthDiffDeg,
        opposing_azimuth_diff_deg: opposingAzimuthDiffDeg,
        has_handover_flag: hasHandoverFlag,
        impact_score: impactScore,
        impact_level: impactLevel,
        impact_label_vn: impactMeta.label_vn,
        impact_color: impactMeta.color,
        predicted_load_delta_pct: predictedLoadDeltaPct,
        predicted_spillover_gb: predictedSpilloverGb,
        predicted_target_traffic_gb: predictedTargetTrafficGb,
        predicted_target_load_pct: predictedTargetLoadPct,
        source: {
            cell_name: pair.source_cell,
            node_name: pair.source_node,
            province: pair.source_province,
            province_code: pair.source_province_code,
            latitude: sourceLat,
            longitude: sourceLng,
            position: [sourceLat, sourceLng],
            azimuth_deg: parseSafeNumber(pair.source_azimuth_deg, 0),
            coverage_issue: sourceCoverage,
            a1_rule_group: sourceA1Group
        },
        target: {
            cell_name: pair.target_cell,
            node_name: pair.target_node,
            province: pair.target_province,
            province_code: pair.target_province_code,
            latitude: targetLat,
            longitude: targetLng,
            position: [targetLat, targetLng],
            azimuth_deg: parseSafeNumber(pair.target_azimuth_deg, 0),
            coverage_issue: targetCoverage,
            a1_rule_group: targetA1Group
        },
        positions: [
            [sourceLat, sourceLng],
            [targetLat, targetLng]
        ],
        geometry
    };
};

/**
 * ==============================================================================
 * CHỨC NĂNG 6 (TÍNH NĂNG #1): CẢNH BÁO HIỆU ỨNG DOMINO LAN TRUYỀN NGHẼN SÓNG
 * ==============================================================================
 * Tuyến đường (Routes):
 * - GET /api/spatial/domino?province=...&radius=3000
 * - GET /api/spatial/domino-flow?province=...&radius=3000
 *
 * Tham số truy vấn tùy chọn (Query Parameters):
 * - province (hoặc province_code / area): Lọc theo mã tỉnh (CTO, BTE, AGG, HCM) hoặc tên tỉnh
 * - radius: Bán kính quét trạm/Cell hàng xóm tính bằng mét (mặc định 3000 m, tối đa 50000 m)
 * - max_angle_diff: Độ lệch góc phương vị đối diện tối đa cho mỗi búp sóng (mặc định 65 độ, tối đa 180 độ)
 * - cell_name: Lọc luồng Domino xuất phát từ 1 Cell nguồn cụ thể
 * - min_impact: Lọc chỉ giữ các luồng có impact_score >= min_impact (trong [0, 1], mặc định 0)
 * - limit: Số luồng Domino tối đa trả về (mặc định 100, tối đa 200)
 *
 * Nghiệp vụ & Hình học PostGIS:
 * - Tìm các Cell nguồn đang ở trạng thái CONGESTION hoặc A1_rule_vh.
 * - Dùng PostGIS ST_DWithin(a.geom::geography, b.geom::geography, $1) tìm Cell khác trạm trong bán kính radius.
 * - Dùng ST_Azimuth kiểm tra góc chiếu từ nguồn -> đích và góc đối diện từ đích -> nguồn.
 * - Tính impact_score (0..1), predicted_load_delta_pct, kèm tọa độ nguồn -> đích (GeoJSON LineString).
 * - Có cơ chế dự phòng Offline trên tập 33 Cell đồng bộ khi chưa bật Docker PostgreSQL/PostGIS.
 */
const getDominoFlow = async (req, res) => {
    try {
        const {
            province,
            province_code,
            area,
            radius = DEFAULT_DOMINO_RADIUS_METERS,
            max_angle_diff = DEFAULT_DOMINO_MAX_ANGLE_DIFF_DEG,
            cell_name,
            min_impact = 0,
            limit = 100
        } = req.query;

        // 1. Xác thực tham số radius (mét)
        const radiusMeters = parseFloat(radius);
        if (isNaN(radiusMeters) || radiusMeters <= 0 || radiusMeters > 50000) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số radius (mét) của Domino phải là số dương trong khoảng (0, 50000]'
            });
        }

        // 2. Xác thực ngưỡng lệch góc phương vị đối diện (độ)
        const maxAngleDiffDeg = parseFloat(max_angle_diff);
        if (isNaN(maxAngleDiffDeg) || maxAngleDiffDeg <= 0 || maxAngleDiffDeg > 180) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số max_angle_diff (độ) phải nằm trong khoảng (0, 180]'
            });
        }

        // 3. Xác thực ngưỡng min_impact (0..1)
        const minImpactScore = parseFloat(min_impact);
        if (isNaN(minImpactScore) || minImpactScore < 0 || minImpactScore > 1) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số min_impact phải nằm trong khoảng [0, 1]'
            });
        }

        // 4. Chuẩn hóa bộ lọc tỉnh, cell_name và limit
        const rawProvince = province ?? province_code ?? area;
        let appliedProvinceFilter = 'ALL';
        if (rawProvince !== undefined && String(rawProvince).trim() !== '') {
            const trimmedProvince = String(rawProvince).trim();
            if (trimmedProvince.length > 80) {
                return res.status(400).json({
                    status: 'error',
                    message: 'Tham số province không hợp lệ (tối đa 80 ký tự)'
                });
            }
            if (trimmedProvince.toUpperCase() !== 'ALL') {
                appliedProvinceFilter = trimmedProvince;
            }
        }

        const appliedCellFilter =
            cell_name !== undefined && String(cell_name).trim() !== ''
                ? String(cell_name).trim()
                : '';

        const parsedLimit = parseInt(limit, 10);
        const safeLimit = isNaN(parsedLimit) || parsedLimit <= 0 ? 100 : Math.min(parsedLimit, 200);

        // 5. Xây dựng điều kiện WHERE tham số hóa ($1 = radiusMeters, $2 = maxAngleDiffDeg)
        const values = [radiusMeters, maxAngleDiffDeg];
        const sourceConditions = [];

        if (appliedProvinceFilter !== 'ALL') {
            values.push(appliedProvinceFilter.toUpperCase());
            const codeIdx = values.length;
            values.push(`%${appliedProvinceFilter}%`);
            const textIdx = values.length;
            sourceConditions.push(
                `(UPPER(c.province_code) = $${codeIdx} OR UPPER(RIGHT(c.cell_name, 3)) = $${codeIdx} OR c.province ILIKE $${textIdx})`
            );
        }

        if (appliedCellFilter !== '') {
            values.push(appliedCellFilter);
            sourceConditions.push(`UPPER(c.cell_name) = UPPER($${values.length})`);
        }

        const extraSourceWhere =
            sourceConditions.length > 0 ? `AND ${sourceConditions.join(' AND ')}` : '';

        const query = `
            WITH source_cells AS (
                SELECT
                    c.id,
                    c.node_name,
                    c.cell_name,
                    c.province,
                    COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                    c.latitude,
                    c.longitude,
                    COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
                    COALESCE(c.beamwidth_deg, ${DEFAULT_SECTOR_BEAMWIDTH_DEG}.0) AS beamwidth_deg,
                    COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
                    c.cssr,
                    c.service_drop_all,
                    c.traffic_gb,
                    c.traffic_percent_hour,
                    COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
                    COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
                    COALESCE(c.is_anomaly, FALSE) AS is_anomaly,
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom
                FROM network_cells c
                WHERE (
                    UPPER(COALESCE(c.coverage_issue, 'NONE')) = 'CONGESTION'
                    OR UPPER(COALESCE(c.a1_rule_group, 'NORMAL')) = 'A1_RULE_VH'
                )
                ${extraSourceWhere}
            ),
            target_cells AS (
                SELECT
                    c.id,
                    c.node_name,
                    c.cell_name,
                    c.province,
                    COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                    c.latitude,
                    c.longitude,
                    COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
                    COALESCE(c.beamwidth_deg, ${DEFAULT_SECTOR_BEAMWIDTH_DEG}.0) AS beamwidth_deg,
                    COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
                    c.cssr,
                    c.service_drop_all,
                    c.traffic_gb,
                    c.traffic_percent_hour,
                    COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
                    COALESCE(c.is_anomaly, FALSE) AS is_anomaly,
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS cell_geom
                FROM network_cells c
            ),
            neighbor_pairs AS (
                SELECT
                    a.id AS source_id,
                    a.cell_name AS source_cell,
                    a.node_name AS source_node,
                    a.province AS source_province,
                    a.province_code AS source_province_code,
                    a.latitude AS source_lat,
                    a.longitude AS source_lng,
                    a.azimuth_deg AS source_azimuth_deg,
                    a.beamwidth_deg AS source_beamwidth_deg,
                    a.coverage_issue AS source_coverage_issue,
                    a.a1_rule_group AS source_a1_rule_group,
                    a.cssr AS source_cssr,
                    a.service_drop_all AS source_service_drop_all,
                    a.traffic_gb AS source_traffic_gb,
                    a.traffic_percent_hour AS source_traffic_percent_hour,
                    a.a4_flags AS source_a4_flags,
                    b.id AS target_id,
                    b.cell_name AS target_cell,
                    b.node_name AS target_node,
                    b.province AS target_province,
                    b.province_code AS target_province_code,
                    b.latitude AS target_lat,
                    b.longitude AS target_lng,
                    b.azimuth_deg AS target_azimuth_deg,
                    b.beamwidth_deg AS target_beamwidth_deg,
                    b.coverage_issue AS target_coverage_issue,
                    b.a1_rule_group AS target_a1_rule_group,
                    b.traffic_gb AS target_traffic_gb,
                    b.traffic_percent_hour AS target_traffic_percent_hour,
                    b.is_anomaly AS target_is_anomaly,
                    ROUND(ST_Distance(a.cell_geom::geography, b.cell_geom::geography)::numeric, 1) AS distance_m,
                    ROUND(DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography))::numeric, 1) AS bearing_ab,
                    ROUND(
                        ABS(
                            MOD(
                                (MOD((a.azimuth_deg - DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography)))::numeric, 360) + 540),
                                360
                            ) - 180
                        ),
                        1
                    ) AS source_angle_diff,
                    ROUND(
                        ABS(
                            MOD(
                                (MOD((b.azimuth_deg - (DEGREES(ST_Azimuth(a.cell_geom::geography, b.cell_geom::geography)) + 180))::numeric, 360) + 540),
                                360
                            ) - 180
                        ),
                        1
                    ) AS target_angle_diff,
                    ROUND(
                        ABS(
                            MOD(
                                (MOD((a.azimuth_deg - (b.azimuth_deg + 180))::numeric, 360) + 540),
                                360
                            ) - 180
                        ),
                        1
                    ) AS opposing_azimuth_diff_deg,
                    ST_AsGeoJSON(ST_MakeLine(a.cell_geom, b.cell_geom))::json AS geometry
                FROM source_cells a
                JOIN target_cells b
                  ON UPPER(b.node_name) <> UPPER(a.node_name)
                 AND ST_DWithin(a.cell_geom::geography, b.cell_geom::geography, $1)
                 AND ST_Distance(a.cell_geom::geography, b.cell_geom::geography) > 0
            )
            SELECT *
            FROM neighbor_pairs
            WHERE source_angle_diff <= $2
              AND target_angle_diff <= $2
            ORDER BY distance_m ASC, source_cell ASC, target_cell ASC;
        `;

        let rawPairs = [];
        let dataSource = 'PostgreSQL_PostGIS';

        try {
            const result = await db.query(query, values);
            rawPairs = result.rows || [];
        } catch (dbErr) {
            // Cơ chế dự phòng Offline trên tập 33 Cell đồng bộ khi chưa bật Docker PostgreSQL/PostGIS
            dataSource = 'Fallback_Seed_Dataset';
            const sourceCells = FALLBACK_SECTOR_CELLS.filter((cell) => {
                const isEligibleSource =
                    String(cell.coverage_issue).toUpperCase() === 'CONGESTION' ||
                    String(cell.a1_rule_group).toUpperCase() === 'A1_RULE_VH';
                if (!isEligibleSource) return false;

                if (appliedProvinceFilter !== 'ALL') {
                    const upperProv = appliedProvinceFilter.toUpperCase();
                    const matchesProv =
                        String(cell.province_code).toUpperCase() === upperProv ||
                        String(cell.cell_name).slice(-3).toUpperCase() === upperProv ||
                        String(cell.province).toUpperCase().includes(upperProv);
                    if (!matchesProv) return false;
                }

                if (
                    appliedCellFilter !== '' &&
                    String(cell.cell_name).toUpperCase() !== appliedCellFilter.toUpperCase()
                ) {
                    return false;
                }

                return true;
            });

            sourceCells.forEach((a) => {
                FALLBACK_SECTOR_CELLS.forEach((b) => {
                    if (String(b.node_name).toUpperCase() === String(a.node_name).toUpperCase()) {
                        return;
                    }
                    const distanceM = calculateHaversineMeters(
                        a.latitude,
                        a.longitude,
                        b.latitude,
                        b.longitude
                    );
                    if (distanceM <= 0 || distanceM > radiusMeters) {
                        return;
                    }

                    const bearingAb = calculateForwardBearingDeg(
                        a.latitude,
                        a.longitude,
                        b.latitude,
                        b.longitude
                    );
                    const sourceAngleDiff = calculateCircularAngleDiffDeg(a.azimuth_deg, bearingAb);
                    const targetAngleDiff = calculateCircularAngleDiffDeg(
                        b.azimuth_deg,
                        (bearingAb + 180) % 360
                    );

                    if (sourceAngleDiff > maxAngleDiffDeg || targetAngleDiff > maxAngleDiffDeg) {
                        return;
                    }

                    const opposingAzimuthDiffDeg = calculateCircularAngleDiffDeg(
                        a.azimuth_deg,
                        (b.azimuth_deg + 180) % 360
                    );

                    rawPairs.push({
                        source_id: a.id,
                        source_cell: a.cell_name,
                        source_node: a.node_name,
                        source_province: a.province,
                        source_province_code: a.province_code,
                        source_lat: a.latitude,
                        source_lng: a.longitude,
                        source_azimuth_deg: a.azimuth_deg,
                        source_beamwidth_deg: a.beamwidth_deg,
                        source_coverage_issue: a.coverage_issue,
                        source_a1_rule_group: a.a1_rule_group,
                        source_cssr: a.cssr,
                        source_service_drop_all: a.service_drop_all,
                        source_traffic_gb: a.traffic_gb,
                        source_traffic_percent_hour: a.traffic_percent_hour,
                        source_a4_flags: a.a4_flags,
                        target_id: b.id,
                        target_cell: b.cell_name,
                        target_node: b.node_name,
                        target_province: b.province,
                        target_province_code: b.province_code,
                        target_lat: b.latitude,
                        target_lng: b.longitude,
                        target_azimuth_deg: b.azimuth_deg,
                        target_beamwidth_deg: b.beamwidth_deg,
                        target_coverage_issue: b.coverage_issue,
                        target_a1_rule_group: b.a1_rule_group,
                        target_traffic_gb: b.traffic_gb,
                        target_traffic_percent_hour: b.traffic_percent_hour,
                        target_is_anomaly: b.is_anomaly,
                        distance_m: Number(distanceM.toFixed(1)),
                        bearing_ab: Number(bearingAb.toFixed(1)),
                        source_angle_diff: Number(sourceAngleDiff.toFixed(1)),
                        target_angle_diff: Number(targetAngleDiff.toFixed(1)),
                        opposing_azimuth_diff_deg: Number(opposingAzimuthDiffDeg.toFixed(1)),
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [Number(a.longitude), Number(a.latitude)],
                                [Number(b.longitude), Number(b.latitude)]
                            ]
                        }
                    });
                });
            });
        }

        const evaluatedFlows = rawPairs
            .map((pair) => evaluateDominoFlowPair(pair, radiusMeters, maxAngleDiffDeg))
            .filter((flow) => flow.impact_score >= minImpactScore)
            .sort((a, b) => b.impact_score - a.impact_score || a.distance_m - b.distance_m)
            .slice(0, safeLimit);

        const features = evaluatedFlows.map((flow) => {
            const { geometry, ...properties } = flow;
            return {
                type: 'Feature',
                id: flow.id,
                geometry,
                properties
            };
        });

        const uniqueSources = new Set(evaluatedFlows.map((f) => f.source_cell));
        const uniqueTargets = new Set(evaluatedFlows.map((f) => f.target_cell));
        const avgDeltaPct =
            evaluatedFlows.length > 0
                ? Number(
                      (
                          evaluatedFlows.reduce((sum, f) => sum + f.predicted_load_delta_pct, 0) /
                          evaluatedFlows.length
                      ).toFixed(1)
                  )
                : 0;

        const summary = {
            total_flows: evaluatedFlows.length,
            high_impact_count: evaluatedFlows.filter((f) => f.impact_level === 'HIGH').length,
            medium_impact_count: evaluatedFlows.filter((f) => f.impact_level === 'MEDIUM').length,
            low_impact_count: evaluatedFlows.filter((f) => f.impact_level === 'LOW').length,
            affected_source_cells: uniqueSources.size,
            affected_target_cells: uniqueTargets.size,
            max_impact_score: evaluatedFlows.length > 0 ? evaluatedFlows[0].impact_score : 0,
            avg_predicted_load_delta_pct: avgDeltaPct
        };

        return res.status(200).json({
            status: 'success',
            message: `Phân tích hiệu ứng Domino thành công: phát hiện ${evaluatedFlows.length} luồng lan truyền nghẽn sóng trong bán kính ${radiusMeters} m`,
            data_source: dataSource,
            domino_params: {
                algorithm: 'PostGIS ST_DWithin + ST_Azimuth Opposing Sector Alignment',
                radius_meters: radiusMeters,
                max_angle_diff_deg: maxAngleDiffDeg,
                source_criteria: 'coverage_issue = CONGESTION OR a1_rule_group = A1_rule_vh'
            },
            filters: {
                province: appliedProvinceFilter,
                cell_name: appliedCellFilter,
                min_impact: minImpactScore,
                limit: safeLimit
            },
            summary,
            total_features: features.length,
            flows: evaluatedFlows,
            data: {
                type: 'FeatureCollection',
                features
            }
        });
    } catch (error) {
        console.error('[SPATIAL ERROR getDominoFlow]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi phân tích hiệu ứng Domino lan truyền nghẽn sóng',
            details: error.message
        });
    }
};

/**
 * Hàm dự phòng tối ưu san tải SON trên Node.js (khớp thuật toán ai-service/son_optimizer.py)
 * Dùng khi dịch vụ AI FastAPI (:8000) ngoại tuyến hoặc quá thời gian chờ 3 giây.
 */
const computeSonRebalanceFallback = (sourceCell, candidates = []) => {
    const srcName = String(sourceCell.cell_name || '').trim();
    const srcCssr = Math.max(0, Math.min(100, parseSafeNumber(sourceCell.cssr, 95.0)));
    const srcDrop = Math.max(0, Math.min(100, parseSafeNumber(sourceCell.service_drop_all, 3.0)));
    const srcTrafficGb = Math.max(0.1, parseSafeNumber(sourceCell.traffic_gb, 12.0));
    const srcLoad = Math.max(0, Math.min(300, parseSafeNumber(sourceCell.traffic_percent_hour, 85.0)));

    const scoredCandidates = [];
    (candidates || []).forEach((cand) => {
        const candName = String(cand.cell_name || '').trim();
        if (!candName || candName.toUpperCase() === srcName.toUpperCase()) return;
        const candLoad = Math.max(0, Math.min(300, parseSafeNumber(cand.traffic_percent_hour, 100.0)));
        const candCssr = Math.max(0, Math.min(100, parseSafeNumber(cand.cssr, 98.0)));
        const candDist = Math.max(1.0, parseSafeNumber(cand.distance_m, 1500.0));
        if (candLoad >= 75.0 || candCssr < 95.0) return;
        const score = (100.0 - candLoad) * 0.6 + candCssr * 0.25 - (candDist / 3000.0) * 15.0;
        scoredCandidates.push({ score, cand });
    });

    if (scoredCandidates.length === 0) {
        const beforeState = {
            source_load_pct: Number(srcLoad.toFixed(2)),
            target_load_pct: 0.0,
            source_cssr: Number(srcCssr.toFixed(2)),
            source_drop: Number(srcDrop.toFixed(2))
        };
        return {
            recommended_target_cell: null,
            offload_pct: 0.0,
            transfer_gb: 0.0,
            reason_vn:
                'Không tìm thấy Cell hàng xóm rảnh tải phù hợp trong bán kính quét (yêu cầu tải < 50% và CSSR >= 95%).',
            before: beforeState,
            after: { ...beforeState }
        };
    }

    scoredCandidates.sort((a, b) => b.score - a.score);
    const best = scoredCandidates[0].cand;
    const tgtName = String(best.cell_name).trim();
    const tgtLoad = Math.max(0, Math.min(300, parseSafeNumber(best.traffic_percent_hour, 30.0)));
    const tgtTrafficGb = Math.max(0.5, parseSafeNumber(best.traffic_gb, 8.0));
    const tgtDist = parseSafeNumber(best.distance_m, 1200.0);

    const maxSafeTargetGainGb = Math.max(
        0.5,
        tgtTrafficGb * Math.max(0.05, (75.0 - tgtLoad) / Math.max(1.0, tgtLoad))
    );
    const maxSafeOffloadPct = (maxSafeTargetGainGb / srcTrafficGb) * 100.0;
    const desiredOffloadPct = Math.min(30.0, Math.max(10.0, (srcLoad - 65.0) * 0.6));
    const offloadPct = Number(
        Math.max(10.0, Math.min(30.0, desiredOffloadPct, maxSafeOffloadPct)).toFixed(1)
    );

    const transferGb = Number((srcTrafficGb * (offloadPct / 100.0)).toFixed(2));
    const srcLoadAfter = Number(Math.max(10.0, srcLoad * (1.0 - offloadPct / 100.0)).toFixed(2));
    const tgtLoadAfter = Number(
        Math.min(75.0, tgtLoad * (1.0 + transferGb / tgtTrafficGb)).toFixed(2)
    );
    const srcCssrAfter = Number(Math.min(99.9, srcCssr + (offloadPct / 100.0) * 12.0).toFixed(2));
    const srcDropAfter = Number(Math.max(0.2, srcDrop * (1.0 - offloadPct / 120.0)).toFixed(2));

    return {
        recommended_target_cell: tgtName,
        offload_pct: offloadPct,
        transfer_gb: transferGb,
        reason_vn: `Đề xuất chuyển ${offloadPct}% lưu lượng (${transferGb} GB) từ ${srcName} sang hàng xóm rảnh tải ${tgtName} (cách ${Math.round(tgtDist)} m, tải ${Number(tgtLoad.toFixed(1))}%).`,
        before: {
            source_load_pct: Number(srcLoad.toFixed(2)),
            target_load_pct: Number(tgtLoad.toFixed(2)),
            source_cssr: Number(srcCssr.toFixed(2)),
            source_drop: Number(srcDrop.toFixed(2))
        },
        after: {
            source_load_pct: srcLoadAfter,
            target_load_pct: tgtLoadAfter,
            source_cssr: srcCssrAfter,
            source_drop: srcDropAfter
        }
    };
};

/**
 * ==============================================================================
 * CHỨC NĂNG 7 (TÍNH NĂNG #9): ĐỀ XUẤT PHƯƠNG ÁN SAN TẢI SON BEFORE VS AFTER
 * ==============================================================================
 * Tuyến đường (Routes):
 * - GET /api/spatial/son-plan/:cellName?radius=3000&max_load=50
 * - GET /api/spatial/son-rebalance/:cellName?radius=3000&max_load=50
 *
 * Tham số:
 * - cellName (path, bắt buộc): Mã định danh Cell nguồn cần lập phương án san tải (3..60 ký tự)
 * - radius (query, tùy chọn): Bán kính quét hàng xóm bằng PostGIS ST_DWithin (mặc định 3000 m, tối đa 50000 m)
 * - max_load (query, tùy chọn): Ngưỡng tải rảnh tối đa của Cell hàng xóm (%) (mặc định 50%, phạm vi (0, 100])
 * - limit (query, tùy chọn): Số ứng viên hàng xóm tối đa gửi sang bộ tối ưu AI (mặc định 10, tối đa 50)
 *
 * Nghiệp vụ & Luồng tích hợp:
 * 1. Truy vấn Cell nguồn và dùng PostGIS ST_DWithin tìm các Cell hàng xóm khác trạm trong bán kính radius (3000m)
 *    có tải rảnh (< 50%), trạng thái NORMAL và CSSR >= 95% (có fallback 33 Cell đồng bộ khi DB offline).
 * 2. Gọi AI Service POST /predict/son-rebalance (timeout 3000ms); nếu AI offline tự chạy fallback Node.js.
 * 3. Trả về so sánh Before vs After, thông số vô tuyến đề xuất (CIO / Electrical Tilt),
 *    mảng tọa độ Leaflet positions [[srcLat, srcLng], [tgtLat, tgtLng]] và GeoJSON LineString.
 */
const getSonPlan = async (req, res) => {
    try {
        const rawCellName = String(req.params.cellName || '').trim();
        if (
            !rawCellName ||
            rawCellName.length < 3 ||
            rawCellName.length > 60 ||
            !/^[A-Za-z0-9_-]+$/.test(rawCellName)
        ) {
            return res.status(400).json({
                status: 'error',
                message: 'Mã Cell (cellName) không hợp lệ (3 đến 60 ký tự chữ, số, dấu gạch ngang hoặc gạch dưới)'
            });
        }

        const radiusMeters = parseFloat(req.query.radius ?? DEFAULT_SON_RADIUS_METERS);
        if (isNaN(radiusMeters) || radiusMeters <= 0 || radiusMeters > 50000) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số radius (mét) của SON phải là số dương trong khoảng (0, 50000]'
            });
        }

        const maxNeighborLoadPct = parseFloat(req.query.max_load ?? DEFAULT_SON_MAX_NEIGHBOR_LOAD_PCT);
        if (isNaN(maxNeighborLoadPct) || maxNeighborLoadPct <= 0 || maxNeighborLoadPct > 100) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số max_load (%) phải là số dương trong khoảng (0, 100]'
            });
        }

        const parsedLimit = parseInt(req.query.limit ?? '10', 10);
        const safeLimit = isNaN(parsedLimit) || parsedLimit <= 0 ? 10 : Math.min(parsedLimit, 50);

        const sourceQuery = `
            SELECT
                c.id,
                c.node_name,
                c.cell_name,
                c.enodeb_id,
                c.cell_id,
                c.province,
                COALESCE(NULLIF(c.province_code, ''), RIGHT(c.cell_name, 3)) AS province_code,
                c.latitude,
                c.longitude,
                COALESCE(c.azimuth_deg, 0.0) AS azimuth_deg,
                COALESCE(c.beamwidth_deg, ${DEFAULT_SECTOR_BEAMWIDTH_DEG}.0) AS beamwidth_deg,
                COALESCE(c.cqi_avg, 12.5) AS cqi_avg,
                COALESCE(c.cqi_bad_ratio, 0.0) AS cqi_bad_ratio,
                COALESCE(NULLIF(c.coverage_issue, ''), 'NONE') AS coverage_issue,
                c.cssr,
                c.service_drop_all,
                c.traffic_gb,
                c.traffic_percent_hour,
                c.user_dl_avg_thput,
                c.user_dl_avg_thput_percent_hour,
                COALESCE(c.a1_rule_group, 'NORMAL') AS a1_rule_group,
                COALESCE(c.a4_flags, '{}'::text[]) AS a4_flags,
                COALESCE(c.is_anomaly, FALSE) AS is_anomaly
            FROM network_cells c
            WHERE UPPER(c.cell_name) = UPPER($1)
            LIMIT 1;
        `;

        const neighborsQuery = `
            WITH src AS (
                SELECT
                    c.cell_name,
                    c.node_name,
                    COALESCE(c.geom, ST_SetSRID(ST_MakePoint(c.longitude, c.latitude), 4326)) AS src_geom
                FROM network_cells c
                WHERE UPPER(c.cell_name) = UPPER($1)
                LIMIT 1
            )
            SELECT
                b.id,
                b.node_name,
                b.cell_name,
                b.enodeb_id,
                b.cell_id,
                b.province,
                COALESCE(NULLIF(b.province_code, ''), RIGHT(b.cell_name, 3)) AS province_code,
                b.latitude,
                b.longitude,
                COALESCE(b.azimuth_deg, 0.0) AS azimuth_deg,
                COALESCE(b.beamwidth_deg, ${DEFAULT_SECTOR_BEAMWIDTH_DEG}.0) AS beamwidth_deg,
                COALESCE(b.cqi_avg, 12.5) AS cqi_avg,
                COALESCE(b.cqi_bad_ratio, 0.0) AS cqi_bad_ratio,
                COALESCE(NULLIF(b.coverage_issue, ''), 'NONE') AS coverage_issue,
                b.cssr,
                b.service_drop_all,
                b.traffic_gb,
                b.traffic_percent_hour,
                b.user_dl_avg_thput,
                COALESCE(b.a1_rule_group, 'NORMAL') AS a1_rule_group,
                COALESCE(b.is_anomaly, FALSE) AS is_anomaly,
                ROUND(
                    ST_Distance(
                        src.src_geom::geography,
                        COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography
                    )::numeric,
                    1
                ) AS distance_m,
                ST_AsGeoJSON(
                    ST_MakeLine(
                        src.src_geom,
                        COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))
                    )
                )::json AS geometry
            FROM src
            JOIN network_cells b
              ON UPPER(b.cell_name) <> UPPER(src.cell_name)
             AND UPPER(b.node_name) <> UPPER(src.node_name)
             AND ST_DWithin(
                     src.src_geom::geography,
                     COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography,
                     $2
                 )
             AND ST_Distance(
                     src.src_geom::geography,
                     COALESCE(b.geom, ST_SetSRID(ST_MakePoint(b.longitude, b.latitude), 4326))::geography
                 ) > 0
            WHERE COALESCE(b.is_anomaly, FALSE) = FALSE
              AND UPPER(COALESCE(b.a1_rule_group, 'NORMAL')) = 'NORMAL'
              AND UPPER(COALESCE(b.coverage_issue, 'NONE')) = 'NONE'
              AND COALESCE(b.cssr, 0) >= 95.0
              AND COALESCE(b.traffic_percent_hour, 100.0) < $3
            ORDER BY COALESCE(b.traffic_percent_hour, 100.0) ASC, distance_m ASC
            LIMIT $4;
        `;

        let sourceRow = null;
        let neighborRows = [];
        let dataSource = 'PostgreSQL_PostGIS';

        try {
            const srcResult = await db.query(sourceQuery, [rawCellName]);
            if (!srcResult?.rows || srcResult.rows.length === 0) {
                return res.status(404).json({
                    status: 'error',
                    message: `Không tìm thấy Cell ${rawCellName} trong cơ sở dữ liệu`
                });
            }
            sourceRow = srcResult.rows[0];
            const nbResult = await db.query(neighborsQuery, [
                rawCellName,
                radiusMeters,
                maxNeighborLoadPct,
                safeLimit
            ]);
            neighborRows = nbResult?.rows || [];
        } catch (dbErr) {
            // Chế độ dự phòng Offline đồng bộ 33 Cell + 4 cặp kịch bản SON giữa kỳ
            dataSource = 'Fallback_Seed_Dataset';
            const sonCells = FALLBACK_SECTOR_CELLS.map((cell) =>
                SON_MIDTERM_CELL_OVERRIDES[cell.cell_name]
                    ? { ...cell, ...SON_MIDTERM_CELL_OVERRIDES[cell.cell_name] }
                    : { ...cell }
            );

            sourceRow = sonCells.find(
                (c) => String(c.cell_name).toUpperCase() === rawCellName.toUpperCase()
            );

            if (!sourceRow) {
                return res.status(404).json({
                    status: 'error',
                    message: `Không tìm thấy Cell ${rawCellName} trong tập dữ liệu hệ thống`
                });
            }

            neighborRows = sonCells
                .filter((b) => {
                    if (String(b.cell_name).toUpperCase() === String(sourceRow.cell_name).toUpperCase()) {
                        return false;
                    }
                    if (String(b.node_name).toUpperCase() === String(sourceRow.node_name).toUpperCase()) {
                        return false;
                    }
                    if (
                        Boolean(b.is_anomaly) ||
                        String(b.a1_rule_group || 'NORMAL').toUpperCase() !== 'NORMAL' ||
                        String(b.coverage_issue || 'NONE').toUpperCase() !== 'NONE'
                    ) {
                        return false;
                    }
                    if (parseSafeNumber(b.cssr, 0) < 95.0) return false;
                    if (parseSafeNumber(b.traffic_percent_hour, 100.0) >= maxNeighborLoadPct) {
                        return false;
                    }
                    const dist = calculateHaversineMeters(
                        sourceRow.latitude,
                        sourceRow.longitude,
                        b.latitude,
                        b.longitude
                    );
                    return dist > 0 && dist <= radiusMeters;
                })
                .map((b) => {
                    const dist = Number(
                        calculateHaversineMeters(
                            sourceRow.latitude,
                            sourceRow.longitude,
                            b.latitude,
                            b.longitude
                        ).toFixed(1)
                    );
                    return {
                        ...b,
                        distance_m: dist,
                        geometry: {
                            type: 'LineString',
                            coordinates: [
                                [Number(sourceRow.longitude), Number(sourceRow.latitude)],
                                [Number(b.longitude), Number(b.latitude)]
                            ]
                        }
                    };
                })
                .sort(
                    (a, b) =>
                        parseSafeNumber(a.traffic_percent_hour, 100) -
                            parseSafeNumber(b.traffic_percent_hour, 100) ||
                        a.distance_m - b.distance_m
                )
                .slice(0, safeLimit);
        }

        // Chuẩn hóa dữ liệu đầu vào gửi sang AI Service (/predict/son-rebalance, giới hạn traffic_percent_hour <= 300)
        const normalizedSource = {
            cell_name: sourceRow.cell_name,
            node_name: sourceRow.node_name,
            province: sourceRow.province,
            province_code: sourceRow.province_code,
            latitude: Number(sourceRow.latitude),
            longitude: Number(sourceRow.longitude),
            position: [Number(sourceRow.latitude), Number(sourceRow.longitude)],
            azimuth_deg: parseSafeNumber(sourceRow.azimuth_deg, 0),
            cqi_avg: parseSafeNumber(sourceRow.cqi_avg, 12.5),
            coverage_issue: String(sourceRow.coverage_issue || 'NONE').toUpperCase(),
            a1_rule_group: sourceRow.a1_rule_group || 'NORMAL',
            cssr: Number(Math.max(0, Math.min(100, parseSafeNumber(sourceRow.cssr, 95.0))).toFixed(2)),
            service_drop_all: Number(
                Math.max(0, Math.min(100, parseSafeNumber(sourceRow.service_drop_all, 1.0))).toFixed(2)
            ),
            traffic_gb: Number(Math.max(0.1, parseSafeNumber(sourceRow.traffic_gb, 8.0)).toFixed(2)),
            traffic_percent_hour: Number(
                Math.max(0, Math.min(300, parseSafeNumber(sourceRow.traffic_percent_hour, 90.0))).toFixed(2)
            )
        };

        const normalizedCandidates = neighborRows.map((nb) => ({
            cell_name: nb.cell_name,
            node_name: nb.node_name,
            province: nb.province,
            province_code: nb.province_code,
            latitude: Number(nb.latitude),
            longitude: Number(nb.longitude),
            position: [Number(nb.latitude), Number(nb.longitude)],
            azimuth_deg: parseSafeNumber(nb.azimuth_deg, 0),
            cqi_avg: parseSafeNumber(nb.cqi_avg, 12.5),
            cssr: Number(Math.max(0, Math.min(100, parseSafeNumber(nb.cssr, 98.0))).toFixed(2)),
            service_drop_all: Number(
                Math.max(0, Math.min(100, parseSafeNumber(nb.service_drop_all, 0.5))).toFixed(2)
            ),
            traffic_gb: Number(Math.max(0.5, parseSafeNumber(nb.traffic_gb, 4.0)).toFixed(2)),
            traffic_percent_hour: Number(
                Math.max(0, Math.min(300, parseSafeNumber(nb.traffic_percent_hour, 30.0))).toFixed(2)
            ),
            distance_m: Number(Math.max(1.0, parseSafeNumber(nb.distance_m, 1200.0)).toFixed(1)),
            geometry:
                typeof nb.geometry === 'string'
                    ? JSON.parse(nb.geometry)
                    : nb.geometry || {
                          type: 'LineString',
                          coordinates: [
                              [normalizedSource.longitude, normalizedSource.latitude],
                              [Number(nb.longitude), Number(nb.latitude)]
                          ]
                      }
        }));

        // Gọi AI Service POST /predict/son-rebalance (timeout 3000ms), fallback Node.js khi AI offline
        const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        let aiSource = 'VNPT_AI_SON_FastAPI';
        let sonResult = null;

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            const aiResponse = await fetch(`${aiServiceUrl}/predict/son-rebalance`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    source_cell: {
                        cell_name: normalizedSource.cell_name,
                        cssr: normalizedSource.cssr,
                        service_drop_all: normalizedSource.service_drop_all,
                        traffic_gb: normalizedSource.traffic_gb,
                        traffic_percent_hour: normalizedSource.traffic_percent_hour
                    },
                    candidates: normalizedCandidates.map((c) => ({
                        cell_name: c.cell_name,
                        node_name: c.node_name,
                        cssr: c.cssr,
                        service_drop_all: c.service_drop_all,
                        traffic_gb: c.traffic_gb,
                        traffic_percent_hour: c.traffic_percent_hour,
                        distance_m: c.distance_m
                    }))
                }),
                signal: controller.signal
            });
            clearTimeout(timeoutId);

            if (aiResponse.ok) {
                sonResult = await aiResponse.json();
            } else {
                throw new Error(`AI Service trả về mã trạng thái ${aiResponse.status}`);
            }
        } catch (aiErr) {
            aiSource = 'Fallback_SON_Optimizer_Node';
            sonResult = computeSonRebalanceFallback(normalizedSource, normalizedCandidates);
        }

        const recommendedName = sonResult.recommended_target_cell || null;
        const selectedTarget = recommendedName
            ? normalizedCandidates.find(
                  (c) => c.cell_name.toUpperCase() === String(recommendedName).toUpperCase()
              ) || null
            : null;

        const positions = selectedTarget
            ? [
                  [normalizedSource.latitude, normalizedSource.longitude],
                  [selectedTarget.latitude, selectedTarget.longitude]
              ]
            : [];

        const offloadPct = Number(parseSafeNumber(sonResult.offload_pct, 0).toFixed(1));
        const transferGb = Number(parseSafeNumber(sonResult.transfer_gb, 0).toFixed(2));
        const beforeState = sonResult.before || {
            source_load_pct: normalizedSource.traffic_percent_hour,
            target_load_pct: selectedTarget ? selectedTarget.traffic_percent_hour : 0,
            source_cssr: normalizedSource.cssr,
            source_drop: normalizedSource.service_drop_all
        };
        const afterState = sonResult.after || { ...beforeState };

        const improvement = {
            source_load_delta_pct: Number(
                (afterState.source_load_pct - beforeState.source_load_pct).toFixed(2)
            ),
            source_cssr_delta: Number((afterState.source_cssr - beforeState.source_cssr).toFixed(2)),
            source_drop_delta: Number((afterState.source_drop - beforeState.source_drop).toFixed(2)),
            target_load_delta_pct: Number(
                (afterState.target_load_pct - beforeState.target_load_pct).toFixed(2)
            )
        };

        const radioAction = selectedTarget
            ? {
                  cio_offset_db: offloadPct > 20 ? 3 : 2,
                  electrical_tilt_delta_deg: offloadPct > 20 ? 2 : 1,
                  guardrail_passed: afterState.target_load_pct <= 75.0
              }
            : null;

        const geojsonFeatures = selectedTarget
            ? [
                  {
                      type: 'Feature',
                      id: `SON__${normalizedSource.cell_name}__TO__${selectedTarget.cell_name}`,
                      geometry: selectedTarget.geometry,
                      properties: {
                          source_cell: normalizedSource.cell_name,
                          source_node: normalizedSource.node_name,
                          target_cell: selectedTarget.cell_name,
                          target_node: selectedTarget.node_name,
                          distance_m: selectedTarget.distance_m,
                          offload_pct: offloadPct,
                          transfer_gb: transferGb,
                          before: beforeState,
                          after: afterState,
                          positions
                      }
                  }
              ]
            : [];

        return res.status(200).json({
            status: 'success',
            message: selectedTarget
                ? `Lập phương án san tải SON cho Cell ${normalizedSource.cell_name} sang ${selectedTarget.cell_name} thành công`
                : `Đã quét SON cho Cell ${normalizedSource.cell_name} nhưng chưa tìm thấy hàng xóm rảnh tải < ${maxNeighborLoadPct}% trong bán kính ${radiusMeters} m`,
            data_source: dataSource,
            ai_source: aiSource,
            son_params: {
                algorithm: 'PostGIS ST_DWithin + AI SON Rebalance Optimizer',
                radius_meters: radiusMeters,
                max_neighbor_load_pct: maxNeighborLoadPct
            },
            positions,
            data: {
                cell_name: normalizedSource.cell_name,
                source_cell: normalizedSource,
                recommended_target_cell: selectedTarget ? selectedTarget.cell_name : null,
                target_cell: selectedTarget
                    ? {
                          cell_name: selectedTarget.cell_name,
                          node_name: selectedTarget.node_name,
                          province: selectedTarget.province,
                          province_code: selectedTarget.province_code,
                          latitude: selectedTarget.latitude,
                          longitude: selectedTarget.longitude,
                          position: selectedTarget.position,
                          azimuth_deg: selectedTarget.azimuth_deg,
                          cqi_avg: selectedTarget.cqi_avg,
                          cssr: selectedTarget.cssr,
                          service_drop_all: selectedTarget.service_drop_all,
                          traffic_gb: selectedTarget.traffic_gb,
                          traffic_percent_hour: selectedTarget.traffic_percent_hour,
                          distance_m: selectedTarget.distance_m
                      }
                    : null,
                offload_pct: offloadPct,
                transfer_gb: transferGb,
                reason_vn: sonResult.reason_vn || '',
                radio_action: radioAction,
                before: beforeState,
                after: afterState,
                improvement,
                positions,
                distance_m: selectedTarget ? selectedTarget.distance_m : null,
                candidates_count: normalizedCandidates.length,
                candidates: normalizedCandidates.map(({ geometry, ...rest }) => rest),
                geojson: {
                    type: 'FeatureCollection',
                    features: geojsonFeatures
                }
            },
            evaluated_at: new Date().toISOString()
        });
    } catch (error) {
        console.error('[SPATIAL ERROR getSonPlan]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Lỗi truy vấn không gian PostGIS khi lập phương án san tải SON',
            details: error.message
        });
    }
};

module.exports = {
    getStationsGeoJSON,
    getDegradedClustersGeoJSON,
    getVnptCellsGeoJSON,
    getNearbyCells,
    getSectorsGeoJSON,
    getDominoFlow,
    getSonPlan,
    computeSonRebalanceFallback,
    buildSectorPolygonGeoJSON,
    evaluateDominoFlowPair,
    evaluateCellA1Anomalies,
    decodeA4Flags
};
