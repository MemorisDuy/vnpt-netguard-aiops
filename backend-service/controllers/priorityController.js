// ==============================================================================
// CONTROLLER: XẾP HẠNG ƯU TIÊN CỨU HỎA THEO MỨC THIỆT HẠI THUÊ BAO (P1 / P2 / P3)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Nguyễn Ngọc Duy (Tech Lead & Core Backend Developer)
// Tính năng nâng cao #4: Subscriber Impact Priority Score (Tuần 6)
// ==============================================================================

const db = require('../config/dbConfig');

// Bộ dữ liệu dự phòng 33 Cell đồng bộ 100% với database/init.sql (v2)
// Đảm bảo API hoạt động xuyên suốt khi môi trường kiểm thử chưa bật Docker PostGIS
const FALLBACK_NETWORK_CELLS = [
    { node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M11-CTO', enodeb_id: 620251, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.0341, longitude: 105.7875, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 8.15, cqi_bad_ratio: 24.5, coverage_issue: 'NONE', cssr: 91.2, service_drop_all: 6.4, traffic_gb: 6.2, traffic_percent_hour: 85.0, user_dl_avg_thput: 28.5, user_dl_avg_thput_percent_hour: 72.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M12-CTO', enodeb_id: 620251, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.0365, longitude: 105.7892, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 4.2, cqi_bad_ratio: 76.0, coverage_issue: 'COVERAGE_HOLE', cssr: 92.8, service_drop_all: 5.8, traffic_gb: 5.5, traffic_percent_hour: 8.5, user_dl_avg_thput: 24.0, user_dl_avg_thput_percent_hour: 65.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabfailure'], is_anomaly: true },
    { node_name: '4G-CRA032M-CTO', cell_name: '4G-CRA032M13-CTO', enodeb_id: 620251, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.0318, longitude: 105.7848, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.6, cqi_bad_ratio: 0.5, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 4.8, traffic_percent_hour: 104.0, user_dl_avg_thput: 48.0, user_dl_avg_thput_percent_hour: 102.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M11-BTE', enodeb_id: 650052, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.2433, longitude: 106.3755, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 10.8, cqi_bad_ratio: 12.5, coverage_issue: 'CONGESTION', cssr: 98.1, service_drop_all: 1.2, traffic_gb: 4.2, traffic_percent_hour: 510.0, user_dl_avg_thput: 18.0, user_dl_avg_thput_percent_hour: 42.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease'], is_anomaly: true },
    { node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M12-BTE', enodeb_id: 650052, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.245, longitude: 106.378, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 10.2, cqi_bad_ratio: 15.0, coverage_issue: 'CONGESTION', cssr: 97.6, service_drop_all: 1.8, traffic_gb: 11.4, traffic_percent_hour: 135.0, user_dl_avg_thput: 9.5, user_dl_avg_thput_percent_hour: 24.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoprepfailure', 'A4_hoexefailure'], is_anomaly: true },
    { node_name: '4G-CTH013M-BTE', cell_name: '4G-CTH013M13-BTE', enodeb_id: 650052, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.372, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.75, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.9, traffic_percent_hour: 98.5, user_dl_avg_thput: 52.0, user_dl_avg_thput_percent_hour: 105.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M11-AGG', enodeb_id: 630724, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.3864, longitude: 105.4352, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 7.85, cqi_bad_ratio: 27.0, coverage_issue: 'NONE', cssr: 88.5, service_drop_all: 8.2, traffic_gb: 2.4, traffic_percent_hour: 92.0, user_dl_avg_thput: 21.0, user_dl_avg_thput_percent_hour: 60.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_erabrelabnormal'], is_anomaly: true },
    { node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M12-AGG', enodeb_id: 630724, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.388, longitude: 105.4375, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 12.45, cqi_bad_ratio: 1.0, coverage_issue: 'NONE', cssr: 99.2, service_drop_all: 0.6, traffic_gb: 3.1, traffic_percent_hour: 101.0, user_dl_avg_thput: 46.5, user_dl_avg_thput_percent_hour: 99.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: '4G-CPH070M-AGG', cell_name: '4G-CPH070M13-AGG', enodeb_id: 630724, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.3845, longitude: 105.4328, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.5, cqi_bad_ratio: 0.8, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.5, traffic_gb: 2.8, traffic_percent_hour: 97.0, user_dl_avg_thput: 44.0, user_dl_avg_thput_percent_hour: 96.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-01', cell_name: 'SIM-01-11-SMA', enodeb_id: 910000, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 0, beamwidth_deg: 65, cqi_avg: 3.53, cqi_bad_ratio: 88.0, coverage_issue: 'COVERAGE_HOLE', cssr: 90.8, service_drop_all: 6.7, traffic_gb: 5.8, traffic_percent_hour: 95.0, user_dl_avg_thput: 25.4, user_dl_avg_thput_percent_hour: 68.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { node_name: 'SIM-01', cell_name: 'SIM-01-12-SMA', enodeb_id: 910000, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 120, beamwidth_deg: 65, cqi_avg: 4.45, cqi_bad_ratio: 72.0, coverage_issue: 'COVERAGE_HOLE', cssr: 93.2, service_drop_all: 5.4, traffic_gb: 4.9, traffic_percent_hour: 8.1, user_dl_avg_thput: 18.2, user_dl_avg_thput_percent_hour: 45.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabfailure'], is_anomaly: true },
    { node_name: 'SIM-01', cell_name: 'SIM-01-13-SMA', enodeb_id: 910000, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.045, longitude: 105.746, azimuth_deg: 240, beamwidth_deg: 65, cqi_avg: 12.73, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 3.6, traffic_percent_hour: 102.0, user_dl_avg_thput: 46.5, user_dl_avg_thput_percent_hour: 101.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-02', cell_name: 'SIM-02-11-CTO', enodeb_id: 910001, cell_id: 11, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 47, beamwidth_deg: 65, cqi_avg: 8.32, cqi_bad_ratio: 22.0, coverage_issue: 'NONE', cssr: 92.1, service_drop_all: 5.9, traffic_gb: 6.1, traffic_percent_hour: 90.0, user_dl_avg_thput: 22.8, user_dl_avg_thput_percent_hour: 61.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure'], is_anomaly: true },
    { node_name: 'SIM-02', cell_name: 'SIM-02-12-CTO', enodeb_id: 910001, cell_id: 12, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 167, beamwidth_deg: 65, cqi_avg: 12.36, cqi_bad_ratio: 8.0, coverage_issue: 'CONGESTION', cssr: 98.0, service_drop_all: 1.3, traffic_gb: 4.4, traffic_percent_hour: 480.0, user_dl_avg_thput: 16.5, user_dl_avg_thput_percent_hour: 38.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease'], is_anomaly: true },
    { node_name: 'SIM-02', cell_name: 'SIM-02-13-CTO', enodeb_id: 910001, cell_id: 13, province: 'CAN THO', province_code: 'CTO', latitude: 10.053, longitude: 105.75, azimuth_deg: 287, beamwidth_deg: 65, cqi_avg: 12.54, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.8, traffic_percent_hour: 99.5, user_dl_avg_thput: 49.0, user_dl_avg_thput_percent_hour: 103.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-03', cell_name: 'SIM-03-11-SMB', enodeb_id: 910002, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 94, beamwidth_deg: 65, cqi_avg: 3.81, cqi_bad_ratio: 88.0, coverage_issue: 'COVERAGE_HOLE', cssr: 91.5, service_drop_all: 6.2, traffic_gb: 4.7, traffic_percent_hour: 94.0, user_dl_avg_thput: 26.0, user_dl_avg_thput_percent_hour: 70.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_erabrelabnormal'], is_anomaly: true },
    { node_name: 'SIM-03', cell_name: 'SIM-03-12-SMB', enodeb_id: 910002, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 214, beamwidth_deg: 65, cqi_avg: 12.68, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.1, service_drop_all: 0.5, traffic_gb: 5.1, traffic_percent_hour: 105.0, user_dl_avg_thput: 44.0, user_dl_avg_thput_percent_hour: 98.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-03', cell_name: 'SIM-03-13-SMB', enodeb_id: 910002, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.241, longitude: 106.375, azimuth_deg: 334, beamwidth_deg: 65, cqi_avg: 12.68, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.4, traffic_gb: 3.2, traffic_percent_hour: 97.0, user_dl_avg_thput: 47.0, user_dl_avg_thput_percent_hour: 100.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-04', cell_name: 'SIM-04-11-BTE', enodeb_id: 910003, cell_id: 11, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 141, beamwidth_deg: 65, cqi_avg: 11.4, cqi_bad_ratio: 11.0, coverage_issue: 'CONGESTION', cssr: 98.2, service_drop_all: 1.1, traffic_gb: 4.8, traffic_percent_hour: 490.0, user_dl_avg_thput: 14.2, user_dl_avg_thput_percent_hour: 27.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoprepfailure'], is_anomaly: true },
    { node_name: 'SIM-04', cell_name: 'SIM-04-12-BTE', enodeb_id: 910003, cell_id: 12, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 261, beamwidth_deg: 65, cqi_avg: 12.74, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.3, service_drop_all: 0.5, traffic_gb: 4.0, traffic_percent_hour: 100.0, user_dl_avg_thput: 45.2, user_dl_avg_thput_percent_hour: 99.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-04', cell_name: 'SIM-04-13-BTE', enodeb_id: 910003, cell_id: 13, province: 'BEN TRE', province_code: 'BTE', latitude: 10.247, longitude: 106.382, azimuth_deg: 21, beamwidth_deg: 65, cqi_avg: 12.37, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.7, service_drop_all: 0.2, traffic_gb: 2.9, traffic_percent_hour: 96.5, user_dl_avg_thput: 50.1, user_dl_avg_thput_percent_hour: 104.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-05', cell_name: 'SIM-05-11-AGG', enodeb_id: 910004, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 188, beamwidth_deg: 65, cqi_avg: 7.9, cqi_bad_ratio: 26.0, coverage_issue: 'NONE', cssr: 89.4, service_drop_all: 7.8, traffic_gb: 3.5, traffic_percent_hour: 88.0, user_dl_avg_thput: 20.5, user_dl_avg_thput_percent_hour: 58.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_s1signallingfailure', 'A4_erabrelabnormal'], is_anomaly: true },
    { node_name: 'SIM-05', cell_name: 'SIM-05-12-AGG', enodeb_id: 910004, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 308, beamwidth_deg: 65, cqi_avg: 12.58, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.0, service_drop_all: 0.7, traffic_gb: 3.8, traffic_percent_hour: 102.0, user_dl_avg_thput: 43.0, user_dl_avg_thput_percent_hour: 97.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-05', cell_name: 'SIM-05-13-AGG', enodeb_id: 910004, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.38, longitude: 105.435, azimuth_deg: 68, beamwidth_deg: 65, cqi_avg: 12.64, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.4, service_drop_all: 0.4, traffic_gb: 2.7, traffic_percent_hour: 98.0, user_dl_avg_thput: 46.8, user_dl_avg_thput_percent_hour: 101.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-06', cell_name: 'SIM-06-11-AGG', enodeb_id: 910005, cell_id: 11, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 235, beamwidth_deg: 65, cqi_avg: 12.53, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.2, service_drop_all: 0.5, traffic_gb: 4.1, traffic_percent_hour: 103.0, user_dl_avg_thput: 48.0, user_dl_avg_thput_percent_hour: 102.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-06', cell_name: 'SIM-06-12-AGG', enodeb_id: 910005, cell_id: 12, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 355, beamwidth_deg: 65, cqi_avg: 11.1, cqi_bad_ratio: 13.5, coverage_issue: 'CONGESTION', cssr: 97.9, service_drop_all: 1.4, traffic_gb: 6.3, traffic_percent_hour: 140.0, user_dl_avg_thput: 12.8, user_dl_avg_thput_percent_hour: 25.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_hoexefailure'], is_anomaly: true },
    { node_name: 'SIM-06', cell_name: 'SIM-06-13-AGG', enodeb_id: 910005, cell_id: 13, province: 'AN GIANG', province_code: 'AGG', latitude: 10.386, longitude: 105.442, azimuth_deg: 115, beamwidth_deg: 65, cqi_avg: 12.8, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.6, service_drop_all: 0.3, traffic_gb: 3.0, traffic_percent_hour: 99.0, user_dl_avg_thput: 47.5, user_dl_avg_thput_percent_hour: 100.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-07', cell_name: 'SIM-07-11-HCM', enodeb_id: 910006, cell_id: 11, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 282, beamwidth_deg: 65, cqi_avg: 8.05, cqi_bad_ratio: 25.0, coverage_issue: 'NONE', cssr: 90.2, service_drop_all: 7.1, traffic_gb: 8.4, traffic_percent_hour: 86.0, user_dl_avg_thput: 23.0, user_dl_avg_thput_percent_hour: 62.0, a1_rule_group: 'A1_rule_vh', a4_flags: ['A4_rrcfailure', 'A4_s1signallingfailure'], is_anomaly: true },
    { node_name: 'SIM-07', cell_name: 'SIM-07-12-HCM', enodeb_id: 910006, cell_id: 12, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 42, beamwidth_deg: 65, cqi_avg: 10.9, cqi_bad_ratio: 14.0, coverage_issue: 'CONGESTION', cssr: 97.4, service_drop_all: 1.9, traffic_gb: 9.2, traffic_percent_hour: 510.0, user_dl_avg_thput: 15.0, user_dl_avg_thput_percent_hour: 28.0, a1_rule_group: 'A1_rule_kt', a4_flags: ['A4_rrcincrease', 'A4_hoprepfailure'], is_anomaly: true },
    { node_name: 'SIM-07', cell_name: 'SIM-07-13-HCM', enodeb_id: 910006, cell_id: 13, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.776, longitude: 106.7, azimuth_deg: 162, beamwidth_deg: 65, cqi_avg: 12.76, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.5, service_drop_all: 0.4, traffic_gb: 6.8, traffic_percent_hour: 104.0, user_dl_avg_thput: 51.0, user_dl_avg_thput_percent_hour: 105.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-08', cell_name: 'SIM-08-11-HCM', enodeb_id: 910007, cell_id: 11, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 329, beamwidth_deg: 65, cqi_avg: 12.55, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.3, service_drop_all: 0.5, traffic_gb: 7.1, traffic_percent_hour: 101.5, user_dl_avg_thput: 49.5, user_dl_avg_thput_percent_hour: 103.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-08', cell_name: 'SIM-08-12-HCM', enodeb_id: 910007, cell_id: 12, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 89, beamwidth_deg: 65, cqi_avg: 12.39, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.1, service_drop_all: 0.6, traffic_gb: 6.5, traffic_percent_hour: 99.0, user_dl_avg_thput: 47.2, user_dl_avg_thput_percent_hour: 99.5, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false },
    { node_name: 'SIM-08', cell_name: 'SIM-08-13-HCM', enodeb_id: 910007, cell_id: 13, province: 'TP. HO CHI MINH', province_code: 'HCM', latitude: 10.782, longitude: 106.707, azimuth_deg: 209, beamwidth_deg: 65, cqi_avg: 12.49, cqi_bad_ratio: 0.0, coverage_issue: 'NONE', cssr: 99.7, service_drop_all: 0.3, traffic_gb: 5.9, traffic_percent_hour: 98.0, user_dl_avg_thput: 52.4, user_dl_avg_thput_percent_hour: 106.0, a1_rule_group: 'NORMAL', a4_flags: [], is_anomaly: false }
];

// Trọng số công thức Điểm ưu tiên thuê bao (Subscriber Impact Priority Score)
// Sẽ được hiệu chỉnh đồng bộ với đặc tả nghiệp vụ của Võ Anh Thao (Tuần 6)
const TRAFFIC_REF_GB = 10.0;
const WEIGHT_TRAFFIC = 0.5;
const WEIGHT_KPI_DROP = 0.3;
const WEIGHT_SITE_CELLS = 0.2;
const P1_THRESHOLD = 55.0;
const P2_THRESHOLD = 40.0;

/**
 * Tính điểm thiệt hại thuê bao (0..100) và phân hạng cứu hỏa P1 / P2 / P3 cho từng Cell
 */
function computeSubscriberImpactPriority(cell, siteDegradedCountMap) {
    const trafficGb = Number(cell.traffic_gb ?? 0);
    const cssr = Number(cell.cssr ?? 100);
    const drop = Number(cell.service_drop_all ?? 0);
    const thputPct = Number(cell.user_dl_avg_thput_percent_hour ?? 100);
    const coverageIssue = String(cell.coverage_issue || 'NONE').toUpperCase();
    const isDegraded = Boolean(cell.is_anomaly) || (cell.a1_rule_group && cell.a1_rule_group !== 'NORMAL');
    const siteDegradedCount = siteDegradedCountMap.get(cell.node_name) || 0;

    // 1. Thành phần lưu lượng thuê bao bị ảnh hưởng (chuẩn hóa 0..1 theo ngưỡng tham chiếu 10 GB/h)
    const trafficNorm = Math.min(1, Math.max(0, trafficGb / TRAFFIC_REF_GB));

    // 2. Thành phần mức suy giảm chất lượng kết nối (CSSR, Drop, suy giảm Throughput %)
    const cssrLoss = Math.min(1, Math.max(0, (99.5 - cssr) / 12.0));
    const dropSeverity = Math.min(1, Math.max(0, drop / 8.0));
    const thputLoss = Math.min(1, Math.max(0, (100.0 - thputPct) / 80.0));
    const kpiDegradationNorm = Math.min(1, 0.45 * cssrLoss + 0.30 * dropSeverity + 0.25 * thputLoss);

    // 3. Thành phần lan tỏa cấp trạm (số Cell cùng eNodeB đồng thời suy giảm / 3)
    const siteImpactNorm = Math.min(1, siteDegradedCount / 3.0);

    // Điểm cơ sở theo công thức trọng số 0.5 - 0.3 - 0.2 (thang 0..100)
    let score = (
        WEIGHT_TRAFFIC * trafficNorm +
        WEIGHT_KPI_DROP * kpiDegradationNorm +
        WEIGHT_SITE_CELLS * siteImpactNorm
    ) * 100.0;

    // Cộng điểm cảnh báo vô tuyến nếu phát hiện Lõm sóng vật lý hoặc Nghẽn tải cao điểm
    if (coverageIssue === 'COVERAGE_HOLE' || coverageIssue === 'CONGESTION') {
        score += 6.0;
    }

    // Nếu Cell vận hành hoàn toàn ổn định thì giới hạn điểm dưới ngưỡng P3
    if (!isDegraded && coverageIssue === 'NONE') {
        score = Math.min(score * 0.35, 25.0);
    }

    const priorityScore = Number(Math.min(100, Math.max(0, score)).toFixed(2));

    let priorityTier = 'P3';
    let slaHours = 8;
    let actionLabel = 'Theo dõi định kỳ và tối ưu tham số từ xa';

    if (priorityScore >= P1_THRESHOLD) {
        priorityTier = 'P1';
        slaHours = 2;
        actionLabel = 'Cứu hỏa khẩn cấp: Ưu tiên xử lý ngay trong 2 giờ (SLA P1)';
    } else if (priorityScore >= P2_THRESHOLD) {
        priorityTier = 'P2';
        slaHours = 4;
        actionLabel = 'Cảnh báo cao: Lên phương án can thiệp trong 4 giờ (SLA P2)';
    }

    const department = cell.a1_rule_group === 'A1_rule_vh'
        ? 'Phòng Vận hành'
        : (cell.a1_rule_group === 'A1_rule_kt' ? 'Phòng Kỹ thuật' : 'Ổn định');

    return {
        cell_name: cell.cell_name,
        node_name: cell.node_name,
        enodeb_id: cell.enodeb_id,
        cell_id: cell.cell_id,
        province: cell.province,
        province_code: cell.province_code,
        latitude: Number(cell.latitude),
        longitude: Number(cell.longitude),
        azimuth_deg: cell.azimuth_deg !== null && cell.azimuth_deg !== undefined ? Number(cell.azimuth_deg) : 0,
        beamwidth_deg: cell.beamwidth_deg !== null && cell.beamwidth_deg !== undefined ? Number(cell.beamwidth_deg) : 65,
        cqi_avg: cell.cqi_avg !== null && cell.cqi_avg !== undefined ? Number(cell.cqi_avg) : null,
        cqi_bad_ratio: cell.cqi_bad_ratio !== null && cell.cqi_bad_ratio !== undefined ? Number(cell.cqi_bad_ratio) : null,
        coverage_issue: coverageIssue,
        cssr: Number(cssr.toFixed(2)),
        service_drop_all: Number(drop.toFixed(2)),
        traffic_gb: Number(trafficGb.toFixed(2)),
        traffic_percent_hour: Number(Number(cell.traffic_percent_hour ?? 100).toFixed(2)),
        user_dl_avg_thput: Number(Number(cell.user_dl_avg_thput ?? 40).toFixed(2)),
        user_dl_avg_thput_percent_hour: Number(thputPct.toFixed(2)),
        a1_rule_group: cell.a1_rule_group || 'NORMAL',
        a4_flags: Array.isArray(cell.a4_flags) ? cell.a4_flags : [],
        is_anomaly: Boolean(cell.is_anomaly),
        site_degraded_cells: siteDegradedCount,
        department,
        priority_score: priorityScore,
        priority_tier: priorityTier,
        sla_hours: slaHours,
        action_recommendation: actionLabel,
        score_breakdown: {
            traffic_component: Number((WEIGHT_TRAFFIC * trafficNorm * 100).toFixed(2)),
            kpi_degradation_component: Number((WEIGHT_KPI_DROP * kpiDegradationNorm * 100).toFixed(2)),
            site_impact_component: Number((WEIGHT_SITE_CELLS * siteImpactNorm * 100).toFixed(2)),
            coverage_bonus: (coverageIssue === 'COVERAGE_HOLE' || coverageIssue === 'CONGESTION') && isDegraded ? 6.0 : 0.0
        }
    };
}

/**
 * GET /api/priority/ranking?province=HCM&tier=P1&include_normal=false&limit=33
 */
const getPriorityRanking = async (req, res) => {
    try {
        const {
            province,
            tier,
            include_normal = 'false',
            limit = '33'
        } = req.query;

        const parsedLimit = parseInt(limit, 10);
        if (isNaN(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số limit phải là số nguyên từ 1 đến 100'
            });
        }

        const normalizedTier = tier ? String(tier).trim().toUpperCase() : null;
        if (normalizedTier && !['P1', 'P2', 'P3'].includes(normalizedTier)) {
            return res.status(400).json({
                status: 'error',
                message: 'Tham số tier chỉ chấp nhận một trong các giá trị: P1, P2, P3'
            });
        }

        const normalizedProvince = province ? String(province).trim().toUpperCase() : null;
        const includeNormalBool = String(include_normal).trim().toLowerCase() === 'true';

        let rawCells = [];
        let dataSource = 'PostgreSQL_PostGIS';

        try {
            const sql = `
                SELECT
                    node_name, cell_name, enodeb_id, cell_id, province, province_code,
                    latitude, longitude, azimuth_deg, beamwidth_deg,
                    cqi_avg, cqi_bad_ratio, coverage_issue,
                    cssr, service_drop_all, traffic_gb, traffic_percent_hour,
                    user_dl_avg_thput, user_dl_avg_thput_percent_hour,
                    a1_rule_group, a4_flags, is_anomaly
                FROM network_cells
                ORDER BY id ASC;
            `;
            const result = await db.query(sql);
            rawCells = result.rows || [];
        } catch (dbErr) {
            dataSource = 'Fallback_Seed_Dataset';
            rawCells = FALLBACK_NETWORK_CELLS;
        }

        // Đếm số Cell suy giảm trên từng trạm eNodeB (toàn mạng trước khi lọc)
        const siteDegradedCountMap = new Map();
        rawCells.forEach((cell) => {
            const degraded = Boolean(cell.is_anomaly) || (cell.a1_rule_group && cell.a1_rule_group !== 'NORMAL');
            if (degraded) {
                siteDegradedCountMap.set(
                    cell.node_name,
                    (siteDegradedCountMap.get(cell.node_name) || 0) + 1
                );
            }
        });

        let ranked = rawCells.map((cell) => computeSubscriberImpactPriority(cell, siteDegradedCountMap));

        // Mặc định chỉ xếp hạng các Cell đang có cảnh báo suy giảm hoặc lỗi vùng phủ cho bảng Cứu hỏa NOC
        if (!includeNormalBool) {
            ranked = ranked.filter((c) => c.is_anomaly || c.a1_rule_group !== 'NORMAL' || c.coverage_issue !== 'NONE');
        }

        if (normalizedProvince && normalizedProvince !== 'ALL') {
            ranked = ranked.filter(
                (c) => String(c.province_code).toUpperCase() === normalizedProvince ||
                       String(c.province).toUpperCase().includes(normalizedProvince)
            );
        }

        // Thống kê tổng quan P1 / P2 / P3 trước khi lọc theo tier cụ thể
        const summary = {
            total_evaluated: ranked.length,
            p1_count: ranked.filter((c) => c.priority_tier === 'P1').length,
            p2_count: ranked.filter((c) => c.priority_tier === 'P2').length,
            p3_count: ranked.filter((c) => c.priority_tier === 'P3').length
        };

        if (normalizedTier) {
            ranked = ranked.filter((c) => c.priority_tier === normalizedTier);
        }

        // Sắp xếp giảm dần theo điểm thiệt hại thuê bao; nếu bằng điểm thì ưu tiên lưu lượng lớn hơn
        ranked.sort((a, b) => (b.priority_score - a.priority_score) || (b.traffic_gb - a.traffic_gb));

        const limitedRanked = ranked.slice(0, parsedLimit).map((item, idx) => ({
            rank: idx + 1,
            ...item
        }));

        return res.status(200).json({
            status: 'success',
            message: 'Xếp hạng mức độ ưu tiên xử lý sự cố theo thiệt hại thuê bao thành công',
            data_source: dataSource,
            filters: {
                province: normalizedProvince || 'ALL',
                tier: normalizedTier || 'ALL',
                include_normal: includeNormalBool,
                limit: parsedLimit
            },
            summary,
            data: limitedRanked,
            evaluated_at: new Date().toISOString()
        });
    } catch (error) {
        console.error('[PRIORITY ERROR getPriorityRanking]:', error.message);
        return res.status(500).json({
            status: 'error',
            message: 'Đã xảy ra lỗi khi tính toán bảng xếp hạng ưu tiên thuê bao',
            details: error.message
        });
    }
};

module.exports = {
    getPriorityRanking,
    computeSubscriberImpactPriority
};
