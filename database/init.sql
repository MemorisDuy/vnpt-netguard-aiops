-- ==============================================================================
-- KHỞI TẠO EXTENSION VÀ CƠ SỞ DỮ LIỆU KHÔNG GIAN POSTGIS (TRẠM & CELL 4G LTE)
-- Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
-- Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Database Architect)
-- ==============================================================================

-- 1. Kích hoạt extension không gian PostGIS cho phép lưu trữ và truy vấn tọa độ GPS
CREATE EXTENSION IF NOT EXISTS postgis;

-- 2. Tạo bảng danh sách trạm phát sóng tổng quan (stations)
-- Giữ nguyên cấu trúc bảng trạm để tương thích ngược với các API hiện hữu
CREATE TABLE IF NOT EXISTS stations (
    id SERIAL PRIMARY KEY,
    station_code VARCHAR(50) UNIQUE NOT NULL,       -- Mã định danh trạm (ví dụ: HCM_BTS_001)
    station_name VARCHAR(150) NOT NULL,             -- Tên vị trí đặt trạm
    province VARCHAR(100) DEFAULT 'TP. Ho Chi Minh', -- Tỉnh / Thành phố
    latitude DOUBLE PRECISION NOT NULL,             -- Vĩ độ (Lat)
    longitude DOUBLE PRECISION NOT NULL,            -- Kinh độ (Lng)
    geom GEOMETRY(Point, 4326),                     -- Tọa độ không gian hệ WGS 84 (EPSG 4326)
    latency_ms DOUBLE PRECISION DEFAULT 25.5,       -- Độ trễ mạng trung bình (ms)
    packet_loss_rate DOUBLE PRECISION DEFAULT 0.5,  -- Tỷ lệ mất gói tin (%)
    jitter_ms DOUBLE PRECISION DEFAULT 3.2,         -- Dao động độ trễ (ms)
    throughput_mbps DOUBLE PRECISION DEFAULT 85.0,  -- Thông lượng băng thông (Mbps)
    risk_level VARCHAR(20) DEFAULT 'LOW',           -- Mức độ rủi ro: 'LOW', 'MEDIUM', 'HIGH'
    is_anomaly BOOLEAN DEFAULT FALSE,               -- Đánh dấu bất thường (true / false)
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP  -- Thời điểm cập nhật thông số gần nhất
);

-- 3. Trigger tự động tính cột geom cho bảng stations khi thêm hoặc sửa tọa độ
CREATE OR REPLACE FUNCTION update_station_geom()
RETURNS TRIGGER AS $$
BEGIN
    NEW.geom := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_update_station_geom ON stations;
CREATE TRIGGER trg_update_station_geom
BEFORE INSERT OR UPDATE ON stations
FOR EACH ROW
EXECUTE FUNCTION update_station_geom();

-- Chỉ mục không gian (Spatial Index) tăng tốc truy vấn bán kính trên bảng stations
CREATE INDEX IF NOT EXISTS idx_stations_geom ON stations USING GIST(geom);

-- Nạp 7 trạm phát sóng mẫu tại khu vực TP. Hồ Chí Minh để kiểm thử API nền
INSERT INTO stations (station_code, station_name, province, latitude, longitude, latency_ms, packet_loss_rate, jitter_ms, throughput_mbps, risk_level, is_anomaly)
VALUES
('HCM_BTS_001', 'Tram VNPT Net 2 - Quan 1', 'TP. Ho Chi Minh', 10.7769, 106.7009, 15.2, 0.1, 1.5, 120.5, 'LOW', FALSE),
('HCM_BTS_002', 'Tram DH GTVT TP.HCM (UTH) - Binh Thanh', 'TP. Ho Chi Minh', 10.8018, 106.7114, 22.4, 0.4, 2.8, 95.0, 'LOW', FALSE),
('HCM_BTS_003', 'Tram Nga tu Hang Xanh - Binh Thanh', 'TP. Ho Chi Minh', 10.8015, 106.7142, 68.5, 4.2, 12.1, 35.0, 'HIGH', TRUE),
('HCM_BTS_004', 'Tram Ben xe Mien Dong cu - Binh Thanh', 'TP. Ho Chi Minh', 10.8143, 106.7107, 75.0, 5.8, 15.4, 22.0, 'HIGH', TRUE),
('HCM_BTS_005', 'Tram Khu Cong Nghe Cao - TP. Thu Duc', 'TP. Ho Chi Minh', 10.8544, 106.7845, 18.0, 0.2, 1.8, 110.0, 'LOW', FALSE),
('HCM_BTS_006', 'Tram Cau Sai Gon - Thao Dien', 'TP. Ho Chi Minh', 10.7997, 106.7262, 45.0, 2.1, 6.5, 60.0, 'MEDIUM', FALSE),
('HCM_BTS_007', 'Tram San bay Tan Son Nhat - Tan Binh', 'TP. Ho Chi Minh', 10.8185, 106.6588, 82.0, 6.5, 18.0, 15.5, 'HIGH', TRUE)
ON CONFLICT (station_code) DO NOTHING;

