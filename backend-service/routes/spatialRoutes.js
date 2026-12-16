// ==============================================================================
// ROUTES: ĐỊNH TUYẾN MODULE DỮ LIỆU KHÔNG GIAN ĐỊA LÝ & GOM CỤM POSTGIS (GEOJSON)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách: Ngọc Lân (Full-stack API Không gian - PostGIS)
// ==============================================================================

const express = require('express');
const router = express.Router();

// Nạp controller xử lý truy vấn không gian PostGIS (ST_AsGeoJSON, ST_ClusterDBSCAN, ST_DWithin)
const spatialController = require('../controllers/spatialController');

/**
 * ------------------------------------------------------------------------------
 * 1. TUYẾN ĐƯỜNG: LẤY DỮ LIỆU TỌA ĐỘ TRẠM PHÁT SÓNG ĐỊNH DẠNG CHUẨN GEOJSON
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/spatial/stations-geojson
 * Tham số query (tùy chọn): ?risk_level=HIGH&area=...&search=...&is_anomaly=true&bbox=...
 * (Hỗ trợ thêm ?mode=clusters hoặc ?source=cells)
 */
router.get('/stations-geojson', spatialController.getStationsGeoJSON);

/**
 * ------------------------------------------------------------------------------
 * 2. TUYẾN ĐƯỜNG: GOM CỤM KHU VỰC SUY GIẢM CHẤT LƯỢNG MẠNG VNPT NET (POSTGIS)
 * ------------------------------------------------------------------------------
 * Endpoints:
 * - GET /api/spatial/clusters-geojson
 * - GET /api/spatial/vnpt-clusters
 * - GET /api/spatial/degraded-clusters
 * - GET /api/spatial/clusters
 * Tham số query (tùy chọn): ?radius=3000&min_cells=1&province_code=CTO&a1_rule_group=A1_rule_vh&a4_flag=...
 * Mô tả: Dùng PostGIS ST_ClusterDBSCAN và ST_DWithin gom cụm các Cell suy giảm tập trung
 *        gần nhau theo tọa độ và trả về GeoJSON Khu vực suy giảm (kèm danh sách Cell lỗi bên trong).
 */
router.get('/clusters-geojson', spatialController.getDegradedClustersGeoJSON);
router.get('/vnpt-clusters', spatialController.getDegradedClustersGeoJSON);
router.get('/degraded-clusters', spatialController.getDegradedClustersGeoJSON);
router.get('/clusters', spatialController.getDegradedClustersGeoJSON);

/**
 * ------------------------------------------------------------------------------
 * 3. TUYẾN ĐƯỜNG: LẤY DỮ LIỆU GEOJSON CHI TIẾT TỪNG CELL 4G LTE VNPT NET
 * ------------------------------------------------------------------------------
 * Endpoints:
 * - GET /api/spatial/cells-geojson
 * - GET /api/spatial/vnpt-cells
 * Tham số query (tùy chọn): ?province_code=CTO&a1_rule_group=A1_rule_vh&is_anomaly=true&node_name=...
 */
router.get('/cells-geojson', spatialController.getVnptCellsGeoJSON);
router.get('/vnpt-cells', spatialController.getVnptCellsGeoJSON);

/**
 * ------------------------------------------------------------------------------
 * 4. TUYẾN ĐƯỜNG: QUÉT CÁC CELL 4G LÂN CẬN QUANH TÂM SỰ CỐ (POSTGIS ST_DWithin)
 * ------------------------------------------------------------------------------
 * Endpoint: GET /api/spatial/nearby-cells
 * Tham số query: ?lat=...&lng=...&radius=3000&exclude_cell=...&only_anomaly=false&limit=50
 * Mô tả: Quét các Cell 4G xung quanh tâm sự cố theo mét (sắp xếp từ gần đến xa)
 *        phục vụ kiểm tra lỗi chuyển vùng Handover và điều phối kỹ sư gần nhất.
 */
router.get('/nearby-cells', spatialController.getNearbyCells);

/**
 * ------------------------------------------------------------------------------
 * 5. TUYẾN ĐƯỜNG (TÍNH NĂNG #6): QUẠT PHỦ SÓNG 3 CÁNH ĐỊNH HƯỚNG (SECTOR POLYGON)
 * ------------------------------------------------------------------------------
 * Endpoints:
 * - GET /api/spatial/sectors
 * - GET /api/spatial/sectors-geojson
 * Tham số query (tùy chọn): ?province=CTO&radius=500&coverage_issue=COVERAGE_HOLE&a1_rule_group=A1_rule_vh
 * Mô tả: Dùng PostGIS ST_Project + ST_MakePolygon dựng đa giác GeoJSON hình quạt
 *        từ tọa độ trạm, azimuth_deg, beamwidth_deg và bán kính 500 m.
 */
router.get('/sectors', spatialController.getSectorsGeoJSON);
router.get('/sectors-geojson', spatialController.getSectorsGeoJSON);

/**
 * ------------------------------------------------------------------------------
 * 6. TUYẾN ĐƯỜNG (TÍNH NĂNG #1): CẢNH BÁO HIỆU ỨNG DOMINO LAN TRUYỀN NGHẼN SÓNG
 * ------------------------------------------------------------------------------
 * Endpoints:
 * - GET /api/spatial/domino
 * - GET /api/spatial/domino-flow
 * Tham số query (tùy chọn): ?province=CTO&radius=3000&max_angle_diff=65&cell_name=...&min_impact=0
 * Mô tả: Dùng PostGIS ST_DWithin + ST_Azimuth tìm các trạm/Cell hàng xóm có hướng quạt đối diện
 *        quanh các Cell đang CONGESTION hoặc A1_rule_vh để tính impact_score (0..1),
 *        predicted_load_delta_pct và GeoJSON LineString nguồn -> đích (có fallback 33 Cell).
 */
router.get('/domino', spatialController.getDominoFlow);
router.get('/domino-flow', spatialController.getDominoFlow);

/**
 * ------------------------------------------------------------------------------
 * 7. TUYẾN ĐƯỜNG (TÍNH NĂNG #9): PHƯƠNG ÁN SAN TẢI SON BEFORE VS AFTER
 * ------------------------------------------------------------------------------
 * Endpoints:
 * - GET /api/spatial/son-plan/:cellName
 * - GET /api/spatial/son-rebalance/:cellName
 * Tham số query (tùy chọn): ?radius=3000&max_load=50&limit=10
 * Mô tả: Dùng PostGIS ST_DWithin tìm hàng xóm rảnh tải (< 50%, trong 3000 m),
 *        gọi AI Service POST /predict/son-rebalance (có fallback Node.js) trả về
 *        chỉ số Before vs After, thông số vô tuyến và tọa độ positions nguồn -> đích.
 */
router.get('/son-plan/:cellName', spatialController.getSonPlan);
router.get('/son-rebalance/:cellName', spatialController.getSonPlan);

module.exports = router;