-- ==============================================================================
-- 4. MỞ RỘNG MÔ HÌNH NGHIỆP VỤ VNPT NET: 1 TRẠM (NODE_NAME) - 3 CELL (CELL_NAME)
-- ==============================================================================
-- Nghiệp vụ thực tế:
-- - Mỗi trạm eNodeB (node_name) thường quản lý 3 cell phủ sóng các hướng khác nhau.
-- - Mỗi cell được đánh giá qua 5 KPI Tầng 1 (cssr, service_drop_all, Traffic down/up,
--   user_dl_avg_thput) và phân thành 2 nhóm lỗi:
--     + 'A1_rule_vh' (Nhóm Vận hành): Lỗi cssr, service_drop_all, hoặc Traffic down.
--     + 'A1_rule_kt' (Nhóm Kỹ thuật): Lỗi Traffic up hoặc suy giảm user_dl_avg_thput.
--     + 'NORMAL': Cell vận hành bình thường.
-- - Tầng 2 (a4_flags): Lưu danh sách cờ nguyên nhân gốc A4 (RRC, S1, E-RAB, Handover).
-- - Tầng 3 (Spatial Clustering): Gom cụm các cell suy giảm gần nhau theo cột geom.
CREATE TABLE IF NOT EXISTS network_cells (
    id SERIAL PRIMARY KEY,
    station_id INTEGER REFERENCES stations(id) ON DELETE SET NULL, -- Liên kết tùy chọn về bảng stations
    node_name VARCHAR(60) NOT NULL,                               -- Tên trạm eNodeB (VD: 4G-DEMO01M-CTO)
    cell_name VARCHAR(60) UNIQUE NOT NULL,                        -- Tên định danh Cell (VD: 4G-DEMO01M11-CTO)
    enodeb_id INTEGER NOT NULL,                                   -- Mã eNodeB
    cell_id INTEGER NOT NULL,                                     -- Mã số Cell (thường là 11, 12, 13)
    province VARCHAR(80) NOT NULL,                                -- Tên tỉnh/thành (CAN THO, BEN TRE, AN GIANG)
    province_code VARCHAR(10) NOT NULL,                           -- Mã 3 ký tự cuối của CELL_NAME (CTO, BTE, AGG)
    latitude DOUBLE PRECISION NOT NULL,                           -- Vĩ độ phục vụ gom cụm tọa độ
    longitude DOUBLE PRECISION NOT NULL,                          -- Kinh độ phục vụ gom cụm tọa độ
    geom GEOMETRY(Point, 4326),                                   -- Điểm không gian PostGIS (WGS 84)
    cssr DOUBLE PRECISION DEFAULT 99.5,                           -- Tỷ lệ thiết lập cuộc gọi thành công (%)
    service_drop_all DOUBLE PRECISION DEFAULT 0.5,                -- Tỷ lệ rớt cuộc gọi (%)
    traffic_gb DOUBLE PRECISION DEFAULT 4.0,                      -- Lưu lượng dữ liệu trong giờ (GB)
    traffic_percent_hour DOUBLE PRECISION DEFAULT 100.0,          -- Tỷ lệ lưu lượng so với TB 12 mẫu cùng giờ/thứ (%)
    user_dl_avg_thput DOUBLE PRECISION DEFAULT 42.0,              -- Thông lượng tải xuống trung bình người dùng (Mbps)
    user_dl_avg_thput_percent_hour DOUBLE PRECISION DEFAULT 100.0,-- Tỷ lệ thông lượng so với TB 12 mẫu (%)
    a1_rule_group VARCHAR(30) DEFAULT 'NORMAL',                   -- Nhóm lỗi Tầng 1: 'A1_rule_vh', 'A1_rule_kt', 'NORMAL'
    a4_flags TEXT[] DEFAULT '{}',                                 -- Mảng cờ nguyên nhân gốc A4 (Tầng 2)
    is_anomaly BOOLEAN DEFAULT FALSE,                             -- Cờ xác nhận Cell đang suy giảm (TRUE/FALSE)
    sta_datetime TIMESTAMP DEFAULT CURRENT_TIMESTAMP              -- Mốc thời gian đo lường theo giờ
);

-- Trigger tự động tính cột geom cho bảng network_cells
CREATE OR REPLACE FUNCTION update_network_cell_geom()
RETURNS TRIGGER AS $$
BEGIN
    NEW.geom := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_update_network_cell_geom ON network_cells;
CREATE TRIGGER trg_update_network_cell_geom
BEFORE INSERT OR UPDATE ON network_cells
FOR EACH ROW
EXECUTE FUNCTION update_network_cell_geom();

-- Tạo các chỉ mục tăng tốc truy vấn không gian và lọc theo tỉnh / nhóm lỗi VNPT
CREATE INDEX IF NOT EXISTS idx_network_cells_geom ON network_cells USING GIST(geom);
CREATE INDEX IF NOT EXISTS idx_network_cells_province_code ON network_cells (province_code);
CREATE INDEX IF NOT EXISTS idx_network_cells_a1_group ON network_cells (a1_rule_group);

-- 5. Nạp 9 Cell mẫu (3 Trạm x 3 Cell/Trạm) tại 3 tỉnh (CTO, BTE, AGG) theo đúng mã mẫu VNPT NET
INSERT INTO network_cells (
    node_name, cell_name, enodeb_id, cell_id, province, province_code,
    latitude, longitude, cssr, service_drop_all, traffic_gb, traffic_percent_hour,
    user_dl_avg_thput, user_dl_avg_thput_percent_hour, a1_rule_group, a4_flags, is_anomaly
)
VALUES
-- Trạm 1 tại Cần Thơ (CTO): 4G-CRA032M-CTO (eNodeB 620251)
('4G-CRA032M-CTO', '4G-CRA032M11-CTO', 620251, 11, 'CAN THO', 'CTO', 10.0341, 105.7875, 91.2, 6.4, 6.2, 85.0, 28.5, 72.0, 'A1_rule_vh', ARRAY['A4_rrcfailure', 'A4_erabrelabnormal'], TRUE),
('4G-CRA032M-CTO', '4G-CRA032M12-CTO', 620251, 12, 'CAN THO', 'CTO', 10.0365, 105.7892, 92.8, 5.8, 5.5, 8.5, 24.0, 65.0, 'A1_rule_vh', ARRAY['A4_s1signallingfailure', 'A4_erabfailure'], TRUE),
('4G-CRA032M-CTO', '4G-CRA032M13-CTO', 620251, 13, 'CAN THO', 'CTO', 10.0318, 105.7848, 99.4, 0.4, 4.8, 104.0, 48.0, 102.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- Trạm 2 tại Bến Tre (BTE): 4G-CTH013M-BTE (eNodeB 650052)
('4G-CTH013M-BTE', '4G-CTH013M11-BTE', 650052, 11, 'BEN TRE', 'BTE', 10.2433, 106.3755, 98.1, 1.2, 4.2, 510.0, 18.0, 42.0, 'A1_rule_kt', ARRAY['A4_rrcincrease'], TRUE),
('4G-CTH013M-BTE', '4G-CTH013M12-BTE', 650052, 12, 'BEN TRE', 'BTE', 10.2450, 106.3780, 97.6, 1.8, 11.4, 135.0, 9.5, 24.0, 'A1_rule_kt', ARRAY['A4_hoprepfailure', 'A4_hoexefailure'], TRUE),
('4G-CTH013M-BTE', '4G-CTH013M13-BTE', 650052, 13, 'BEN TRE', 'BTE', 10.2410, 106.3720, 99.6, 0.3, 3.9, 98.5, 52.0, 105.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- Trạm 3 tại An Giang (AGG): 4G-CPH070M-AGG (eNodeB 630724)
('4G-CPH070M-AGG', '4G-CPH070M11-AGG', 630724, 11, 'AN GIANG', 'AGG', 10.3864, 105.4352, 88.5, 8.2, 2.4, 92.0, 21.0, 60.0, 'A1_rule_vh', ARRAY['A4_erabrelabnormal'], TRUE),
('4G-CPH070M-AGG', '4G-CPH070M12-AGG', 630724, 12, 'AN GIANG', 'AGG', 10.3880, 105.4375, 99.2, 0.6, 3.1, 101.0, 46.5, 99.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('4G-CPH070M-AGG', '4G-CPH070M13-AGG', 630724, 13, 'AN GIANG', 'AGG', 10.3845, 105.4328, 99.5, 0.5, 2.8, 97.0, 44.0, 96.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- ==============================================================================
-- 6. ĐỒNG BỘ 24 CELL MÔ PHỎNG 4 TỈNH MIỀN NAM (CTO, BTE, AGG, HCM) TỪ PIPELINE ETL
-- ==============================================================================
-- Cần Thơ (CTO) - 2 trạm gần nhau (~0.96 km) phục vụ gom cụm suy giảm không gian
('SIM-01', 'SIM-01-11-SMA', 910000, 11, 'CAN THO', 'CTO', 10.045000, 105.746000, 90.8, 6.7, 5.8, 95.0, 25.4, 68.0, 'A1_rule_vh', ARRAY['A4_rrcfailure', 'A4_erabrelabnormal'], TRUE),
('SIM-01', 'SIM-01-12-SMA', 910000, 12, 'CAN THO', 'CTO', 10.045000, 105.746000, 93.2, 5.4, 4.9, 8.1, 18.2, 45.0, 'A1_rule_vh', ARRAY['A4_s1signallingfailure', 'A4_erabfailure'], TRUE),
('SIM-01', 'SIM-01-13-SMA', 910000, 13, 'CAN THO', 'CTO', 10.045000, 105.746000, 99.4, 0.4, 3.6, 102.0, 46.5, 101.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-02', 'SIM-02-11-CTO', 910001, 11, 'CAN THO', 'CTO', 10.053000, 105.750000, 92.1, 5.9, 6.1, 90.0, 22.8, 61.0, 'A1_rule_vh', ARRAY['A4_rrcfailure'], TRUE),
('SIM-02', 'SIM-02-12-CTO', 910001, 12, 'CAN THO', 'CTO', 10.053000, 105.750000, 98.0, 1.3, 4.4, 480.0, 16.5, 38.0, 'A1_rule_kt', ARRAY['A4_rrcincrease'], TRUE),
('SIM-02', 'SIM-02-13-CTO', 910001, 13, 'CAN THO', 'CTO', 10.053000, 105.750000, 99.6, 0.3, 3.8, 99.5, 49.0, 103.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- Bến Tre (BTE) - 2 trạm
('SIM-03', 'SIM-03-11-SMB', 910002, 11, 'BEN TRE', 'BTE', 10.241000, 106.375000, 91.5, 6.2, 4.7, 94.0, 26.0, 70.0, 'A1_rule_vh', ARRAY['A4_erabrelabnormal'], TRUE),
('SIM-03', 'SIM-03-12-SMB', 910002, 12, 'BEN TRE', 'BTE', 10.241000, 106.375000, 99.1, 0.5, 5.1, 105.0, 44.0, 98.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-03', 'SIM-03-13-SMB', 910002, 13, 'BEN TRE', 'BTE', 10.241000, 106.375000, 99.5, 0.4, 3.2, 97.0, 47.0, 100.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-04', 'SIM-04-11-BTE', 910003, 11, 'BEN TRE', 'BTE', 10.247000, 106.382000, 98.2, 1.1, 4.8, 490.0, 14.2, 27.0, 'A1_rule_kt', ARRAY['A4_hoprepfailure'], TRUE),
('SIM-04', 'SIM-04-12-BTE', 910003, 12, 'BEN TRE', 'BTE', 10.247000, 106.382000, 99.3, 0.5, 4.0, 100.0, 45.2, 99.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-04', 'SIM-04-13-BTE', 910003, 13, 'BEN TRE', 'BTE', 10.247000, 106.382000, 99.7, 0.2, 2.9, 96.5, 50.1, 104.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- An Giang (AGG) - 2 trạm
('SIM-05', 'SIM-05-11-AGG', 910004, 11, 'AN GIANG', 'AGG', 10.380000, 105.435000, 89.4, 7.8, 3.5, 88.0, 20.5, 58.0, 'A1_rule_vh', ARRAY['A4_s1signallingfailure', 'A4_erabrelabnormal'], TRUE),
('SIM-05', 'SIM-05-12-AGG', 910004, 12, 'AN GIANG', 'AGG', 10.380000, 105.435000, 99.0, 0.7, 3.8, 102.0, 43.0, 97.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-05', 'SIM-05-13-AGG', 910004, 13, 'AN GIANG', 'AGG', 10.380000, 105.435000, 99.4, 0.4, 2.7, 98.0, 46.8, 101.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-06', 'SIM-06-11-AGG', 910005, 11, 'AN GIANG', 'AGG', 10.386000, 105.442000, 99.2, 0.5, 4.1, 103.0, 48.0, 102.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-06', 'SIM-06-12-AGG', 910005, 12, 'AN GIANG', 'AGG', 10.386000, 105.442000, 97.9, 1.4, 6.3, 140.0, 12.8, 25.0, 'A1_rule_kt', ARRAY['A4_hoexefailure'], TRUE),
('SIM-06', 'SIM-06-13-AGG', 910005, 13, 'AN GIANG', 'AGG', 10.386000, 105.442000, 99.6, 0.3, 3.0, 99.0, 47.5, 100.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),

-- TP. Hồ Chí Minh (HCM) - 2 trạm
('SIM-07', 'SIM-07-11-HCM', 910006, 11, 'TP. HO CHI MINH', 'HCM', 10.776000, 106.700000, 90.2, 7.1, 8.4, 86.0, 23.0, 62.0, 'A1_rule_vh', ARRAY['A4_rrcfailure', 'A4_s1signallingfailure'], TRUE),
('SIM-07', 'SIM-07-12-HCM', 910006, 12, 'TP. HO CHI MINH', 'HCM', 10.776000, 106.700000, 97.4, 1.9, 9.2, 510.0, 15.0, 28.0, 'A1_rule_kt', ARRAY['A4_rrcincrease', 'A4_hoprepfailure'], TRUE),
('SIM-07', 'SIM-07-13-HCM', 910006, 13, 'TP. HO CHI MINH', 'HCM', 10.776000, 106.700000, 99.5, 0.4, 6.8, 104.0, 51.0, 105.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-08', 'SIM-08-11-HCM', 910007, 11, 'TP. HO CHI MINH', 'HCM', 10.782000, 106.707000, 99.3, 0.5, 7.1, 101.5, 49.5, 103.0, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-08', 'SIM-08-12-HCM', 910007, 12, 'TP. HO CHI MINH', 'HCM', 10.782000, 106.707000, 99.1, 0.6, 6.5, 99.0, 47.2, 99.5, 'NORMAL', ARRAY[]::TEXT[], FALSE),
('SIM-08', 'SIM-08-13-HCM', 910007, 13, 'TP. HO CHI MINH', 'HCM', 10.782000, 106.707000, 99.7, 0.3, 5.9, 98.0, 52.4, 106.0, 'NORMAL', ARRAY[]::TEXT[], FALSE)
ON CONFLICT (cell_name) DO NOTHING;

-- ==============================================================================
-- 7. BẢNG LỊCH SỬ KPI 12 GIỜ THEO CELL (PHỤC VỤ MÔ HÌNH LSTM CHUỖI THỜI GIAN A4)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS cell_kpi_history (
    id SERIAL PRIMARY KEY,
    cell_name VARCHAR(60) NOT NULL REFERENCES network_cells(cell_name) ON DELETE CASCADE,
    sta_datetime TIMESTAMP NOT NULL,
    cssr DOUBLE PRECISION NOT NULL,
    service_drop_all DOUBLE PRECISION NOT NULL,
    traffic_gb DOUBLE PRECISION NOT NULL,
    traffic_percent_hour DOUBLE PRECISION DEFAULT 100.0,
    user_dl_avg_thput DOUBLE PRECISION NOT NULL,
    user_dl_avg_thput_percent_hour DOUBLE PRECISION DEFAULT 100.0,
    a1_rule_group VARCHAR(30) DEFAULT 'NORMAL',
    a4_flags TEXT[] DEFAULT '{}',
    is_anomaly BOOLEAN DEFAULT FALSE,
    UNIQUE (cell_name, sta_datetime)
);

CREATE INDEX IF NOT EXISTS idx_cell_kpi_history_cell_time
    ON cell_kpi_history (cell_name, sta_datetime DESC);

-- Nạp chuỗi lịch sử 12 giờ mẫu cho Cell trọng điểm để kiểm thử API /cell-history/:cellName
INSERT INTO cell_kpi_history (
    cell_name, sta_datetime, cssr, service_drop_all, traffic_gb,
    traffic_percent_hour, user_dl_avg_thput, user_dl_avg_thput_percent_hour,
    a1_rule_group, a4_flags, is_anomaly
)
SELECT
    'SIM-01-11-SMA',
    NOW() - (g.h || ' hours')::INTERVAL,
    CASE WHEN g.h <= 4 THEN 91.2 - (4 - g.h) * 0.2 ELSE 99.1 END,
    CASE WHEN g.h <= 4 THEN 6.1 + (4 - g.h) * 0.3 ELSE 0.5 END,
    5.8 + (g.h % 3) * 0.4,
    CASE WHEN g.h <= 4 THEN 88.0 ELSE 101.0 END,
    CASE WHEN g.h <= 4 THEN 24.5 ELSE 46.0 END,
    CASE WHEN g.h <= 4 THEN 68.0 ELSE 100.0 END,
    CASE WHEN g.h <= 4 THEN 'A1_rule_vh' ELSE 'NORMAL' END,
    CASE WHEN g.h <= 4 THEN ARRAY['A4_rrcfailure', 'A4_erabrelabnormal'] ELSE ARRAY[]::TEXT[] END,
    (g.h <= 4)
FROM generate_series(1, 12) AS g(h)
ON CONFLICT (cell_name, sta_datetime) DO NOTHING;

INSERT INTO cell_kpi_history (
    cell_name, sta_datetime, cssr, service_drop_all, traffic_gb,
    traffic_percent_hour, user_dl_avg_thput, user_dl_avg_thput_percent_hour,
    a1_rule_group, a4_flags, is_anomaly
)
SELECT
    'SIM-07-11-HCM',
    NOW() - (g.h || ' hours')::INTERVAL,
    CASE WHEN g.h <= 3 THEN 90.2 ELSE 99.3 END,
    CASE WHEN g.h <= 3 THEN 7.1 ELSE 0.4 END,
    8.2 + (g.h % 2) * 0.5,
    CASE WHEN g.h <= 3 THEN 86.0 ELSE 103.0 END,
    CASE WHEN g.h <= 3 THEN 23.0 ELSE 49.0 END,
    CASE WHEN g.h <= 3 THEN 62.0 ELSE 102.0 END,
    CASE WHEN g.h <= 3 THEN 'A1_rule_vh' ELSE 'NORMAL' END,
    CASE WHEN g.h <= 3 THEN ARRAY['A4_rrcfailure', 'A4_s1signallingfailure'] ELSE ARRAY[]::TEXT[] END,
    (g.h <= 3)
FROM generate_series(1, 12) AS g(h)
ON CONFLICT (cell_name, sta_datetime) DO NOTHING;

-- ==============================================================================
-- 8. NÂNG CẤP LƯỢC ĐỒ V2 TUẦN 6: AZIMUTH, BEAMWIDTH, CQI & PHÂN LOẠI PHỦ SÓNG
-- Phụ trách: Nguyễn Ngọc Duy (Tech Lead & Database Architect)
-- Đồng bộ với pipeline dữ liệu CQI/Azimuth v2 của Nguyễn Thị Thanh Thúy (PR #40)
-- ==============================================================================

-- 8.1. Mở rộng bảng network_cells (dùng ADD COLUMN IF NOT EXISTS để tương thích ngược)
ALTER TABLE network_cells
    ADD COLUMN IF NOT EXISTS azimuth_deg DOUBLE PRECISION DEFAULT 0,
    ADD COLUMN IF NOT EXISTS beamwidth_deg DOUBLE PRECISION DEFAULT 65,
    ADD COLUMN IF NOT EXISTS cqi_avg DOUBLE PRECISION DEFAULT 12.5,
    ADD COLUMN IF NOT EXISTS cqi_bad_ratio DOUBLE PRECISION DEFAULT 0.0,
    ADD COLUMN IF NOT EXISTS coverage_issue VARCHAR(30) DEFAULT 'NONE';

CREATE INDEX IF NOT EXISTS idx_network_cells_coverage_issue
    ON network_cells (coverage_issue);

-- 8.2. Mở rộng bảng cell_kpi_history phục vụ AI giai đoạn 2 (CQI, Time-to-Breach, XAI)
ALTER TABLE cell_kpi_history
    ADD COLUMN IF NOT EXISTS cqi_avg DOUBLE PRECISION DEFAULT 12.5,
    ADD COLUMN IF NOT EXISTS cqi_bad_ratio DOUBLE PRECISION DEFAULT 0.0,
    ADD COLUMN IF NOT EXISTS coverage_issue VARCHAR(30) DEFAULT 'NONE';

-- 8.3. Cập nhật góc phương vị 3 cánh (azimuth_deg), độ mở búp sóng (beamwidth_deg = 65),
--      chỉ số CQI và nhãn phân loại vùng phủ sóng (COVERAGE_HOLE / CONGESTION / NONE) cho đủ 33 Cell
UPDATE network_cells AS nc
SET
    azimuth_deg = v.azimuth_deg,
    beamwidth_deg = v.beamwidth_deg,
    cqi_avg = v.cqi_avg,
    cqi_bad_ratio = v.cqi_bad_ratio,
    coverage_issue = v.coverage_issue
FROM (
    VALUES
    -- 9 Cell mẫu chuẩn VNPT NET (Cell 11 = 0°, Cell 12 = 120°, Cell 13 = 240°)
    ('4G-CRA032M11-CTO',   0.0, 65.0,  8.15, 24.5, 'NONE'),
    ('4G-CRA032M12-CTO', 120.0, 65.0,  4.20, 76.0, 'COVERAGE_HOLE'),
    ('4G-CRA032M13-CTO', 240.0, 65.0, 12.60,  0.5, 'NONE'),
    ('4G-CTH013M11-BTE',   0.0, 65.0, 10.80, 12.5, 'CONGESTION'),
    ('4G-CTH013M12-BTE', 120.0, 65.0, 10.20, 15.0, 'CONGESTION'),
    ('4G-CTH013M13-BTE', 240.0, 65.0, 12.75,  0.0, 'NONE'),
    ('4G-CPH070M11-AGG',   0.0, 65.0,  7.85, 27.0, 'NONE'),
    ('4G-CPH070M12-AGG', 120.0, 65.0, 12.45,  1.0, 'NONE'),
    ('4G-CPH070M13-AGG', 240.0, 65.0, 12.50,  0.8, 'NONE'),

    -- 24 Cell mô phỏng 4 tỉnh (đồng bộ góc xoay thực tế từ vnpt_cell_azimuth_v2.csv)
    ('SIM-01-11-SMA',      0.0, 65.0,  3.53, 88.0, 'COVERAGE_HOLE'),
    ('SIM-01-12-SMA',    120.0, 65.0,  4.45, 72.0, 'COVERAGE_HOLE'),
    ('SIM-01-13-SMA',    240.0, 65.0, 12.73,  0.0, 'NONE'),
    ('SIM-02-11-CTO',     47.0, 65.0,  8.32, 22.0, 'NONE'),
    ('SIM-02-12-CTO',    167.0, 65.0, 12.36,  8.0, 'CONGESTION'),
    ('SIM-02-13-CTO',    287.0, 65.0, 12.54,  0.0, 'NONE'),
    ('SIM-03-11-SMB',     94.0, 65.0,  3.81, 88.0, 'COVERAGE_HOLE'),
    ('SIM-03-12-SMB',    214.0, 65.0, 12.68,  0.0, 'NONE'),
    ('SIM-03-13-SMB',    334.0, 65.0, 12.68,  0.0, 'NONE'),
    ('SIM-04-11-BTE',    141.0, 65.0, 11.40, 11.0, 'CONGESTION'),
    ('SIM-04-12-BTE',    261.0, 65.0, 12.74,  0.0, 'NONE'),
    ('SIM-04-13-BTE',     21.0, 65.0, 12.37,  0.0, 'NONE'),
    ('SIM-05-11-AGG',    188.0, 65.0,  7.90, 26.0, 'NONE'),
    ('SIM-05-12-AGG',    308.0, 65.0, 12.58,  0.0, 'NONE'),
    ('SIM-05-13-AGG',     68.0, 65.0, 12.64,  0.0, 'NONE'),
    ('SIM-06-11-AGG',    235.0, 65.0, 12.53,  0.0, 'NONE'),
    ('SIM-06-12-AGG',    355.0, 65.0, 11.10, 13.5, 'CONGESTION'),
    ('SIM-06-13-AGG',    115.0, 65.0, 12.80,  0.0, 'NONE'),
    ('SIM-07-11-HCM',    282.0, 65.0,  8.05, 25.0, 'NONE'),
    ('SIM-07-12-HCM',     42.0, 65.0, 10.90, 14.0, 'CONGESTION'),
    ('SIM-07-13-HCM',    162.0, 65.0, 12.76,  0.0, 'NONE'),
    ('SIM-08-11-HCM',    329.0, 65.0, 12.55,  0.0, 'NONE'),
    ('SIM-08-12-HCM',     89.0, 65.0, 12.39,  0.0, 'NONE'),
    ('SIM-08-13-HCM',    209.0, 65.0, 12.49,  0.0, 'NONE')
) AS v(cell_name, azimuth_deg, beamwidth_deg, cqi_avg, cqi_bad_ratio, coverage_issue)
WHERE nc.cell_name = v.cell_name;

-- 8.4. Đồng bộ CQI & coverage_issue cho lịch sử 12 giờ của SIM-01-11-SMA, SIM-07-11-HCM và bổ sung SIM-02-12-CTO
UPDATE cell_kpi_history
SET
    cqi_avg = CASE WHEN is_anomaly THEN 3.53 ELSE 12.45 END,
    cqi_bad_ratio = CASE WHEN is_anomaly THEN 88.0 ELSE 1.2 END,
    coverage_issue = CASE WHEN is_anomaly THEN 'COVERAGE_HOLE' ELSE 'NONE' END
WHERE cell_name = 'SIM-01-11-SMA';

UPDATE cell_kpi_history
SET
    cqi_avg = CASE WHEN is_anomaly THEN 8.05 ELSE 12.60 END,
    cqi_bad_ratio = CASE WHEN is_anomaly THEN 25.0 ELSE 0.5 END,
    coverage_issue = 'NONE'
WHERE cell_name = 'SIM-07-11-HCM';

INSERT INTO cell_kpi_history (
    cell_name, sta_datetime, cssr, service_drop_all, traffic_gb,
    traffic_percent_hour, user_dl_avg_thput, user_dl_avg_thput_percent_hour,
    a1_rule_group, a4_flags, is_anomaly, cqi_avg, cqi_bad_ratio, coverage_issue
)
SELECT
    'SIM-02-12-CTO',
    NOW() - (g.h || ' hours')::INTERVAL,
    CASE WHEN g.h <= 4 THEN 98.0 ELSE 99.5 END,
    CASE WHEN g.h <= 4 THEN 1.3 ELSE 0.3 END,
    CASE WHEN g.h <= 4 THEN 9.8 + (4 - g.h) * 0.6 ELSE 4.2 END,
    CASE WHEN g.h <= 4 THEN 480.0 ELSE 102.0 END,
    CASE WHEN g.h <= 4 THEN 16.5 ELSE 44.0 END,
    CASE WHEN g.h <= 4 THEN 38.0 ELSE 101.0 END,
    CASE WHEN g.h <= 4 THEN 'A1_rule_kt' ELSE 'NORMAL' END,
    CASE WHEN g.h <= 4 THEN ARRAY['A4_rrcincrease'] ELSE ARRAY[]::TEXT[] END,
    (g.h <= 4),
    CASE WHEN g.h <= 4 THEN 12.36 ELSE 12.55 END,
    CASE WHEN g.h <= 4 THEN 8.0 ELSE 0.0 END,
    CASE WHEN g.h <= 4 THEN 'CONGESTION' ELSE 'NONE' END
FROM generate_series(1, 12) AS g(h)
ON CONFLICT (cell_name, sta_datetime) DO NOTHING;
