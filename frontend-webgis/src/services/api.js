// ==============================================================================
// TẦNG DỊCH VỤ API KHÔNG GIAN, GOM CỤM VNPT NET, THỐNG KÊ & DỰ BÁO AI (AXIOS)
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Ngọc Lân (Full-stack API Không gian - PostGIS)
// Phục vụ kết nối dữ liệu cho:
// - Võ Ngọc Quý (MapContainer.jsx, HeatmapLayer.jsx)
// - Minh Trường (Sidebar.jsx, UI Dashboard)
// ==============================================================================

import axios from 'axios';

// Cấu hình Base URL kết nối tới Backend Express (mặc định Port 5000)
// Hỗ trợ biến môi trường Vite (VITE_API_BASE_URL / VITE_API_URL)
const API_BASE_URL =
    (typeof import.meta !== 'undefined' &&
        import.meta.env &&
        (import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL)) ||
    'http://localhost:5000/api';

// Trọng số cường độ nhiệt (intensity) tương ứng với dải màu rủi ro (Xanh - Vàng - Đỏ)
export const RISK_INTENSITY_MAP = {
    LOW: 0.3,    // Mức an toàn (Xanh)
    MEDIUM: 0.6, // Mức cảnh báo (Vàng)
    HIGH: 1.0    // Nguy cơ suy giảm cao (Đỏ)
};

// Bảng mã màu chuẩn NOC đồng bộ với HeatmapLayer.jsx và Sidebar.jsx
export const RISK_COLOR_MAP = {
    LOW: '#22c55e',
    MEDIUM: '#eab308',
    HIGH: '#ef4444'
};

// Bảng nhãn tiếng Việt chuẩn cho mức độ rủi ro
export const RISK_LABEL_VN_MAP = {
    LOW: 'An toàn',
    MEDIUM: 'Cảnh báo',
    HIGH: 'Nguy cơ cao'
};

// Định nghĩa metadata cho 2 nhóm lỗi Tầng 1 (A1) theo quy chuẩn Excel VNPT NET
export const VNPT_A1_GROUPS = {
    A1_rule_vh: {
        code: 'A1_rule_vh',
        label_vn: 'Nhóm Vận hành',
        severity: 'Cell_Critical',
        color: '#ef4444',
        description: 'Suy giảm CSSR, tỷ lệ rớt dịch vụ Service Drop cao hoặc lưu lượng Traffic sụt giảm'
    },
    A1_rule_kt: {
        code: 'A1_rule_kt',
        label_vn: 'Nhóm Kỹ thuật',
        severity: 'Cell_Critical',
        color: '#f97316',
        description: 'Lưu lượng Traffic tăng đột biến hoặc suy giảm thông lượng tải xuống User DL Throughput'
    },
    NORMAL: {
        code: 'NORMAL',
        label_vn: 'Bình thường',
        severity: 'Normal',
        color: '#22c55e',
        description: 'Cell vận hành ổn định trong ngưỡng KPI quy chuẩn VNPT NET'
    }
};

// Từ điển giải thích 7 cờ nguyên nhân gốc Tầng 2 (A4) theo tài liệu KPI Ericsson VNPT NET
export const VNPT_A4_DICTIONARY = {
    A4_rrcincrease: 'Chỉ số báo hiệu RRC tăng bất thường (8 giờ liên tục 6h-22h); lưu lượng tăng làm giảm CSSR',
    A4_rrcfailure: 'Báo hiệu RRC không thành công chiếm tỷ lệ lớn (Top 10% theo tỉnh 6 giờ liên tục) làm giảm CSSR',
    A4_s1signallingfailure: 'Báo hiệu S1 không thành công chiếm tỷ lệ lớn (Top 10% theo tỉnh 6 giờ liên tục) làm giảm CSSR',
    A4_erabfailure: 'Thiết lập E-RAB không thành công chiếm tỷ lệ lớn (Top 10% theo tỉnh 6 giờ liên tục) làm giảm CSSR',
    A4_hoprepfailure: 'Handover Preparation fail cao (Top 10% theo tỉnh 6 giờ liên tục) -> Cảnh báo Cell lân cận có vấn đề',
    A4_hoexefailure: 'Handover Execution fail cao (Top 10% theo tỉnh 6 giờ liên tục) -> Cảnh báo Cell lân cận có vấn đề',
    A4_erabrelabnormal: 'Rớt E-RAB bất thường cao (Top 10% theo tỉnh 6 giờ liên tục) làm tăng tỷ lệ service_drop_all'
};

// Khởi tạo Axios Instance dùng chung cho toàn bộ Frontend WebGIS
const apiClient = axios.create({
    baseURL: API_BASE_URL,
    timeout: 20000,
    headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
    }
});

// Interceptor xử lý phản hồi và ghi nhận lỗi tập trung
apiClient.interceptors.response.use(
    (response) => response,
    (error) => {
        const message =
            error.response?.data?.message ||
            error.message ||
            'Không thể kết nối tới máy chủ Backend API';
        console.error('[WebGIS API Error]:', message);
        return Promise.reject(error);
    }
);

/**
 * Hàm chuẩn hóa bộ tham số lọc (Query Params) trước khi gửi lên Backend:
 * - Cho phép truyền trực tiếp chuỗi mức rủi ro (VD: 'HIGH', 'ALL') hoặc object { risk_level, area, province, province_code, a1_rule_group, ... }
 * - Tự động loại bỏ các giá trị rỗng hoặc 'ALL' để URL truy vấn gọn sạch.
 */
export const normalizeFilterParams = (params = {}) => {
    if (typeof params === 'string') {
        const trimmed = params.trim().toUpperCase();
        return trimmed && trimmed !== 'ALL' ? { risk_level: trimmed } : {};
    }

    if (!params || typeof params !== 'object') {
        return {};
    }

    const cleaned = {};
    Object.entries(params).forEach(([key, value]) => {
        if (value === undefined || value === null) return;
        const strVal = String(value).trim();
        if (strVal === '') return;

        // Bỏ qua giá trị mặc định 'ALL' trên các trường lọc phân loại
        if (
            [
                'risk_level',
                'risk',
                'province',
                'province_code',
                'area',
                'region',
                'district',
                'a1_rule_group',
                'group',
                'a4_flag',
                'coverage_issue',
                'tier'
            ].includes(key) &&
            strVal.toUpperCase() === 'ALL'
        ) {
            return;
        }

        cleaned[key] = typeof value === 'boolean' ? value : strVal;
    });

    return cleaned;
};

/**
 * ------------------------------------------------------------------------------
 * 1. FETCH & LỌC DỮ LIỆU KHÔNG GIAN TRẠM PHÁT SÓNG ĐỊNH DẠNG CHUẨN GEOJSON
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/stations-geojson
 * @param {Object|string} params - Bộ lọc: { risk_level, area, province, search, is_anomaly, bbox } hoặc chuỗi 'HIGH'/'MEDIUM'/'LOW'/'ALL'
 * @returns {Promise<Object>} Đối tượng chuẩn GeoJSON FeatureCollection
 *          ({ type: 'FeatureCollection', features: [...] }) dùng trực tiếp cho <GeoJSON />
 */
export const getStationsGeoJSON = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/stations-geojson', { params: queryParams });
    return response.data?.data || response.data;
};

// Alias hỗ trợ linh hoạt tên hàm khi import bên phía component bản đồ của Quý & Trường
export const fetchStationsGeoJSON = getStationsGeoJSON;

/**
 * Lấy dữ liệu GeoJSON kèm đầy đủ thông tin thống kê (summary) và bộ lọc đang áp dụng (filters)
 * @param {Object|string} params - Bộ lọc: { risk_level, area, province, search, is_anomaly, bbox }
 */
export const getStationsGeoJSONWithMeta = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/stations-geojson', { params: queryParams });
    return response.data;
};

/**
 * Hàm lọc chuyên biệt dữ liệu không gian GeoJSON theo mức độ rủi ro và khu vực
 * @param {string} riskLevel - 'ALL' | 'HIGH' | 'MEDIUM' | 'LOW'
 * @param {string} area - Tên khu vực / quận / tỉnh thành (VD: 'Binh Thanh', 'Thu Duc', 'ALL')
 * @param {string} search - Từ khóa tìm kiếm mã trạm hoặc tên trạm
 */
export const getFilteredStationsGeoJSON = async (riskLevel = 'ALL', area = 'ALL', search = '') => {
    return getStationsGeoJSON({
        risk_level: riskLevel,
        area,
        search
    });
};

/**
 * ------------------------------------------------------------------------------
 * 2. CHUYỂN ĐỔI GEOJSON SANG MẢNG TỌA ĐỘ LỚP NHIỆT (HEATMAP LAYER)
 * ------------------------------------------------------------------------------
 * Lưu ý quan trọng trong WebGIS:
 * - Chuẩn PostGIS GeoJSON lưu tọa độ theo thứ tự: [longitude, latitude] ([kinh độ, vĩ độ]).
 * - Thư viện Leaflet / HeatmapLayer yêu cầu thứ tự: [latitude, longitude, intensity].
 * Hàm này tự động đảo trục tọa độ chuẩn xác để truyền cho HeatmapLayer.jsx.
 *
 * @param {Object} geojsonData - Dữ liệu GeoJSON FeatureCollection
 * @returns {Array<[number, number, number]>} Mảng tọa độ [[lat, lng, intensity], ...]
 */
export const extractHeatmapCoordinates = (geojsonData) => {
    if (!geojsonData || !Array.isArray(geojsonData.features)) {
        return [];
    }

    return geojsonData.features
        .map((feature) => {
            const coords = feature?.geometry?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) {
                return null;
            }
            const [lng, lat] = coords;
            const riskLevel = String(feature?.properties?.risk_level || 'LOW').toUpperCase();
            const intensity = RISK_INTENSITY_MAP[riskLevel] ?? RISK_INTENSITY_MAP.LOW;
            return [lat, lng, intensity];
        })
        .filter(Boolean);
};

/**
 * ------------------------------------------------------------------------------
 * 3. TRÍCH XUẤT DANH SÁCH TỌA ĐỘ MARKER, VÙNG NHIỆT & THUỘC TÍNH KPI TRẠM CHO LEAFLET
 * ------------------------------------------------------------------------------
 * Chuẩn hóa từng Feature thành đối tượng trạm có sẵn:
 * - `position: [lat, lng]` (dùng cho cả <Marker /> trong MapContainer.jsx và <Circle /> trong HeatmapLayer.jsx)
 * - `name`, `risk`, `score`, `color` (tương thích 100% với cấu trúc vùng rủi ro trong HeatmapLayer.jsx của Quý)
 * - Đầy đủ 4 chỉ số KPI (`latency_ms`, `packet_loss_rate`, `jitter_ms`, `throughput_mbps`) cho Popup và Sidebar.jsx
 *
 * @param {Object} geojsonData - Dữ liệu GeoJSON FeatureCollection
 * @returns {Array<Object>} Danh sách trạm kèm tọa độ [lat, lng] và thông số KPI
 */
export const extractStationCoordinates = (geojsonData) => {
    if (!geojsonData || !Array.isArray(geojsonData.features)) {
        return [];
    }

    return geojsonData.features
        .map((feature) => {
            const coords = feature?.geometry?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) {
                return null;
            }
            const [lng, lat] = coords;
            const props = feature.properties || {};
            const riskKey = String(props.risk_level || 'LOW').toUpperCase();
            const defaultScore = riskKey === 'HIGH' ? 85 : riskKey === 'MEDIUM' ? 55 : 20;

            return {
                ...props,
                id: feature.id ?? props.id,
                name: props.station_name || props.cell_name || props.name || props.station_code,
                risk: riskKey,
                risk_level: riskKey,
                risk_label_vn: props.risk_label_vn || RISK_LABEL_VN_MAP[riskKey] || riskKey,
                color: props.risk_color || RISK_COLOR_MAP[riskKey] || RISK_COLOR_MAP.LOW,
                risk_color: props.risk_color || RISK_COLOR_MAP[riskKey] || RISK_COLOR_MAP.LOW,
                score: props.risk_score ?? defaultScore,
                risk_score: props.risk_score ?? defaultScore,
                intensity: RISK_INTENSITY_MAP[riskKey] ?? RISK_INTENSITY_MAP.LOW,
                latitude: lat,
                longitude: lng,
                position: [lat, lng]
            };
        })
        .filter(Boolean);
};

/**
 * ------------------------------------------------------------------------------
 * 4. LẤY TRỰC TIẾP DỮ LIỆU TỔNG HỢP KHÔNG GIAN CHO BẢN ĐỒ SỐ (ALL-IN-ONE)
 * ------------------------------------------------------------------------------
 */
export const getSpatialMapData = async (params = {}) => {
    const responseData = await getStationsGeoJSONWithMeta(params);
    const geojson = responseData?.data || responseData;
    return {
        geojson,
        stations: extractStationCoordinates(geojson),
        heatmapPoints: extractHeatmapCoordinates(geojson),
        summary: responseData?.summary || null,
        filters: responseData?.filters || null
    };
};

/**
 * ------------------------------------------------------------------------------
 * 5. API GOM CỤM KHU VỰC SUY GIẢM CHẤT LƯỢNG MẠNG VNPT NET (POSTGIS CLUSTERING)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/clusters-geojson
 * Sử dụng PostGIS (ST_ClusterDBSCAN & ST_DWithin) gom cụm các Cell 4G LTE suy giảm
 * nằm gần nhau theo tọa độ và trả về GeoJSON Khu vực suy giảm kèm danh sách Cell lỗi bên trong.
 *
 * @param {Object} params - Tham số lọc & gom cụm:
 *   { radius: 3000, min_cells: 1, province_code: 'CTO'|'BTE'|'AGG', a1_rule_group: 'A1_rule_vh'|'A1_rule_kt', a4_flag: '...' }
 * @returns {Promise<Object>} GeoJSON FeatureCollection của các cụm khu vực suy giảm
 */
export const getDegradedClustersGeoJSON = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/clusters-geojson', { params: queryParams });
    return response.data?.data || response.data;
};

export const getVnptClustersGeoJSON = getDegradedClustersGeoJSON;
export const fetchDegradedClustersGeoJSON = getDegradedClustersGeoJSON;
export const fetchVnptClusters = getDegradedClustersGeoJSON;

/**
 * Lấy GeoJSON cụm khu vực suy giảm kèm đầy đủ metadata thống kê (summary, clustering_params, filters)
 * @param {Object} params - Tham số lọc & gom cụm
 */
export const getDegradedClustersWithMeta = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/clusters-geojson', { params: queryParams });
    return response.data;
};

/**
 * Chuyển đổi GeoJSON Cụm Khu vực suy giảm thành danh sách vùng cảnh báo chuẩn Leaflet
 * phục vụ trực tiếp cho MapContainer.jsx và HeatmapLayer.jsx của Võ Ngọc Quý:
 * - Mỗi cụm có `position: [centerLat, centerLng]`, `radius_meters`, `color`, `score`, `avg_kpi`, `a4_root_causes`
 * - Và mảng `cells` (danh sách các Cell lỗi bên trong cụm kèm `position: [lat, lng]` riêng của từng Cell)
 *
 * @param {Object} clusterGeoJSON - GeoJSON FeatureCollection từ API /spatial/clusters-geojson
 * @returns {Array<Object>} Danh sách các Khu vực suy giảm chất lượng mạng
 */
export const extractClusterZonesForMap = (clusterGeoJSON) => {
    if (!clusterGeoJSON || !Array.isArray(clusterGeoJSON.features)) {
        return [];
    }

    return clusterGeoJSON.features
        .map((feature) => {
            const coords = feature?.geometry?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) {
                return null;
            }
            const [centerLng, centerLat] = coords;
            const props = feature.properties || {};
            const riskKey = String(props.risk_level || 'HIGH').toUpperCase();
            const innerCells = Array.isArray(props.cells)
                ? props.cells.map((cell) => ({
                      ...cell,
                      position: [Number(cell.latitude), Number(cell.longitude)]
                  }))
                : [];

            const resolvedCenterLat = Number(props.center_lat ?? props.center_latitude ?? centerLat);
            const resolvedCenterLng = Number(props.center_lng ?? props.center_longitude ?? centerLng);
            const degradedCount = Number(
                props.degraded_cell_count ?? props.error_cell_count ?? props.cell_count ?? innerCells.length
            );

            return {
                ...props,
                id: feature.id ?? props.cluster_id,
                name: props.cluster_name || props.name || props.cluster_code,
                risk: riskKey,
                risk_level: riskKey,
                color: props.risk_color || RISK_COLOR_MAP[riskKey] || '#ef4444',
                score: props.risk_score ?? 85,
                center_lat: resolvedCenterLat,
                center_lng: resolvedCenterLng,
                latitude: resolvedCenterLat,
                longitude: resolvedCenterLng,
                position: [resolvedCenterLat, resolvedCenterLng],
                radius_meters: Number(props.radius_meters) || 1500,
                cell_count: degradedCount,
                degraded_cell_count: degradedCount,
                error_cell_count: degradedCount,
                cells: innerCells
            };
        })
        .filter(Boolean);
};

/**
 * Lấy trọn bộ dữ liệu Cụm Khu vực suy giảm VNPT NET cho Bản đồ WebGIS & Sidebar chỉ với 1 lần gọi:
 * - geojson: FeatureCollection gốc của các khu vực suy giảm
 * - clusters: Danh sách vùng cụm đã chuẩn hóa [lat, lng] cho <Circle /> của HeatmapLayer.jsx
 * - degradedCells: Danh sách phẳng (flat list) toàn bộ các Cell lỗi bên trong các cụm cho <Marker /> & Sidebar
 * - heatmapPoints: Mảng [[lat, lng, intensity], ...] của toàn bộ Cell lỗi
 * - summary: Thống kê tổng số cụm, số Cell lỗi Vận hành (A1_rule_vh) & Kỹ thuật (A1_rule_kt)
 *
 * @param {Object} params - { radius, min_cells, province_code, a1_rule_group, a4_flag }
 */
export const getVnptClusterMapData = async (params = {}) => {
    const responseData = await getDegradedClustersWithMeta(params);
    const geojson = responseData?.data || responseData;
    const clusters = extractClusterZonesForMap(geojson);
    const degradedCells = clusters.flatMap((cluster) =>
        (cluster.cells || []).map((cell) => ({
            ...cell,
            cluster_id: cluster.cluster_id,
            cluster_code: cluster.cluster_code,
            cluster_name: cluster.cluster_name
        }))
    );
    const heatmapPoints = degradedCells.map((cell) => [
        cell.latitude,
        cell.longitude,
        RISK_INTENSITY_MAP[cell.risk_level] ?? 1.0
    ]);

    return {
        geojson,
        clusters,
        degradedCells,
        heatmapPoints,
        summary: responseData?.summary || null,
        filters: responseData?.filters || null,
        clusteringParams: responseData?.clustering_params || null
    };
};

/**
 * ------------------------------------------------------------------------------
 * 6. API GEOJSON CHI TIẾT TỪNG CELL 4G LTE VNPT NET (MÔ HÌNH 1 TRẠM - 3 CELL)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/cells-geojson
 * @param {Object} params - { province_code: 'CTO'|'BTE'|'AGG', a1_rule_group: 'A1_rule_vh'|'A1_rule_kt', is_anomaly, node_name, search }
 */
export const getVnptCellsGeoJSON = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/cells-geojson', { params: queryParams });
    return response.data?.data || response.data;
};

export const fetchVnptCellsGeoJSON = getVnptCellsGeoJSON;
export const getNetworkCellsGeoJSON = getVnptCellsGeoJSON;

/**
 * Lấy dữ liệu GeoJSON của các Cell 4G LTE kèm thống kê summary & filters
 */
export const getVnptCellsWithMeta = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/spatial/cells-geojson', { params: queryParams });
    return response.data;
};

/**
 * ------------------------------------------------------------------------------
 * 7. API THỐNG KÊ SỨC KHỎE CELL & ĐÁNH GIÁ QUY CHUẨN KPI VNPT NET (3 TẦNG)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/analytics/vnpt-cell-health
 * Thống kê tổng số Cell, số eNodeB, số Cell lỗi Nhóm Vận hành (A1_rule_vh),
 * Nhóm Kỹ thuật (A1_rule_kt), trung bình 4 chỉ số (CSSR, Service Drop, Traffic GB, Throughput)
 * và phân bố theo từng tỉnh (CTO, BTE, AGG).
 */
export const getVnptCellHealth = async () => {
    const response = await apiClient.get('/analytics/vnpt-cell-health');
    return response.data;
};

export const fetchVnptCellHealth = getVnptCellHealth;

/**
 * Đánh giá Rule-base Tầng 1 (5 Anomaly quy chuẩn VNPT NET) cho 1 Cell 4G LTE
 * Gọi API: POST /api/analytics/evaluate-vnpt-cell
 * @param {Object} cellOrKpi - { traffic_gb, cssr, service_drop_all, traffic_percent_hour, user_dl_avg_thput_percent_hour }
 */
export const evaluateVnptCell = async (cellOrKpi = {}) => {
    const source = cellOrKpi?.properties || cellOrKpi;
    const payload = {
        traffic_gb: Number(source.traffic_gb),
        cssr: Number(source.cssr),
        service_drop_all: Number(source.service_drop_all),
        traffic_percent_hour:
            source.traffic_percent_hour !== undefined ? Number(source.traffic_percent_hour) : 100,
        user_dl_avg_thput_percent_hour:
            source.user_dl_avg_thput_percent_hour !== undefined
                ? Number(source.user_dl_avg_thput_percent_hour)
                : 100
    };

    const response = await apiClient.post('/analytics/evaluate-vnpt-cell', payload);
    return response.data;
};

export const evaluateVnptCellRule = evaluateVnptCell;

/**
 * Dự báo nguy cơ suy giảm chất lượng Cell 4G LTE qua AI Gateway VNPT NET
 * Gọi API: POST /api/analytics/predict-cell (chuyển tiếp AI Service /predict/vnpt-cell kèm Fallback)
 * @param {Object} cellOrKpi - Đối tượng Cell (hoặc Feature.properties) chứa thông số KPI Tầng 1
 * @param {Array<Object>} history12h - Chuỗi lịch sử KPI 12 giờ gần nhất (tùy chọn cho mô hình LSTM)
 * @returns {Promise<Object>} { status, data_source, cell_name, input_kpi, prediction, evaluated_at }
 */
export const predictVnptCellRisk = async (cellOrKpi = {}, history12h = []) => {
    const source = cellOrKpi?.properties || cellOrKpi || {};
    const resolvedHistory =
        Array.isArray(history12h) && history12h.length > 0
            ? history12h
            : Array.isArray(source.history_12h)
            ? source.history_12h
            : [];

    const payload = {
        cell_name: String(source.cell_name || source.station_code || 'UNKNOWN_CELL').trim(),
        traffic_gb: Number(source.traffic_gb),
        cssr: Number(source.cssr),
        service_drop_all: Number(source.service_drop_all),
        traffic_percent_hour:
            source.traffic_percent_hour !== undefined ? Number(source.traffic_percent_hour) : 100,
        user_dl_avg_thput:
            source.user_dl_avg_thput !== undefined ? Number(source.user_dl_avg_thput) : 40,
        user_dl_avg_thput_percent_hour:
            source.user_dl_avg_thput_percent_hour !== undefined
                ? Number(source.user_dl_avg_thput_percent_hour)
                : 100,
        history_12h: resolvedHistory
    };

    const response = await apiClient.post('/analytics/predict-cell', payload);
    return response.data;
};

/**
 * Truy xuất chuỗi lịch sử KPI theo giờ của 1 Cell 4G LTE (mặc định 12 giờ gần nhất)
 * Gọi API: GET /api/analytics/cell-history/:cellName?hours=12
 * @param {string|Object} cellNameOrObj - Mã Cell (VD: 'SIM-01-11-SMA') hoặc object Cell
 * @param {number} hours - Số giờ lịch sử cần lấy (1 đến 72, mặc định 12)
 * @returns {Promise<Object>} { status, cell_name, hours_requested, total_records, data: [...] }
 */
export const getCellKpiHistory = async (cellNameOrObj, hours = 12) => {
    const rawName =
        typeof cellNameOrObj === 'string'
            ? cellNameOrObj
            : cellNameOrObj?.cell_name || cellNameOrObj?.properties?.cell_name || '';
    const trimmedCellName = String(rawName).trim();

    if (!trimmedCellName) {
        throw new Error('Vui lòng truyền mã Cell (cellName) hợp lệ để lấy lịch sử KPI');
    }

    const response = await apiClient.get(
        `/analytics/cell-history/${encodeURIComponent(trimmedCellName)}`,
        {
            params: { hours }
        }
    );
    return response.data;
};

export const fetchCellKpiHistory = getCellKpiHistory;

/**
 * Thống kê phân rã 7 cờ nguyên nhân gốc Tầng 2 (A4 Breakdown) theo quy chuẩn VNPT NET
 * Gọi API: GET /api/stats/a4-breakdown
 * @param {Object} params - Bộ lọc tùy chọn: { province_code, node_name, a1_rule_group }
 * @returns {Promise<Object>} Kết quả phân rã tần suất 7 cờ A4 (RRC, S1, E-RAB, Handover)
 */
export const getA4BreakdownStats = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/stats/a4-breakdown', { params: queryParams });
    return response.data;
};

export const fetchA4BreakdownStats = getA4BreakdownStats;

/**
 * Thống kê số lượng Cell lỗi theo 2 nhóm Tầng 1 (A1_rule_vh / A1_rule_kt)
 * Gọi API: GET /api/stats/cell-errors
 * @param {Object} params - Bộ lọc tùy chọn: { province_code, node_name }
 */
export const getCellErrorStats = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/stats/cell-errors', { params: queryParams });
    return response.data;
};

/**
 * Quét danh sách các Cell 4G LTE lân cận quanh tâm sự cố bằng PostGIS ST_DWithin
 * Gọi API: GET /api/spatial/nearby-cells?lat=...&lng=...&radius=3000
 * Phục vụ kiểm tra lỗi chuyển vùng Handover sang Cell lân cận và điều phối kỹ sư gần nhất.
 *
 * Hỗ trợ 2 cách gọi linh hoạt:
 * - getNearbyVnptCells(10.045, 105.746, 3000, { exclude_cell: 'SIM-01-11-SMA', only_anomaly: false })
 * - getNearbyVnptCells({ lat: 10.045, lng: 105.746, radius: 3000, exclude_cell: 'SIM-01-11-SMA' })
 */
export const getNearbyVnptCells = async (latOrOptions, lng, radius = 3000, options = {}) => {
    let queryParams;

    if (latOrOptions && typeof latOrOptions === 'object') {
        const {
            lat,
            lng: objLng,
            latitude,
            longitude,
            radius: objRadius = 3000,
            ...restOptions
        } = latOrOptions;

        queryParams = {
            lat: lat ?? latitude,
            lng: objLng ?? longitude,
            radius: objRadius,
            ...normalizeFilterParams(restOptions)
        };
    } else {
        queryParams = {
            lat: latOrOptions,
            lng,
            radius,
            ...normalizeFilterParams(options)
        };
    }

    const response = await apiClient.get('/spatial/nearby-cells', { params: queryParams });
    return response.data;
};

export const fetchNearbyVnptCells = getNearbyVnptCells;

/**
 * Hàm tiện ích tính toán trực tiếp các chỉ số KPI & Trọng số lỗi (Weight) từ bản ghi
 * Raw Counter Ericsson (62 cột từ file PMS_4G_MN_Raw_Counter_ERICSSON)
 */
export const calculateEricssonCounterMetrics = (rawRow = {}) => {
    const num = (val) => Number(val) || 0;
    const cellName = String(rawRow.CELL_NAME || rawRow.cell_name || '');
    const provinceCode = cellName.slice(-3).toUpperCase();

    const rrcAtt = num(rawRow.pmRrcConnEstabAtt);
    const rrcReatt = num(rawRow.pmRrcConnEstabAttReatt);
    const rrcSucc = num(rawRow.pmRrcConnEstabSucc);
    const rrcDenom = rrcAtt - rrcReatt;
    const rrcFailure = Math.max(0, rrcDenom - rrcSucc);
    const rrcFailureRate = rrcDenom > 0 ? (100 * rrcFailure) / rrcDenom : 0;
    const rrcFailureWeight = rrcFailure * rrcFailureRate;

    const s1Att = num(rawRow.pmS1SigConnEstabAtt);
    const s1Succ = num(rawRow.pmS1SigConnEstabSucc);
    const s1Failure = Math.max(0, s1Att - s1Succ);
    const s1FailureRate = s1Att > 0 ? (100 * s1Failure) / s1Att : 0;
    const s1FailureWeight = s1Failure * s1FailureRate;

    const erabAtt = num(rawRow.pmErabEstabAttInit);
    const erabSucc = num(rawRow.pmErabEstabSuccInit);
    const erabFailure = Math.max(0, erabAtt - erabSucc);
    const erabFailureRate = erabAtt > 0 ? (100 * erabFailure) / erabAtt : 0;
    const erabFailureWeight = erabFailure * erabFailureRate;

    const hoPrepAtt = num(rawRow.pmHoPrepAttLteIntraF);
    const hoPrepSucc = num(rawRow.pmHoPrepSuccLteIntraF);
    const hoPrepFailure = Math.max(0, hoPrepAtt - hoPrepSucc);
    const hoPrepFailureRate = hoPrepAtt > 0 ? (100 * hoPrepFailure) / hoPrepAtt : 0;
    const hoPrepFailureWeight = hoPrepFailure * hoPrepFailureRate;

    const hoExeAtt = num(rawRow.pmHoExeAttLteIntraF);
    const hoExeSucc = num(rawRow.pmHoExeSuccLteIntraF);
    const hoExeFailure = Math.max(0, hoExeAtt - hoExeSucc);
    const hoExeFailureRate = hoExeAtt > 0 ? (100 * hoExeFailure) / hoExeAtt : 0;
    const hoExeFailureWeight = hoExeFailure * hoExeFailureRate;

    const erabAbnEnbAct = num(rawRow.pmErabRelAbnormalEnbAct);
    const erabAbnMmeAct = num(rawRow.pmErabRelAbnormalMmeAct);
    const erabNormalRel = num(rawRow.pmErabRelNormalEnb) + num(rawRow.pmErabRelMme);
    const erabRelAbnormalRate = erabNormalRel > 0 ? (100 * erabAbnEnbAct) / erabNormalRel : 0;
    const erabRelAbnormalWeight = erabAbnEnbAct * erabRelAbnormalRate;

    const cssr =
        rrcDenom > 0 && s1Att > 0 && erabAtt > 0
            ? 100 * (rrcSucc / rrcDenom) * (s1Succ / s1Att) * (erabSucc / erabAtt)
            : 0;
    const serviceDropAll =
        erabNormalRel > 0 ? (100 * (erabAbnEnbAct + erabAbnMmeAct)) / erabNormalRel : 0;

    const pdcpDl = num(rawRow.pmPdcpVolDlDrb);
    const pdcpUl = num(rawRow.pmPdcpVolUlDrb);
    const pdcpDlLastTti = num(rawRow.pmPdcpVolDlDrbLastTTI);
    const thpTimeDl = num(rawRow.pmUeThpTimeDl);

    const trafficGb = (pdcpDl + pdcpUl) / 8_000_000;
    const userDlAvgThput = thpTimeDl > 0 ? (pdcpDl - pdcpDlLastTti) / thpTimeDl : 0;

    return {
        cell_name: cellName,
        node_name: rawRow.NODE_NAME || rawRow.node_name || '',
        province: rawRow.PROVINCE || rawRow.province || '',
        province_code: provinceCode,
        cssr: Number(cssr.toFixed(2)),
        service_drop_all: Number(serviceDropAll.toFixed(2)),
        traffic_gb: Number(trafficGb.toFixed(4)),
        user_dl_avg_thput: Number(userDlAvgThput.toFixed(2)),
        rrcfailure: rrcFailure,
        rrcfailurerate: Number(rrcFailureRate.toFixed(4)),
        rrcfailureweight: Number(rrcFailureWeight.toFixed(4)),
        s1signallingfailure: s1Failure,
        s1signallingfailurerate: Number(s1FailureRate.toFixed(4)),
        s1signallingfailureweight: Number(s1FailureWeight.toFixed(4)),
        erabfailure: erabFailure,
        erabfailurerate: Number(erabFailureRate.toFixed(4)),
        erabfailureweight: Number(erabFailureWeight.toFixed(4)),
        hoprepfailure: hoPrepFailure,
        hoprepfailurerate: Number(hoPrepFailureRate.toFixed(4)),
        hoprepfailureweight: Number(hoPrepFailureWeight.toFixed(4)),
        hoexefailure: hoExeFailure,
        hoexefailurerate: Number(hoExeFailureRate.toFixed(4)),
        hoexefailureweight: Number(hoExeFailureWeight.toFixed(4)),
        erabrelabnormalrate: Number(erabRelAbnormalRate.toFixed(4)),
        erabrelabnormalweight: Number(erabRelAbnormalWeight.toFixed(4))
    };
};

/**
 * ------------------------------------------------------------------------------
 * 8. API DANH SÁCH & BỘ LỌC TRẠM PHÁT SÓNG CHO SIDEBAR (MINH TRƯỜNG)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/stations?risk_level=...&search=...
 */
export const getAllStations = async (params = {}) => {
    const queryParams = normalizeFilterParams(params);
    const response = await apiClient.get('/stations', { params: queryParams });
    return response.data;
};

export const getStations = getAllStations;
export const fetchStations = getAllStations;

/**
 * Trả về trực tiếp mảng danh sách trạm `data` từ API GET /api/stations
 */
export const getStationsList = async (params = {}) => {
    const result = await getAllStations(params);
    return Array.isArray(result?.data) ? result.data : [];
};

/**
 * ------------------------------------------------------------------------------
 * 9. API THỐNG KÊ TRẠM RỦI RO CAO, TỔNG QUAN MẠNG & TOP KHẨN CẤP (THẠO & DUY)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/stats/high-risk
 */
export const getHighRiskStats = async () => {
    const response = await apiClient.get('/stats/high-risk');
    return response.data;
};

export const getHighRiskStations = getHighRiskStats;
export const fetchHighRiskStats = getHighRiskStats;

/**
 * Lấy thống kê tổng quan toàn mạng theo 3 mức rủi ro (HIGH, MEDIUM, LOW) & trung bình KPI
 * Gọi API: GET /api/stats/summary
 */
export const getNetworkSummary = async () => {
    const response = await apiClient.get('/stats/summary');
    return response.data;
};

export const fetchNetworkSummary = getNetworkSummary;

/**
 * Lấy danh sách Top trạm có nguy cơ suy giảm cao nhất cần ưu tiên xử lý khẩn cấp
 * Gọi API: GET /api/analytics/top-risk?limit=...
 */
export const getTopRiskStations = async (limit = 5) => {
    const response = await apiClient.get('/analytics/top-risk', {
        params: { limit }
    });
    return response.data;
};

export const fetchTopRiskStations = getTopRiskStations;

/**
 * ------------------------------------------------------------------------------
 * 10. API TRUY VẤN BÁN KÍNH KHÔNG GIAN POSTGIS & SỨC KHỎE MẠNG (DUY)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/analytics/nearby?lat=...&lng=...&radius=...
 */
export const getStationsNearby = async (lat, lng, radius = 3000) => {
    const response = await apiClient.get('/analytics/nearby', {
        params: { lat, lng, radius }
    });
    return response.data;
};

export const fetchStationsNearby = getStationsNearby;

/**
 * Lấy chỉ số sức khỏe tổng thể toàn mạng viễn thông (Network Health Summary)
 * Gọi API: GET /api/analytics/network-health
 */
export const getNetworkHealth = async () => {
    const response = await apiClient.get('/analytics/network-health');
    return response.data;
};

export const fetchNetworkHealth = getNetworkHealth;

/**
 * ------------------------------------------------------------------------------
 * 11. API DỰ BÁO NGUY CƠ SUY GIẢM MẠNG QUA AI GATEWAY (XGBOOST / LSTM FASTAPI)
 * ------------------------------------------------------------------------------
 * Gọi API: POST /api/analytics/predict-risk
 */
export const predictStationRisk = async (kpiOrStation = {}) => {
    const source = kpiOrStation?.properties || kpiOrStation;
    const payload = {
        latency_ms: Number(source.latency_ms),
        packet_loss_rate: Number(source.packet_loss_rate),
        jitter_ms: Number(source.jitter_ms),
        throughput_mbps: Number(source.throughput_mbps)
    };

    const response = await apiClient.post('/analytics/predict-risk', payload);
    return response.data;
};

export const predictRisk = predictStationRisk;
export const predictNetworkRisk = predictStationRisk;

/**
 * ------------------------------------------------------------------------------
 * 12. TỔNG HỢP DỮ LIỆU TOÀN DIỆN CHO DASHBOARD WEBGIS & VNPT NET NOC
 * ------------------------------------------------------------------------------
 * Gọi song song các API Không gian GeoJSON, Sức khỏe mạng, Thống kê rủi ro cao
 * và Top trạm khẩn cấp để đồng bộ toàn bộ Dashboard chỉ trong 1 lần gọi.
 */
export const getDashboardOverview = async (filters = {}) => {
    const [spatialData, networkHealth, highRiskStats, topRiskStations] = await Promise.all([
        getSpatialMapData(filters),
        getNetworkHealth(),
        getHighRiskStats(),
        getTopRiskStations(5)
    ]);

    return {
        ...spatialData,
        networkHealth: networkHealth?.data || networkHealth,
        highRiskStats: highRiskStats?.data || [],
        highRiskCount: highRiskStats?.high_risk_count ?? 0,
        topRiskStations: topRiskStations?.data || []
    };
};

/**
 * Tổng hợp dữ liệu chuyên biệt theo mô hình VNPT NET 3 Tầng (Gom cụm Khu vực suy giảm +
 * Thống kê Sức khỏe Cell 4G LTE + Thống kê Tổng quan Mạng) cho Quý và Trường.
 */
export const getVnptDashboardOverview = async (params = {}) => {
    const [clusterMapData, cellHealthRes, networkSummaryRes] = await Promise.all([
        getVnptClusterMapData(params),
        getVnptCellHealth(),
        getNetworkSummary()
    ]);

    return {
        ...clusterMapData,
        cellHealth: cellHealthRes?.data || cellHealthRes,
        networkSummary: networkSummaryRes?.data || networkSummaryRes
    };
};

/**
 * ------------------------------------------------------------------------------
 * 13. DỮ LIỆU & HÀM DỰ PHÒNG OFFLINE V2 (33 CELL - TUẦN 6)
 * ------------------------------------------------------------------------------
 * Đồng bộ 100% với database/init.sql (v2) để 3 hàm getSectors(), getDiagnosis()
 * và getPriorityRanking() luôn trả kết quả chuẩn hợp đồng kể cả khi tắt Backend.
 */
export const COVERAGE_ISSUE_COLOR_MAP = {
    COVERAGE_HOLE: '#7c3aed',
    CONGESTION: '#f59e0b',
    NONE: '#22c55e'
};

export const COVERAGE_ISSUE_LABEL_VN_MAP = {
    COVERAGE_HOLE: 'Lõm sóng vật lý',
    CONGESTION: 'Nghẽn tải lưu lượng',
    NONE: 'Phủ sóng ổn định'
};

const OFFLINE_VNPT_CELLS_V2 = [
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

// Bảng kết quả chẩn đoán dự phòng tĩnh (khớp hợp đồng GET /api/diagnosis/:cellName khi Backend tắt)
const OFFLINE_DIAGNOSIS_PRESETS = {
    '4G-CRA032M11-CTO': {
        diagnosis: 'E-RAB',
        department: 'Phòng Vận hành',
        recommendation: 'Fix từ xa',
        reason: 'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, tài nguyên mạng và nhật ký kết nối từ xa trước.'
    },
    '4G-CPH070M11-AGG': {
        diagnosis: 'E-RAB',
        department: 'Phòng Vận hành',
        recommendation: 'Fix từ xa',
        reason: 'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, tài nguyên mạng và nhật ký kết nối từ xa trước.'
    },
    'SIM-01-11-SMA': {
        diagnosis: 'E-RAB',
        department: 'Phòng Vận hành',
        recommendation: 'Fix từ xa',
        reason: 'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, tài nguyên mạng và nhật ký kết nối từ xa trước.'
    },
    'SIM-03-11-SMB': {
        diagnosis: 'E-RAB',
        department: 'Phòng Vận hành',
        recommendation: 'Fix từ xa',
        reason: 'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, tài nguyên mạng và nhật ký kết nối từ xa trước.'
    },
    'SIM-05-11-AGG': {
        diagnosis: 'E-RAB',
        department: 'Phòng Vận hành',
        recommendation: 'Fix từ xa',
        reason: 'Cell có tỷ lệ rớt kết nối vượt 5% và xuất hiện cờ A4_erabrelabnormal. Đề xuất kiểm tra cấu hình, tài nguyên mạng và nhật ký kết nối từ xa trước.'
    }
};

const projectOfflinePoint = (latDeg, lngDeg, distanceMeters, azimuthDeg) => {
    const R = 6371008.8;
    const angularDist = distanceMeters / R;
    const bearing = ((((azimuthDeg % 360) + 360) % 360) * Math.PI) / 180;
    const lat1 = (latDeg * Math.PI) / 180;
    const lng1 = (lngDeg * Math.PI) / 180;
    const lat2 = Math.asin(
        Math.sin(lat1) * Math.cos(angularDist) +
            Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearing)
    );
    const lng2 =
        lng1 +
        Math.atan2(
            Math.sin(bearing) * Math.sin(angularDist) * Math.cos(lat1),
            Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2)
        );
    return [
        Number((lng2 * (180 / Math.PI)).toFixed(6)),
        Number((lat2 * (180 / Math.PI)).toFixed(6))
    ];
};

const buildOfflineSectorPolygon = (lat, lng, azimuthDeg, beamwidthDeg = 65, radiusMeters = 500, steps = 12) => {
    const center = [Number(Number(lng).toFixed(6)), Number(Number(lat).toFixed(6))];
    const startAngle = Number(azimuthDeg) - Number(beamwidthDeg) / 2;
    const stepAngle = Number(beamwidthDeg) / steps;
    const ring = [center];
    for (let i = 0; i <= steps; i += 1) {
        ring.push(projectOfflinePoint(Number(lat), Number(lng), Number(radiusMeters), startAngle + stepAngle * i));
    }
    ring.push(center);
    return {
        type: 'Polygon',
        coordinates: [ring]
    };
};

const buildOfflineSectorsResponse = (queryParams = {}) => {
    const radiusMeters = Number(queryParams.radius) > 0 ? Number(queryParams.radius) : 500;
    const provFilter = String(queryParams.province || queryParams.province_code || '').trim().toUpperCase();
    const groupFilter = String(queryParams.a1_rule_group || queryParams.group || '').trim().toUpperCase();
    const coverageFilter = String(queryParams.coverage_issue || '').trim().toUpperCase();
    const nodeFilter = String(queryParams.node_name || '').trim().toUpperCase();

    const scoped = OFFLINE_VNPT_CELLS_V2.filter((cell) => {
        if (provFilter && provFilter !== 'ALL') {
            const matchesProv =
                cell.province_code.toUpperCase() === provFilter ||
                cell.cell_name.slice(-3).toUpperCase() === provFilter ||
                cell.province.toUpperCase().includes(provFilter);
            if (!matchesProv) return false;
        }
        if (groupFilter && groupFilter !== 'ALL' && cell.a1_rule_group.toUpperCase() !== groupFilter) {
            return false;
        }
        if (coverageFilter && coverageFilter !== 'ALL' && cell.coverage_issue.toUpperCase() !== coverageFilter) {
            return false;
        }
        if (nodeFilter && cell.node_name.toUpperCase() !== nodeFilter) {
            return false;
        }
        return true;
    });

    const features = scoped.map((cell) => {
        const a1Meta = VNPT_A1_GROUPS[cell.a1_rule_group] || VNPT_A1_GROUPS.NORMAL;
        const coverageColor = COVERAGE_ISSUE_COLOR_MAP[cell.coverage_issue] || COVERAGE_ISSUE_COLOR_MAP.NONE;
        const sectorColor =
            cell.coverage_issue === 'COVERAGE_HOLE' || cell.coverage_issue === 'CONGESTION'
                ? coverageColor
                : a1Meta.color;

        return {
            type: 'Feature',
            id: cell.id,
            geometry: buildOfflineSectorPolygon(
                cell.latitude,
                cell.longitude,
                cell.azimuth_deg,
                cell.beamwidth_deg,
                radiusMeters,
                12
            ),
            properties: {
                ...cell,
                radius_meters: radiusMeters,
                a1_group_name_vn: a1Meta.label_vn,
                coverage_issue_vn: COVERAGE_ISSUE_LABEL_VN_MAP[cell.coverage_issue] || 'Phủ sóng ổn định',
                coverage_color: coverageColor,
                risk_level: cell.a1_rule_group === 'NORMAL' ? 'LOW' : 'HIGH',
                risk_color: a1Meta.color,
                sector_color: sectorColor
            }
        };
    });

    return {
        status: 'success',
        message: `Dữ liệu dự phòng cục bộ: Sinh đa giác quạt phủ sóng cho ${features.length} Cell 4G LTE`,
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        sector_params: {
            algorithm: 'Offline Spherical Projection Fallback',
            radius_meters: radiusMeters,
            default_beamwidth_deg: 65,
            arc_segments: 12
        },
        filters: {
            province: provFilter || 'ALL',
            a1_rule_group: groupFilter || 'ALL',
            coverage_issue: coverageFilter || 'ALL',
            node_name: nodeFilter || ''
        },
        summary: {
            total_sectors: features.length,
            coverage_hole_count: features.filter((f) => f.properties.coverage_issue === 'COVERAGE_HOLE').length,
            congestion_count: features.filter((f) => f.properties.coverage_issue === 'CONGESTION').length,
            normal_coverage_count: features.filter((f) => f.properties.coverage_issue === 'NONE').length,
            vh_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_vh').length,
            kt_alert_cells: features.filter((f) => f.properties.a1_rule_group === 'A1_rule_kt').length
        },
        total_features: features.length,
        data: {
            type: 'FeatureCollection',
            features
        }
    };
};

const buildOfflineDiagnosisResponse = (cellName) => {
    const normalized = String(cellName || '').trim();
    const target = OFFLINE_VNPT_CELLS_V2.find(
        (c) => c.cell_name.toUpperCase() === normalized.toUpperCase()
    );
    const nowIso = new Date().toISOString();

    if (!target) {
        return {
            status: 'success',
            message: 'Dữ liệu dự phòng cục bộ (Offline): Không có bản ghi chẩn đoán tĩnh cho Cell này',
            data_source: 'Fallback_Offline_Frontend',
            is_fallback: true,
            data: {
                cell_name: normalized,
                node_name: null,
                enodeb_id: null,
                province_code: normalized.slice(-3).toUpperCase() || null,
                sta_datetime: nowIso,
                diagnosis: 'NONE',
                is_anomaly: false,
                a1_rule_group: 'NORMAL',
                department: null,
                recommendation: null,
                reason: 'Chế độ dự phòng Offline: Không tìm thấy bản ghi chẩn đoán mẫu tương ứng; cần bật Backend (cổng 5000) để truy vấn dữ liệu trực tiếp.',
                total_cells: 0,
                comparable_cells: 0,
                affected_cells: 0,
                complete_station_data: false,
                kpi: { cssr: null, service_drop_all: null, traffic_gb: null },
                a4_flags: [],
                station_cells: []
            }
        };
    }

    const stationCells = OFFLINE_VNPT_CELLS_V2.filter((c) => c.node_name === target.node_name);
    const affectedCells = stationCells.filter((c) => c.is_anomaly);
    const preset = OFFLINE_DIAGNOSIS_PRESETS[target.cell_name];
    const defaultDepartment =
        target.a1_rule_group === 'A1_rule_vh'
            ? 'Phòng Vận hành'
            : target.a1_rule_group === 'A1_rule_kt'
            ? 'Phòng Kỹ thuật'
            : null;

    const diagnosis = preset ? preset.diagnosis : 'NONE';
    const department = preset ? preset.department : target.is_anomaly ? defaultDepartment : null;
    const recommendation = preset ? preset.recommendation : null;
    const reason = preset
        ? preset.reason
        : target.is_anomaly
        ? 'Cell đang suy giảm nhưng chưa đủ bằng chứng để xác định nguyên nhân RRC, S1 hoặc E-RAB. Cần kiểm tra bổ sung KPI và các cờ A4.'
        : 'Chưa phát hiện Cell có dấu hiệu suy giảm chất lượng mạng.';

    return {
        status: 'success',
        message: 'Chẩn đoán nguyên nhân lỗi Cell (dự phòng Offline khi tắt Backend)',
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        data: {
            cell_name: target.cell_name,
            node_name: target.node_name,
            enodeb_id: target.enodeb_id,
            province_code: target.province_code,
            sta_datetime: nowIso,
            diagnosis,
            is_anomaly: target.is_anomaly,
            a1_rule_group: target.a1_rule_group,
            department,
            recommendation,
            reason,
            total_cells: stationCells.length,
            comparable_cells: stationCells.length,
            affected_cells: affectedCells.length,
            complete_station_data: stationCells.length === 3,
            kpi: {
                cssr: target.cssr,
                service_drop_all: target.service_drop_all,
                traffic_gb: target.traffic_gb
            },
            a4_flags: target.a4_flags,
            station_cells: stationCells.map((cell) => ({
                cell_name: cell.cell_name,
                sta_datetime: nowIso,
                is_anomaly: cell.is_anomaly,
                a1_rule_group: cell.a1_rule_group,
                a4_flags: cell.a4_flags
            }))
        }
    };
};

const buildOfflinePriorityRankingResponse = (queryParams = {}) => {
    const provFilter = String(queryParams.province || '').trim().toUpperCase();
    const tierFilter = String(queryParams.tier || '').trim().toUpperCase();
    const includeNormal = String(queryParams.include_normal || 'false').toLowerCase() === 'true';
    const parsedLimit = parseInt(queryParams.limit || '33', 10);
    const limit = Number.isFinite(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100 ? parsedLimit : 33;

    const siteDegradedMap = new Map();
    OFFLINE_VNPT_CELLS_V2.forEach((cell) => {
        if (cell.is_anomaly || cell.a1_rule_group !== 'NORMAL') {
            siteDegradedMap.set(cell.node_name, (siteDegradedMap.get(cell.node_name) || 0) + 1);
        }
    });

    let ranked = OFFLINE_VNPT_CELLS_V2.map((cell) => {
        const isDegraded = Boolean(cell.is_anomaly) || cell.a1_rule_group !== 'NORMAL';
        const siteDegraded = siteDegradedMap.get(cell.node_name) || 0;
        const trafficNorm = Math.min(1, Math.max(0, cell.traffic_gb / 10.0));
        const cssrLoss = Math.min(1, Math.max(0, (99.5 - cell.cssr) / 12.0));
        const dropSeverity = Math.min(1, Math.max(0, cell.service_drop_all / 8.0));
        const thputLoss = Math.min(1, Math.max(0, (100.0 - cell.user_dl_avg_thput_percent_hour) / 80.0));
        const kpiNorm = Math.min(1, 0.45 * cssrLoss + 0.3 * dropSeverity + 0.25 * thputLoss);
        const siteNorm = Math.min(1, siteDegraded / 3.0);

        let score = (0.5 * trafficNorm + 0.3 * kpiNorm + 0.2 * siteNorm) * 100.0;
        if (cell.coverage_issue === 'COVERAGE_HOLE' || cell.coverage_issue === 'CONGESTION') {
            score += 6.0;
        }
        if (!isDegraded && cell.coverage_issue === 'NONE') {
            score = Math.min(score * 0.35, 25.0);
        }

        const priorityScore = Number(Math.min(100, Math.max(0, score)).toFixed(2));
        let priorityTier = 'P3';
        let slaHours = 8;
        let actionLabel = 'Theo dõi định kỳ và tối ưu tham số từ xa';

        if (priorityScore >= 55.0) {
            priorityTier = 'P1';
            slaHours = 2;
            actionLabel = 'Cứu hỏa khẩn cấp: Ưu tiên xử lý ngay trong 2 giờ (SLA P1)';
        } else if (priorityScore >= 40.0) {
            priorityTier = 'P2';
            slaHours = 4;
            actionLabel = 'Cảnh báo cao: Lên phương án can thiệp trong 4 giờ (SLA P2)';
        }

        const department =
            cell.a1_rule_group === 'A1_rule_vh'
                ? 'Phòng Vận hành'
                : cell.a1_rule_group === 'A1_rule_kt'
                ? 'Phòng Kỹ thuật'
                : 'Ổn định';

        return {
            ...cell,
            site_degraded_cells: siteDegraded,
            department,
            priority_score: priorityScore,
            priority_tier: priorityTier,
            sla_hours: slaHours,
            action_recommendation: actionLabel,
            score_breakdown: {
                traffic_component: Number((0.5 * trafficNorm * 100).toFixed(2)),
                kpi_degradation_component: Number((0.3 * kpiNorm * 100).toFixed(2)),
                site_impact_component: Number((0.2 * siteNorm * 100).toFixed(2)),
                coverage_bonus:
                    (cell.coverage_issue === 'COVERAGE_HOLE' || cell.coverage_issue === 'CONGESTION') && isDegraded
                        ? 6.0
                        : 0.0
            }
        };
    });

    if (!includeNormal) {
        ranked = ranked.filter((c) => c.is_anomaly || c.a1_rule_group !== 'NORMAL' || c.coverage_issue !== 'NONE');
    }
    if (provFilter && provFilter !== 'ALL') {
        ranked = ranked.filter(
            (c) =>
                c.province_code.toUpperCase() === provFilter ||
                c.province.toUpperCase().includes(provFilter)
        );
    }

    const summary = {
        total_evaluated: ranked.length,
        p1_count: ranked.filter((c) => c.priority_tier === 'P1').length,
        p2_count: ranked.filter((c) => c.priority_tier === 'P2').length,
        p3_count: ranked.filter((c) => c.priority_tier === 'P3').length
    };

    if (tierFilter && ['P1', 'P2', 'P3'].includes(tierFilter)) {
        ranked = ranked.filter((c) => c.priority_tier === tierFilter);
    }

    ranked.sort((a, b) => b.priority_score - a.priority_score || b.traffic_gb - a.traffic_gb);

    return {
        status: 'success',
        message: 'Xếp hạng ưu tiên cứu hỏa P1/P2/P3 (dự phòng Offline khi tắt Backend)',
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        filters: {
            province: provFilter || 'ALL',
            tier: tierFilter || 'ALL',
            include_normal: includeNormal,
            limit
        },
        summary,
        data: ranked.slice(0, limit).map((item, idx) => ({ rank: idx + 1, ...item })),
        evaluated_at: new Date().toISOString()
    };
};

/**
 * Hàm phụ trợ chuyển đổi GeoJSON Polygon quạt phủ sóng ([lng, lat]) sang tọa độ
 * Leaflet ([lat, lng]) để Võ Ngọc Quý gắn trực tiếp vào <Polygon positions={sector.positions} />.
 */
export const extractSectorPolygonsForMap = (sectorsInput) => {
    const geojson = sectorsInput?.data?.type === 'FeatureCollection' ? sectorsInput.data : sectorsInput;
    if (!geojson || !Array.isArray(geojson.features)) {
        return [];
    }

    // Nhóm tọa độ gốc theo trạm (node_name) để 3 cánh quạt cùng trạm luôn chụm vào 1 tâm cột ăng-ten chung
    const stationOrigins = new Map();
    geojson.features.forEach((feature) => {
        const outerRing = feature?.geometry?.coordinates?.[0];
        if (!Array.isArray(outerRing) || outerRing.length < 4) return;
        const props = feature.properties || {};
        const nodeKey = String(props.node_name || '').trim().toUpperCase();
        if (!nodeKey) return;
        const [origLng, origLat] = outerRing[0];
        if (!Number.isFinite(Number(origLat)) || !Number.isFinite(Number(origLng))) return;
        const entry = stationOrigins.get(nodeKey) || { sumLat: 0, sumLng: 0, count: 0 };
        entry.sumLat += Number(origLat);
        entry.sumLng += Number(origLng);
        entry.count += 1;
        stationOrigins.set(nodeKey, entry);
    });

    return geojson.features
        .map((feature) => {
            const outerRing = feature?.geometry?.coordinates?.[0];
            if (!Array.isArray(outerRing) || outerRing.length < 4) {
                return null;
            }
            const props = feature.properties || {};
            const nodeKey = String(props.node_name || '').trim().toUpperCase();
            const [origLng, origLat] = outerRing[0];
            const st = nodeKey ? stationOrigins.get(nodeKey) : null;
            const targetLat = st && st.count > 0 ? st.sumLat / st.count : Number(origLat);
            const targetLng = st && st.count > 0 ? st.sumLng / st.count : Number(origLng);
            const dLat = targetLat - Number(origLat);
            const dLng = targetLng - Number(origLng);

            const positions = outerRing.map(([lng, lat]) => [Number(lat) + dLat, Number(lng) + dLng]);
            return {
                ...props,
                id: feature.id ?? props.id ?? props.cell_name,
                center: [targetLat, targetLng],
                positions
            };
        })
        .filter(Boolean);
};

/**
 * ------------------------------------------------------------------------------
 * 14. TÍNH NĂNG #6: LẤY GEOJSON QUẠT PHỦ SÓNG 3 CÁNH (BÀN GIAO VÕ NGỌC QUÝ)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/sectors?province=...
 * Tự động chuyển sang bộ 33 Cell dự phòng cục bộ khi Backend tắt hoặc mất kết nối.
 *
 * @param {string|Object} provinceOrParams - Mã tỉnh ('CTO'|'BTE'|'AGG'|'HCM'|'ALL')
 *        hoặc object { province, radius, coverage_issue, a1_rule_group, node_name }
 */
export const getSectors = async (provinceOrParams = {}) => {
    const rawParams =
        typeof provinceOrParams === 'string'
            ? { province: provinceOrParams }
            : provinceOrParams && typeof provinceOrParams === 'object'
            ? provinceOrParams
            : {};
    const queryParams = normalizeFilterParams(rawParams);

    try {
        const response = await apiClient.get('/spatial/sectors', { params: queryParams });
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && error.response.status === 400) {
            throw error;
        }
        return buildOfflineSectorsResponse(queryParams);
    }
};

export const fetchSectors = getSectors;

/**
 * ------------------------------------------------------------------------------
 * 15. TÍNH NĂNG #8: CÂY CHẨN ĐOÁN NGUYÊN NHÂN LỖI CELL (BÀN GIAO MINH TRƯỜNG)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/diagnosis/:cellName (sử dụng encodeURIComponent theo hợp đồng API v2)
 * - Khi Backend đang bật và trả lỗi nghiệp vụ 400 / 404 / 422: giữ nguyên mã lỗi cho UI xử lý.
 * - Khi tắt Backend hoặc lỗi kết nối / 500: trả dữ liệu dự phòng tĩnh khớp hợp đồng API.
 *
 * @param {string|Object} cellNameOrObj - Mã Cell (VD: '4G-CRA032M11-CTO') hoặc object Cell
 */
export const getDiagnosis = async (cellNameOrObj) => {
    const rawName =
        typeof cellNameOrObj === 'string'
            ? cellNameOrObj
            : cellNameOrObj?.cell_name || cellNameOrObj?.properties?.cell_name || '';
    const trimmedCellName = String(rawName).trim();

    if (!trimmedCellName) {
        const validationError = new Error('Tên Cell không hợp lệ');
        validationError.statusCode = 400;
        throw validationError;
    }

    try {
        const response = await apiClient.get(
            `/diagnosis/${encodeURIComponent(trimmedCellName)}`
        );
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && [400, 404, 422].includes(error.response.status)) {
            throw error;
        }
        return buildOfflineDiagnosisResponse(trimmedCellName);
    }
};

export const fetchCellDiagnosis = getDiagnosis;

/**
 * ------------------------------------------------------------------------------
 * 16. TÍNH NĂNG #4: XẾP HẠNG ƯU TIÊN CỨU HỎA P1/P2/P3 (BÀN GIAO MINH TRƯỜNG)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/priority/ranking?province=...
 * Tự động chuyển sang dữ liệu xếp hạng dự phòng cục bộ khi Backend tắt.
 *
 * @param {string|Object} provinceOrParams - Mã tỉnh ('ALL'|'CTO'|'BTE'|'AGG'|'HCM')
 *        hoặc object { province, tier, include_normal, limit }
 * @param {Object} options - Tùy chọn bổ sung { tier, include_normal, limit }
 */
export const getPriorityRanking = async (provinceOrParams = 'ALL', options = {}) => {
    const rawParams =
        typeof provinceOrParams === 'string'
            ? { province: provinceOrParams, ...options }
            : provinceOrParams && typeof provinceOrParams === 'object'
            ? provinceOrParams
            : {};
    const queryParams = normalizeFilterParams(rawParams);

    try {
        const response = await apiClient.get('/priority/ranking', { params: queryParams });
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && error.response.status === 400) {
            throw error;
        }
        return buildOfflinePriorityRankingResponse(queryParams);
    }
};

export const fetchPriorityRanking = getPriorityRanking;

/**
 * ------------------------------------------------------------------------------
 * 17. TÍNH NĂNG #1 (TUẦN 7): DỮ LIỆU DỰ PHÒNG & API HIỆU ỨNG DOMINO (BÀN GIAO VÕ NGỌC QUÝ)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/domino?province=...&radius=3000
 * Tự động tính toán luồng Domino dự phòng từ bộ 33 Cell v2 khi Backend tắt.
 */
export const DOMINO_IMPACT_COLOR_MAP = {
    HIGH: '#ff3b5c',
    MEDIUM: '#f59e0b',
    LOW: '#38bdf8'
};

export const DOMINO_IMPACT_LABEL_VN_MAP = {
    HIGH: 'Nguy cơ lan truyền cao',
    MEDIUM: 'Nguy cơ lan truyền trung bình',
    LOW: 'Nguy cơ lan truyền thấp'
};

const haversineMetersOffline = (lat1, lng1, lat2, lng2) => {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371008.8;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) *
            Math.cos(toRad(lat2)) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const forwardBearingOffline = (lat1, lng1, lat2, lng2) => {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const toDeg = (rad) => (rad * 180) / Math.PI;
    const p1 = toRad(lat1);
    const p2 = toRad(lat2);
    const dLng = toRad(lng2 - lng1);
    const y = Math.sin(dLng) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLng);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
};

const circularAngleDiffOffline = (angleA, angleB) => {
    const diff = (((Number(angleA) - Number(angleB)) % 360) + 540) % 360 - 180;
    return Math.abs(diff);
};

const buildOfflineDominoResponse = (queryParams = {}) => {
    const radiusMeters =
        Number(queryParams.radius) > 0 && Number(queryParams.radius) <= 50000
            ? Number(queryParams.radius)
            : 3000;
    const maxAngleDiffDeg =
        Number(queryParams.max_angle_diff) > 0 && Number(queryParams.max_angle_diff) <= 180
            ? Number(queryParams.max_angle_diff)
            : 65;
    const minImpactScore =
        Number(queryParams.min_impact) >= 0 && Number(queryParams.min_impact) <= 1
            ? Number(queryParams.min_impact)
            : 0;
    const provFilter = String(queryParams.province || queryParams.province_code || '')
        .trim()
        .toUpperCase();
    const cellFilter = String(queryParams.cell_name || '').trim().toUpperCase();
    const parsedLimit = parseInt(queryParams.limit || '100', 10);
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 200) : 100;

    const sources = OFFLINE_VNPT_CELLS_V2.filter((cell) => {
        const isEligible =
            String(cell.coverage_issue).toUpperCase() === 'CONGESTION' ||
            String(cell.a1_rule_group).toUpperCase() === 'A1_RULE_VH';
        if (!isEligible) return false;

        if (provFilter && provFilter !== 'ALL') {
            const matchesProv =
                cell.province_code.toUpperCase() === provFilter ||
                cell.cell_name.slice(-3).toUpperCase() === provFilter ||
                cell.province.toUpperCase().includes(provFilter);
            if (!matchesProv) return false;
        }
        if (cellFilter && cell.cell_name.toUpperCase() !== cellFilter) {
            return false;
        }
        return true;
    });

    const flows = [];
    sources.forEach((a) => {
        OFFLINE_VNPT_CELLS_V2.forEach((b) => {
            if (b.node_name.toUpperCase() === a.node_name.toUpperCase()) return;
            const distanceM = Number(
                haversineMetersOffline(a.latitude, a.longitude, b.latitude, b.longitude).toFixed(1)
            );
            if (distanceM <= 0 || distanceM > radiusMeters) return;

            const bearingAb = Number(
                forwardBearingOffline(a.latitude, a.longitude, b.latitude, b.longitude).toFixed(1)
            );
            const sourceAngleDiff = Number(
                circularAngleDiffOffline(a.azimuth_deg, bearingAb).toFixed(1)
            );
            const targetAngleDiff = Number(
                circularAngleDiffOffline(b.azimuth_deg, (bearingAb + 180) % 360).toFixed(1)
            );
            if (sourceAngleDiff > maxAngleDiffDeg || targetAngleDiff > maxAngleDiffDeg) return;

            const azimuthDiffDeg = Number(((sourceAngleDiff + targetAngleDiff) / 2).toFixed(1));
            const opposingAzimuthDiffDeg = Number(
                circularAngleDiffOffline(a.azimuth_deg, (b.azimuth_deg + 180) % 360).toFixed(1)
            );

            const proximityFactor = Math.max(0, Math.min(1, 1 - distanceM / radiusMeters));
            const alignmentFactor = Math.max(0, Math.min(1, 1 - azimuthDiffDeg / maxAngleDiffDeg));
            const sourceSeverityFactor =
                a.coverage_issue === 'CONGESTION'
                    ? Math.min(1, Math.max(0.65, a.traffic_percent_hour / 500.0))
                    : Math.min(
                          1,
                          Math.max(0.55, (100.0 - a.cssr) / 15.0 + a.service_drop_all / 20.0) +
                              (a.coverage_issue === 'COVERAGE_HOLE' ? 0.15 : 0)
                      );
            const hasHandoverFlag = (a.a4_flags || []).some(
                (flag) => flag === 'A4_hoprepfailure' || flag === 'A4_hoexefailure'
            );
            const targetLoadPressure = Math.min(1, Math.max(0, b.traffic_percent_hour / 120.0));
            const handoverPressureFactor = hasHandoverFlag
                ? Math.min(1, 0.55 + 0.45 * targetLoadPressure)
                : Math.min(1, 0.4 * targetLoadPressure + (b.is_anomaly ? 0.35 : 0.1));

            const impactScore = Number(
                Math.min(
                    1,
                    Math.max(
                        0,
                        0.35 * proximityFactor +
                            0.3 * alignmentFactor +
                            0.2 * sourceSeverityFactor +
                            0.15 * handoverPressureFactor
                    )
                ).toFixed(4)
            );

            if (impactScore < minImpactScore) return;

            const impactLevel = impactScore >= 0.75 ? 'HIGH' : impactScore >= 0.4 ? 'MEDIUM' : 'LOW';
            const spilloverRatio = (a.coverage_issue === 'CONGESTION' ? 0.3 : 0.22) * impactScore;
            const predictedSpilloverGb = Number((a.traffic_gb * spilloverRatio).toFixed(2));
            const predictedLoadDeltaPct = Number(
                Math.min(100, (predictedSpilloverGb / Math.max(1.0, b.traffic_gb)) * 100).toFixed(1)
            );
            const predictedTargetTrafficGb = Number((b.traffic_gb + predictedSpilloverGb).toFixed(2));
            const predictedTargetLoadPct = Number(
                (b.traffic_percent_hour + predictedLoadDeltaPct).toFixed(1)
            );

            const flowId = `${a.cell_name}__TO__${b.cell_name}`;
            flows.push({
                id: flowId,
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
                source_traffic_gb: a.traffic_gb,
                source_traffic_percent_hour: a.traffic_percent_hour,
                source_a4_flags: a.a4_flags,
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
                impact_label_vn: DOMINO_IMPACT_LABEL_VN_MAP[impactLevel],
                impact_color: DOMINO_IMPACT_COLOR_MAP[impactLevel],
                predicted_load_delta_pct: predictedLoadDeltaPct,
                predicted_spillover_gb: predictedSpilloverGb,
                predicted_target_traffic_gb: predictedTargetTrafficGb,
                predicted_target_load_pct: predictedTargetLoadPct,
                source: {
                    cell_name: a.cell_name,
                    node_name: a.node_name,
                    province: a.province,
                    province_code: a.province_code,
                    latitude: a.latitude,
                    longitude: a.longitude,
                    position: [a.latitude, a.longitude],
                    azimuth_deg: a.azimuth_deg,
                    coverage_issue: a.coverage_issue,
                    a1_rule_group: a.a1_rule_group
                },
                target: {
                    cell_name: b.cell_name,
                    node_name: b.node_name,
                    province: b.province,
                    province_code: b.province_code,
                    latitude: b.latitude,
                    longitude: b.longitude,
                    position: [b.latitude, b.longitude],
                    azimuth_deg: b.azimuth_deg,
                    coverage_issue: b.coverage_issue,
                    a1_rule_group: b.a1_rule_group
                },
                positions: [
                    [a.latitude, a.longitude],
                    [b.latitude, b.longitude]
                ],
                geometry: {
                    type: 'LineString',
                    coordinates: [
                        [a.longitude, a.latitude],
                        [b.longitude, b.latitude]
                    ]
                }
            });
        });
    });

    flows.sort((x, y) => y.impact_score - x.impact_score || x.distance_m - y.distance_m);
    const scopedFlows = flows.slice(0, safeLimit);

    const features = scopedFlows.map((flow) => {
        const { geometry, ...properties } = flow;
        return {
            type: 'Feature',
            id: flow.id,
            geometry,
            properties
        };
    });

    const uniqueSources = new Set(scopedFlows.map((f) => f.source_cell));
    const uniqueTargets = new Set(scopedFlows.map((f) => f.target_cell));
    const avgDeltaPct =
        scopedFlows.length > 0
            ? Number(
                  (
                      scopedFlows.reduce((sum, f) => sum + f.predicted_load_delta_pct, 0) /
                      scopedFlows.length
                  ).toFixed(1)
              )
            : 0;

    return {
        status: 'success',
        message: `Dữ liệu dự phòng cục bộ: Phát hiện ${scopedFlows.length} luồng Domino lan truyền nghẽn sóng trong bán kính ${radiusMeters} m`,
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        domino_params: {
            algorithm: 'Offline Haversine + Opposing Sector Alignment Fallback',
            radius_meters: radiusMeters,
            max_angle_diff_deg: maxAngleDiffDeg,
            source_criteria: 'coverage_issue = CONGESTION OR a1_rule_group = A1_rule_vh'
        },
        filters: {
            province: provFilter || 'ALL',
            cell_name: cellFilter || '',
            min_impact: minImpactScore,
            limit: safeLimit
        },
        summary: {
            total_flows: scopedFlows.length,
            high_impact_count: scopedFlows.filter((f) => f.impact_level === 'HIGH').length,
            medium_impact_count: scopedFlows.filter((f) => f.impact_level === 'MEDIUM').length,
            low_impact_count: scopedFlows.filter((f) => f.impact_level === 'LOW').length,
            affected_source_cells: uniqueSources.size,
            affected_target_cells: uniqueTargets.size,
            max_impact_score: scopedFlows.length > 0 ? scopedFlows[0].impact_score : 0,
            avg_predicted_load_delta_pct: avgDeltaPct
        },
        total_features: features.length,
        flows: scopedFlows,
        data: {
            type: 'FeatureCollection',
            features
        }
    };
};

/**
 * Hàm phụ trợ chuẩn hóa GeoJSON LineString / mảng luồng Domino từ getDominoFlow()
 * sang mảng tọa độ Leaflet [[source_lat, source_lng], [target_lat, target_lng]]
 * để Võ Ngọc Quý gắn trực tiếp vào DominoFlowLayer.jsx (<Polyline positions={arrow.positions} />).
 */
export const extractDominoArrowsForMap = (dominoInput) => {
    if (!dominoInput) return [];

    if (Array.isArray(dominoInput.flows)) {
        return dominoInput.flows.map((flow) => ({
            ...flow,
            positions:
                Array.isArray(flow.positions) && flow.positions.length === 2
                    ? flow.positions
                    : [
                          [Number(flow.source_lat), Number(flow.source_lng)],
                          [Number(flow.target_lat), Number(flow.target_lng)]
                      ]
        }));
    }

    const geojson =
        dominoInput?.data?.type === 'FeatureCollection' ? dominoInput.data : dominoInput;
    if (!geojson || !Array.isArray(geojson.features)) {
        return [];
    }

    return geojson.features
        .map((feature) => {
            const coords = feature?.geometry?.coordinates;
            if (!Array.isArray(coords) || coords.length < 2) return null;
            const props = feature.properties || {};
            const [[srcLng, srcLat], [tgtLng, tgtLat]] = coords;
            return {
                ...props,
                id: feature.id ?? props.id ?? `${props.source_cell}__TO__${props.target_cell}`,
                source_lat: Number(props.source_lat ?? srcLat),
                source_lng: Number(props.source_lng ?? srcLng),
                target_lat: Number(props.target_lat ?? tgtLat),
                target_lng: Number(props.target_lng ?? tgtLng),
                positions: [
                    [Number(srcLat), Number(srcLng)],
                    [Number(tgtLat), Number(tgtLng)]
                ]
            };
        })
        .filter(Boolean);
};

/**
 * Lấy danh sách luồng lan truyền hiệu ứng Domino giữa các trạm/Cell có hướng quạt đối diện.
 * Gọi API: GET /api/spatial/domino?province=...&radius=3000
 * Tự động chuyển sang tập dự phòng 33 Cell cục bộ khi tắt Backend.
 *
 * @param {string|Object} provinceOrParams - Mã tỉnh ('ALL'|'CTO'|'BTE'|'AGG'|'HCM')
 *        hoặc object { province, radius, max_angle_diff, cell_name, min_impact, limit }
 * @param {Object} options - Tùy chọn bổ sung { radius, max_angle_diff, cell_name, min_impact, limit }
 */
export const getDominoFlow = async (provinceOrParams = 'ALL', options = {}) => {
    const rawParams =
        typeof provinceOrParams === 'string'
            ? { province: provinceOrParams, ...options }
            : provinceOrParams && typeof provinceOrParams === 'object'
            ? provinceOrParams
            : {};
    const queryParams = normalizeFilterParams({ radius: 3000, ...rawParams });

    try {
        const response = await apiClient.get('/spatial/domino', { params: queryParams });
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && error.response.status === 400) {
            throw error;
        }
        return buildOfflineDominoResponse(queryParams);
    }
};

export const fetchDominoFlow = getDominoFlow;

/**
 * ------------------------------------------------------------------------------
 * 18. TÍNH NĂNG #7 (TUẦN 7): DỰ BÁO TIME-TO-BREACH & XU HƯỚNG 12H (BÀN GIAO MINH TRƯỜNG)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/analytics/time-to-breach/:cellName
 * Tự động tính hồi quy tuyến tính dự phòng 12h khớp 100% hợp đồng Backend khi tắt Backend.
 */
const getOfflineBreachThresholds = (trafficGb) => {
    const t = Number(trafficGb) || 0;
    if (t >= 1) return { cssr: 95.0, service_drop_all: 5.0 };
    if (t >= 0.1) return { cssr: 90.0, service_drop_all: 10.0 };
    return { cssr: 75.0, service_drop_all: 20.0 };
};

const clampPercentOffline = (val) => Number(Math.max(0, Math.min(100, val)).toFixed(2));

const fitLinearSeriesOffline = (series, key) => {
    const valid = series
        .map((row, idx) => ({
            t: idx,
            y: Number(row[key]),
            ts: row.sta_datetime
        }))
        .filter((pt) => Number.isFinite(pt.y));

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
    valid.forEach((p) => {
        const dt = p.t - meanT;
        num += dt * (p.y - meanY);
        den += dt * dt;
    });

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

const buildOfflineTimeToBreachResponse = (cellName) => {
    const trimmed = String(cellName || '').trim();
    const matchedCell = OFFLINE_VNPT_CELLS_V2.find(
        (c) => c.cell_name.toUpperCase() === trimmed.toUpperCase()
    );

    const nowMs = Date.now();
    const series12h = [];
    const trafficGb = matchedCell ? matchedCell.traffic_gb : 24.5;

    if (matchedCell) {
        const isDegrading =
            Boolean(matchedCell.is_anomaly) ||
            matchedCell.a1_rule_group !== 'NORMAL' ||
            matchedCell.coverage_issue !== 'NONE';
        const isCongestion = matchedCell.coverage_issue === 'CONGESTION';

        for (let i = 11; i >= 0; i -= 1) {
            const step = 11 - i;
            const staDatetime = new Date(nowMs - i * 3600000).toISOString();
            let cssr;
            let drop;
            if (isDegrading) {
                const startCssr = isCongestion ? 99.1 : 98.4;
                const targetCssr = isCongestion ? Math.min(96.4, matchedCell.cssr) : Math.min(95.4, matchedCell.cssr + 2.2);
                const startDrop = isCongestion ? 0.8 : 1.3;
                const targetDrop = isCongestion ? Math.max(3.6, matchedCell.service_drop_all + 1.8) : Math.max(4.6, matchedCell.service_drop_all - 0.6);
                const ratio = step / 11;
                cssr = clampPercentOffline(startCssr + (targetCssr - startCssr) * ratio);
                drop = clampPercentOffline(startDrop + (targetDrop - startDrop) * ratio);
            } else {
                cssr = clampPercentOffline(matchedCell.cssr);
                drop = clampPercentOffline(matchedCell.service_drop_all);
            }
            series12h.push({
                sta_datetime: staDatetime,
                cssr,
                service_drop_all: drop,
                traffic_gb: trafficGb
            });
        }
    } else {
        const isDegrading = /01|03|11|CRA|CTO/i.test(trimmed);
        for (let i = 11; i >= 0; i -= 1) {
            const step = 11 - i;
            const staDatetime = new Date(nowMs - i * 3600000).toISOString();
            const cssr = isDegrading
                ? Number((98.2 - step * 0.25).toFixed(2))
                : Number((98.8 + (step % 3) * 0.1).toFixed(2));
            const drop = isDegrading
                ? Number((1.4 + step * 0.28).toFixed(2))
                : Number((0.8 + (step % 2) * 0.05).toFixed(2));
            series12h.push({
                sta_datetime: staDatetime,
                cssr,
                service_drop_all: drop,
                traffic_gb: trafficGb
            });
        }
    }

    const thresholds = getOfflineBreachThresholds(trafficGb);
    const cssrFit = fitLinearSeriesOffline(series12h, 'cssr');
    const dropFit = fitLinearSeriesOffline(series12h, 'service_drop_all');

    const tPlus1h = {
        cssr: clampPercentOffline(cssrFit.current + cssrFit.slope * 1),
        service_drop_all: clampPercentOffline(dropFit.current + dropFit.slope * 1)
    };
    const tPlus3h = {
        cssr: clampPercentOffline(cssrFit.current + cssrFit.slope * 3),
        service_drop_all: clampPercentOffline(dropFit.current + dropFit.slope * 3)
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
    const severity =
        hoursToBreach !== null && hoursToBreach <= 2
            ? 'CRITICAL'
            : hoursToBreach !== null && hoursToBreach <= 6
            ? 'WARNING'
            : 'SAFE';
    const breachAt = winner
        ? new Date(winner.lastTs.getTime() + winner.hours_to_breach * 3600000).toISOString()
        : null;

    return {
        status: 'success',
        message: `Dự báo Time-to-Breach cho Cell ${trimmed} (dự phòng Offline khi tắt Backend)`,
        data_source: 'Fallback_Offline_Frontend',
        history_source: 'Fallback_Offline_Series12h',
        is_fallback: true,
        data: {
            cell_name: trimmed,
            hours_to_breach: hoursToBreach,
            kpi: winner ? winner.kpi : null,
            breach_at: breachAt,
            confidence: winner ? winner.confidence : Math.max(cssrFit.r2, dropFit.r2),
            severity,
            thresholds,
            t_plus_1h: tPlus1h,
            t_plus_3h: tPlus3h,
            series_12h: series12h
        },
        evaluated_at: new Date().toISOString()
    };
};

/**
 * Dự báo thời gian chạm ngưỡng cảnh báo (Time-to-Breach), KPI T+1h, T+3h và chuỗi xu hướng 12 giờ.
 * Gọi API: GET /api/analytics/time-to-breach/:cellName
 * - Khi Backend đang bật và trả lỗi nghiệp vụ 400 / 404 / 422: giữ nguyên lỗi cho UI xử lý.
 * - Khi tắt Backend hoặc lỗi kết nối / 500: trả dữ liệu dự phòng 12h khớp 100% hợp đồng Backend.
 *
 * @param {string|Object} cellNameOrObj - Mã Cell (VD: '4G-CRA032M11-CTO') hoặc object Cell
 */
export const getTimeToBreach = async (cellNameOrObj) => {
    const rawName =
        typeof cellNameOrObj === 'string'
            ? cellNameOrObj
            : cellNameOrObj?.cell_name || cellNameOrObj?.properties?.cell_name || '';
    const trimmedCellName = String(rawName).trim();

    if (!trimmedCellName || trimmedCellName.length < 3 || trimmedCellName.length > 60) {
        const validationError = new Error('Mã Cell (cellName) không hợp lệ (từ 3 đến 60 ký tự)');
        validationError.statusCode = 400;
        throw validationError;
    }

    try {
        const response = await apiClient.get(
            `/analytics/time-to-breach/${encodeURIComponent(trimmedCellName)}`
        );
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && [400, 404, 422].includes(error.response.status)) {
            throw error;
        }
        return buildOfflineTimeToBreachResponse(trimmedCellName);
    }
};

export const fetchTimeToBreach = getTimeToBreach;

/**
 * ------------------------------------------------------------------------------
 * 19. TÍNH NĂNG #9 (TUẦN 8): PHƯƠNG ÁN SAN TẢI SON BEFORE VS AFTER (DUY, TRƯỜNG, QUÝ)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/spatial/son-plan/:cellName?radius=3000&max_load=50
 * Tự động chuyển sang bộ tối ưu SON dự phòng 33 Cell khi tắt Backend.
 */
const OFFLINE_SON_MIDTERM_OVERRIDES = {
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

const computeOfflineSonRebalance = (sourceCell, candidates = []) => {
    const srcName = String(sourceCell.cell_name || '').trim();
    const srcCssr = Math.max(0, Math.min(100, Number(sourceCell.cssr) || 95.0));
    const srcDrop = Math.max(0, Math.min(100, Number(sourceCell.service_drop_all) || 3.0));
    const srcTrafficGb = Math.max(0.1, Number(sourceCell.traffic_gb) || 12.0);
    const srcLoad = Math.max(0, Math.min(300, Number(sourceCell.traffic_percent_hour) || 85.0));

    const scored = [];
    (candidates || []).forEach((cand) => {
        const candName = String(cand.cell_name || '').trim();
        if (!candName || candName.toUpperCase() === srcName.toUpperCase()) return;
        const candLoad = Math.max(0, Math.min(300, Number(cand.traffic_percent_hour) || 100.0));
        const candCssr = Math.max(0, Math.min(100, Number(cand.cssr) || 98.0));
        const candDist = Math.max(1.0, Number(cand.distance_m) || 1500.0);
        if (candLoad >= 75.0 || candCssr < 95.0) return;
        const score = (100.0 - candLoad) * 0.6 + candCssr * 0.25 - (candDist / 3000.0) * 15.0;
        scored.push({ score, cand });
    });

    if (scored.length === 0) {
        const before = {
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
            before,
            after: { ...before }
        };
    }

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0].cand;
    const tgtName = String(best.cell_name).trim();
    const tgtLoad = Math.max(0, Math.min(300, Number(best.traffic_percent_hour) || 30.0));
    const tgtTrafficGb = Math.max(0.5, Number(best.traffic_gb) || 8.0);
    const tgtDist = Number(best.distance_m) || 1200.0;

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

const buildOfflineSonPlanResponse = (cellName, queryParams = {}) => {
    const trimmed = String(cellName || '').trim();
    const radiusMeters =
        Number(queryParams.radius) > 0 && Number(queryParams.radius) <= 50000
            ? Number(queryParams.radius)
            : 3000;
    const maxNeighborLoadPct =
        Number(queryParams.max_load) > 0 && Number(queryParams.max_load) <= 100
            ? Number(queryParams.max_load)
            : 50;

    const sonCells = OFFLINE_VNPT_CELLS_V2.map((cell) =>
        OFFLINE_SON_MIDTERM_OVERRIDES[cell.cell_name]
            ? { ...cell, ...OFFLINE_SON_MIDTERM_OVERRIDES[cell.cell_name] }
            : { ...cell }
    );

    const matchedSource =
        sonCells.find((c) => c.cell_name.toUpperCase() === trimmed.toUpperCase()) ||
        sonCells.find((c) => c.cell_name === 'SIM-08-12-HCM') ||
        sonCells[0];

    const normalizedSource = {
        ...matchedSource,
        cell_name: matchedSource.cell_name.toUpperCase() === trimmed.toUpperCase()
            ? matchedSource.cell_name
            : trimmed,
        position: [matchedSource.latitude, matchedSource.longitude],
        traffic_percent_hour: Number(Math.min(300, Math.max(0, matchedSource.traffic_percent_hour)).toFixed(2))
    };

    const candidates = sonCells
        .filter((b) => {
            if (b.cell_name.toUpperCase() === normalizedSource.cell_name.toUpperCase()) return false;
            if (b.node_name.toUpperCase() === normalizedSource.node_name.toUpperCase()) return false;
            if (b.is_anomaly || b.a1_rule_group !== 'NORMAL' || b.coverage_issue !== 'NONE') return false;
            if (b.cssr < 95.0 || b.traffic_percent_hour >= maxNeighborLoadPct) return false;
            const dist = haversineMetersOffline(
                normalizedSource.latitude,
                normalizedSource.longitude,
                b.latitude,
                b.longitude
            );
            return dist > 0 && dist <= radiusMeters;
        })
        .map((b) => {
            const distanceM = Number(
                haversineMetersOffline(
                    normalizedSource.latitude,
                    normalizedSource.longitude,
                    b.latitude,
                    b.longitude
                ).toFixed(1)
            );
            return {
                ...b,
                position: [b.latitude, b.longitude],
                distance_m: distanceM
            };
        })
        .sort((a, b) => a.traffic_percent_hour - b.traffic_percent_hour || a.distance_m - b.distance_m);

    const sonResult = computeOfflineSonRebalance(normalizedSource, candidates);
    const selectedTarget = sonResult.recommended_target_cell
        ? candidates.find(
              (c) => c.cell_name.toUpperCase() === sonResult.recommended_target_cell.toUpperCase()
          ) || null
        : null;

    const positions = selectedTarget
        ? [
              [normalizedSource.latitude, normalizedSource.longitude],
              [selectedTarget.latitude, selectedTarget.longitude]
          ]
        : [];

    const improvement = {
        source_load_delta_pct: Number(
            (sonResult.after.source_load_pct - sonResult.before.source_load_pct).toFixed(2)
        ),
        source_cssr_delta: Number((sonResult.after.source_cssr - sonResult.before.source_cssr).toFixed(2)),
        source_drop_delta: Number((sonResult.after.source_drop - sonResult.before.source_drop).toFixed(2)),
        target_load_delta_pct: Number(
            (sonResult.after.target_load_pct - sonResult.before.target_load_pct).toFixed(2)
        )
    };

    const radioAction = selectedTarget
        ? {
              cio_offset_db: sonResult.offload_pct > 20 ? 3 : 2,
              electrical_tilt_delta_deg: sonResult.offload_pct > 20 ? 2 : 1,
              guardrail_passed: sonResult.after.target_load_pct <= 75.0
          }
        : null;

    const geojson = {
        type: 'FeatureCollection',
        features: selectedTarget
            ? [
                  {
                      type: 'Feature',
                      id: `SON__${normalizedSource.cell_name}__TO__${selectedTarget.cell_name}`,
                      geometry: {
                          type: 'LineString',
                          coordinates: [
                              [normalizedSource.longitude, normalizedSource.latitude],
                              [selectedTarget.longitude, selectedTarget.latitude]
                          ]
                      },
                      properties: {
                          source_cell: normalizedSource.cell_name,
                          target_cell: selectedTarget.cell_name,
                          distance_m: selectedTarget.distance_m,
                          offload_pct: sonResult.offload_pct,
                          transfer_gb: sonResult.transfer_gb,
                          before: sonResult.before,
                          after: sonResult.after,
                          positions
                      }
                  }
              ]
            : []
    };

    return {
        status: 'success',
        message: selectedTarget
            ? `Phương án san tải SON dự phòng Offline: chuyển ${sonResult.offload_pct}% từ ${normalizedSource.cell_name} sang ${selectedTarget.cell_name}`
            : `Chế độ dự phòng Offline: Chưa tìm thấy hàng xóm rảnh tải < ${maxNeighborLoadPct}% quanh ${normalizedSource.cell_name}`,
        data_source: 'Fallback_Offline_Frontend',
        ai_source: 'Fallback_SON_Optimizer_Frontend',
        is_fallback: true,
        son_params: {
            algorithm: 'Offline Haversine + SON Rebalance Fallback',
            radius_meters: radiusMeters,
            max_neighbor_load_pct: maxNeighborLoadPct
        },
        positions,
        data: {
            cell_name: normalizedSource.cell_name,
            source_cell: normalizedSource,
            recommended_target_cell: selectedTarget ? selectedTarget.cell_name : null,
            target_cell: selectedTarget,
            offload_pct: sonResult.offload_pct,
            transfer_gb: sonResult.transfer_gb,
            reason_vn: sonResult.reason_vn,
            radio_action: radioAction,
            before: sonResult.before,
            after: sonResult.after,
            improvement,
            positions,
            distance_m: selectedTarget ? selectedTarget.distance_m : null,
            candidates_count: candidates.length,
            candidates,
            geojson
        },
        evaluated_at: new Date().toISOString()
    };
};

/**
 * Chuẩn hóa luồng san tải SON (positions [[srcLat, srcLng], [tgtLat, tgtLng]]) cho lớp bản đồ Leaflet.
 */
export const extractSonOffloadArrowForMap = (sonResponse) => {
    const payload = sonResponse?.data || sonResponse;
    if (!payload) return null;
    const positions =
        Array.isArray(payload.positions) && payload.positions.length === 2
            ? payload.positions
            : Array.isArray(sonResponse?.positions) && sonResponse.positions.length === 2
            ? sonResponse.positions
            : [];
    if (positions.length !== 2) return null;

    return {
        source_cell: payload.cell_name || payload.source_cell?.cell_name,
        target_cell: payload.recommended_target_cell || payload.target_cell?.cell_name,
        offload_pct: payload.offload_pct ?? 0,
        transfer_gb: payload.transfer_gb ?? 0,
        distance_m: payload.distance_m ?? payload.target_cell?.distance_m ?? null,
        before: payload.before || null,
        after: payload.after || null,
        positions
    };
};

/**
 * Lấy phương án san tải SON (Before vs After + positions) cho 1 Cell.
 * Gọi API: GET /api/spatial/son-plan/:cellName?radius=3000&max_load=50
 *
 * @param {string|Object} cellNameOrObj - Mã Cell hoặc object Cell
 * @param {Object} options - Tùy chọn { radius, max_load, limit }
 */
export const getSonPlan = async (cellNameOrObj, options = {}) => {
    const rawName =
        typeof cellNameOrObj === 'string'
            ? cellNameOrObj
            : cellNameOrObj?.cell_name || cellNameOrObj?.properties?.cell_name || '';
    const trimmedCellName = String(rawName).trim();

    if (!trimmedCellName || trimmedCellName.length < 3 || trimmedCellName.length > 60) {
        const validationError = new Error('Mã Cell (cellName) không hợp lệ (từ 3 đến 60 ký tự)');
        validationError.statusCode = 400;
        throw validationError;
    }

    const queryParams = normalizeFilterParams({ radius: 3000, max_load: 50, ...options });

    try {
        const response = await apiClient.get(
            `/spatial/son-plan/${encodeURIComponent(trimmedCellName)}`,
            { params: queryParams }
        );
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && error.response.status === 400) {
            throw error;
        }
        return buildOfflineSonPlanResponse(trimmedCellName, queryParams);
    }
};

export const fetchSonPlan = getSonPlan;

/**
 * ------------------------------------------------------------------------------
 * 20. TÍNH NĂNG #5a (TUẦN 8): CHUÔNG CẢNH BÁO TỰ ĐỘNG AUTO-SCAN & WEBHOOK DISPATCH
 * ------------------------------------------------------------------------------
 * - getAutoScanAlerts(): GET /api/alerts/auto-scan (có fallback 33 Cell lọc P1 / CRITICAL)
 * - dispatchAlertWebhook(payload): POST /api/alerts/dispatch (có fallback SKIPPED_NO_WEBHOOK)
 */
const buildOfflineAutoScanAlertsResponse = (queryParams = {}) => {
    const provFilter = String(queryParams.province || queryParams.province_code || '')
        .trim()
        .toUpperCase();
    const parsedLimit = parseInt(queryParams.limit || '20', 10);
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 20;

    const ranking = buildOfflinePriorityRankingResponse({
        province: provFilter || 'ALL',
        include_normal: 'false',
        limit: 33
    });
    const rankedCells = Array.isArray(ranking?.data) ? ranking.data : [];
    const nowIso = new Date().toISOString();

    const urgentAlerts = rankedCells
        .filter((cell) => {
            const isCriticalRule =
                cell.priority_tier === 'P1' ||
                cell.coverage_issue === 'COVERAGE_HOLE' ||
                cell.cssr < 92.5 ||
                cell.service_drop_all > 5.5 ||
                ['SIM-02-11-CTO', 'SIM-04-12-BTE', 'SIM-06-12-AGG'].includes(cell.cell_name);
            return isCriticalRule;
        })
        .slice(0, safeLimit)
        .map((cell) => {
            const severity = cell.priority_tier === 'P1' || cell.cssr < 92.5 ? 'CRITICAL' : 'HIGH';
            const issueTag =
                cell.coverage_issue === 'COVERAGE_HOLE'
                    ? 'Lõm sóng vật lý'
                    : cell.coverage_issue === 'CONGESTION'
                    ? 'Nghẽn tải lưu lượng'
                    : cell.a1_rule_group === 'A1_rule_vh'
                    ? 'Suy giảm KPI Vận hành'
                    : 'Bất thường KPI Kỹ thuật';
            return {
                id: `ALT-${cell.priority_tier}-${cell.cell_name}`,
                alert_id: `ALT-${cell.priority_tier}-${cell.cell_name}`,
                cell_name: cell.cell_name,
                node_name: cell.node_name,
                province: cell.province,
                province_code: cell.province_code,
                latitude: cell.latitude,
                longitude: cell.longitude,
                position: [cell.latitude, cell.longitude],
                priority_tier: cell.priority_tier,
                priority_score: cell.priority_score,
                severity,
                sla_hours: cell.sla_hours,
                a1_rule_group: cell.a1_rule_group,
                coverage_issue: cell.coverage_issue,
                department: cell.department,
                cssr: cell.cssr,
                service_drop_all: cell.service_drop_all,
                traffic_gb: cell.traffic_gb,
                a4_flags: cell.a4_flags || [],
                title_vn: `[${cell.priority_tier}/${severity}] ${cell.cell_name} - ${issueTag}`,
                message_vn: `Cell ${cell.cell_name} (${cell.province_code}) ghi nhận CSSR ${cell.cssr}%, Drop ${cell.service_drop_all}%, điểm ưu tiên ${cell.priority_score}/100. Yêu cầu ${cell.department} xử lý trong SLA ${cell.sla_hours} giờ.`,
                recommended_action: cell.action_recommendation,
                google_maps_url: `https://www.google.com/maps/dir/?api=1&destination=${cell.latitude},${cell.longitude}`,
                detected_at: nowIso
            };
        });

    const byProvince = urgentAlerts.reduce((acc, item) => {
        const key = item.province_code || 'OTHER';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
    }, {});

    return {
        status: 'success',
        message: `Quét cảnh báo khẩn P1/CRITICAL dự phòng Offline: phát hiện ${urgentAlerts.length} cảnh báo`,
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        total_alerts: urgentAlerts.length,
        unread_count: urgentAlerts.length,
        summary: {
            total: urgentAlerts.length,
            p1_count: urgentAlerts.filter((a) => a.priority_tier === 'P1').length,
            critical_count: urgentAlerts.filter((a) => a.severity === 'CRITICAL').length,
            by_province: byProvince
        },
        alerts: urgentAlerts,
        data: urgentAlerts,
        scanned_at: nowIso
    };
};

/**
 * Quét danh sách cảnh báo khẩn P1 / CRITICAL cho Chuông thông báo Web NOC.
 * Gọi API: GET /api/alerts/auto-scan?province=...&limit=...
 *
 * @param {string|Object} provinceOrParams - Mã tỉnh ('ALL'|'CTO'|'BTE'|'AGG'|'HCM') hoặc object tham số
 */
export const getAutoScanAlerts = async (provinceOrParams = {}) => {
    const rawParams =
        typeof provinceOrParams === 'string'
            ? { province: provinceOrParams }
            : provinceOrParams && typeof provinceOrParams === 'object'
            ? provinceOrParams
            : {};
    const queryParams = normalizeFilterParams(rawParams);

    try {
        const response = await apiClient.get('/alerts/auto-scan', { params: queryParams });
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && error.response.status === 400) {
            throw error;
        }
        return buildOfflineAutoScanAlertsResponse(queryParams);
    }
};

export const fetchAutoScanAlerts = getAutoScanAlerts;

/**
 * Gửi cảnh báo sự cố khẩn P1/CRITICAL ra kênh ngoài (Discord Webhook / Viber Bot Adapter).
 * Gọi API: POST /api/alerts/dispatch
 *
 * @param {Object} payload - { cell_name, node_name, province_code, priority_tier, severity, diagnosis, title, message, latitude, longitude, channel }
 */
export const dispatchAlertWebhook = async (payload = {}) => {
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const cellName = String(safePayload.cell_name || '').trim();
    const messageText = String(safePayload.message || safePayload.message_vn || '').trim();

    if (!cellName && !messageText) {
        const validationError = new Error(
            'Vui lòng cung cấp ít nhất mã Cell (cell_name) hoặc nội dung cảnh báo (message)'
        );
        validationError.statusCode = 400;
        throw validationError;
    }

    const matchedCell = cellName
        ? OFFLINE_VNPT_CELLS_V2.find((c) => c.cell_name.toUpperCase() === cellName.toUpperCase())
        : null;

    const latitude = safePayload.latitude ?? matchedCell?.latitude ?? null;
    const longitude = safePayload.longitude ?? matchedCell?.longitude ?? null;
    const googleMapsUrl =
        safePayload.google_maps_url ||
        (Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
            ? `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`
            : null);

    const requestBody = {
        cell_name: cellName || matchedCell?.cell_name || 'UNKNOWN_CELL',
        node_name: safePayload.node_name || matchedCell?.node_name || null,
        province_code: safePayload.province_code || matchedCell?.province_code || null,
        priority_tier: String(safePayload.priority_tier || 'P1').toUpperCase(),
        priority_score: safePayload.priority_score ?? matchedCell?.priority_score ?? null,
        severity: String(safePayload.severity || 'CRITICAL').toUpperCase(),
        department: safePayload.department || matchedCell?.department || null,
        diagnosis: safePayload.diagnosis || null,
        channel: String(safePayload.channel || 'DISCORD').toUpperCase(),
        dry_run: typeof safePayload.dry_run === 'boolean' ? safePayload.dry_run : true,
        title:
            safePayload.title ||
            safePayload.title_vn ||
            `[${String(safePayload.priority_tier || 'P1').toUpperCase()}] Cảnh báo sự cố ${cellName || 'VNPT NetGuard'}`,
        message:
            messageText ||
            `Phát hiện cảnh báo khẩn tại Cell ${cellName}; đề nghị kiểm tra KPI và điều phối xử lý theo SLA.`,
        latitude,
        longitude,
        google_maps_url: googleMapsUrl,
        critical_count: safePayload.critical_count ?? null,
        cells: Array.isArray(safePayload.cells) ? safePayload.cells : undefined
    };

    try {
        const response = await apiClient.post('/alerts/dispatch', requestBody);
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && [400, 422].includes(error.response.status)) {
            throw error;
        }

        const now = new Date();
        const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
        const suffix = String(now.getTime()).slice(-4);
        const ticketCode = `INC-${ymd}-${suffix}`;

        return {
            status: 'success',
            message:
                'Chế độ dự phòng Offline: Đã ghi nhận sự kiện điều phối cảnh báo cục bộ (SKIPPED_NO_WEBHOOK)',
            data_source: 'Fallback_Offline_Frontend',
            is_fallback: true,
            data: {
                dispatch_id: `DSP-${now.getTime()}`,
                ticket_code: ticketCode,
                cell_name: requestBody.cell_name,
                node_name: requestBody.node_name,
                province_code: requestBody.province_code,
                priority_tier: requestBody.priority_tier,
                severity: requestBody.severity,
                channel: requestBody.channel,
                delivery_status: 'SKIPPED_NO_WEBHOOK',
                google_maps_url: requestBody.google_maps_url,
                dispatched_at: now.toISOString(),
                payload_preview: {
                    title: requestBody.title,
                    message: requestBody.message
                }
            }
        };
    }
};

export const sendAlertWebhook = dispatchAlertWebhook;

/**
 * ------------------------------------------------------------------------------
 * 21. TÍNH NĂNG #2b (TUẦN 8): GIẢI THÍCH QUYẾT ĐỊNH AI - EXPLAINABLE AI (XAI)
 * ------------------------------------------------------------------------------
 * Gọi API: GET /api/analytics/xai/:cellName
 * Tự động chạy thuật toán giải thích khớp 100% ai-service/xai_explainer.py khi tắt Backend.
 */
const buildOfflineXaiExplainResponse = (cellName, optionalCellObj = null) => {
    const trimmed = String(cellName || '').trim();
    const matchedCell = OFFLINE_VNPT_CELLS_V2.find(
        (c) => c.cell_name.toUpperCase() === trimmed.toUpperCase()
    );
    const source = {
        ...(matchedCell || {}),
        ...(optionalCellObj && typeof optionalCellObj === 'object' ? optionalCellObj : {})
    };

    const cssr = Math.max(0, Math.min(100, Number(source.cssr ?? 98.0)));
    const drop = Math.max(0, Math.min(100, Number(source.service_drop_all ?? 1.0)));
    const load = Math.max(0, Math.min(300, Number(source.traffic_percent_hour ?? 45.0)));
    const a1Group = String(source.a1_rule_group || 'NORMAL').trim();
    const a4Flags = Array.isArray(source.a4_flags) ? source.a4_flags : [];
    const a4Count = a4Flags.length;

    const cssrGap = Math.max(0, 98.5 - cssr);
    const cssrMag = Math.max(1.0, cssr < 97.0 ? cssrGap * 5.0 : (cssr - 96.0) * 1.8);
    const cssrDir = cssr < 97.0 ? 'risk_up' : 'risk_down';

    const dropMag = Math.max(1.0, drop > 2.5 ? drop * 4.2 : (3.0 - drop) * 1.5);
    const dropDir = drop > 2.5 ? 'risk_up' : 'risk_down';

    const loadMag = Math.max(1.0, load >= 70.0 ? (load - 65.0) * 0.7 : (75.0 - load) * 0.3);
    const loadDir = load >= 70.0 ? 'risk_up' : 'risk_down';

    const ruleActive = a4Count > 0 || a1Group === 'A1_rule_vh' || a1Group === 'A1_rule_kt';
    const ruleMag = Math.max(
        1.0,
        ruleActive ? a4Count * 6.0 + (a1Group !== 'NORMAL' ? 8.0 : 0.0) : 2.5
    );
    const ruleDir = ruleActive ? 'risk_up' : 'risk_down';

    const rawItems = [
        ['cssr', 'Tỷ lệ kết nối thành công (CSSR)', Number(cssr.toFixed(2)), cssrMag, cssrDir],
        ['service_drop_all', 'Tỷ lệ rớt kết nối (Service Drop)', Number(drop.toFixed(2)), dropMag, dropDir],
        ['traffic_percent_hour', 'Tải lưu lượng giờ cao điểm (%)', Number(load.toFixed(2)), loadMag, loadDir],
        ['a4_rule_signals', 'Cờ bất thường Tầng 1 / Tầng 2 (A1/A4)', a4Count, ruleMag, ruleDir]
    ];

    const totalMag = rawItems.reduce((sum, item) => sum + item[3], 0) || 1.0;
    const contributions = rawItems.map(([feature, labelVn, value, mag, direction]) => ({
        feature,
        label_vn: labelVn,
        value,
        impact_pct: Number(((mag / totalMag) * 100.0).toFixed(1)),
        direction
    }));

    const diff = Number(
        (100.0 - contributions.reduce((sum, c) => sum + c.impact_pct, 0)).toFixed(1)
    );
    if (diff !== 0 && contributions.length > 0) {
        let maxIdx = 0;
        contributions.forEach((c, idx) => {
            if (c.impact_pct > contributions[maxIdx].impact_pct) maxIdx = idx;
        });
        contributions[maxIdx].impact_pct = Number(
            (contributions[maxIdx].impact_pct + diff).toFixed(1)
        );
    }

    contributions.sort((a, b) => b.impact_pct - a.impact_pct);

    const rawScore =
        15.0 + cssrGap * 6.0 + drop * 5.0 + Math.max(0, load - 65.0) * 0.4 + (ruleActive ? 15.0 : 0.0);
    const aiRiskScore =
        source.ai_risk_score !== undefined && Number.isFinite(Number(source.ai_risk_score))
            ? Number(Math.max(0, Math.min(100, Number(source.ai_risk_score))).toFixed(1))
            : Number(Math.max(5.0, Math.min(99.0, rawScore)).toFixed(1));

    const upDrivers = contributions.filter((c) => c.direction === 'risk_up');
    const summaryVn =
        upDrivers.length > 0
            ? `Cell ${trimmed} có điểm rủi ro ${aiRiskScore}/100; yếu tố kéo rủi ro cao nhất là ${upDrivers[0].label_vn} (${upDrivers[0].impact_pct}%).`
            : `Cell ${trimmed} vận hành ổn định (điểm rủi ro ${aiRiskScore}/100), các KPI chính đều nằm trong vùng an toàn.`;

    const payload = {
        cell_name: trimmed,
        ai_risk_score: aiRiskScore,
        summary_vn: summaryVn,
        contributions
    };

    return {
        status: 'success',
        message: `Giải thích quyết định AI (XAI) cho Cell ${trimmed} (dự phòng Offline khi tắt Backend)`,
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        ...payload,
        data: payload,
        evaluated_at: new Date().toISOString()
    };
};

/**
 * Lấy giải thích quyết định AI (% đóng góp từng KPI tổng bằng 100%) cho 1 Cell.
 * Gọi API: GET /api/analytics/xai/:cellName
 *
 * @param {string|Object} cellNameOrObj - Mã Cell hoặc object Cell chứa KPI
 */
export const getXaiExplain = async (cellNameOrObj) => {
    const isObj = cellNameOrObj && typeof cellNameOrObj === 'object';
    const rawName =
        typeof cellNameOrObj === 'string'
            ? cellNameOrObj
            : cellNameOrObj?.cell_name || cellNameOrObj?.properties?.cell_name || '';
    const trimmedCellName = String(rawName).trim();

    if (!trimmedCellName || trimmedCellName.length < 3 || trimmedCellName.length > 60) {
        const validationError = new Error('Mã Cell (cellName) không hợp lệ (từ 3 đến 60 ký tự)');
        validationError.statusCode = 400;
        throw validationError;
    }

    try {
        const response = await apiClient.get(
            `/analytics/xai/${encodeURIComponent(trimmedCellName)}`
        );
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && [400, 422].includes(error.response.status)) {
            throw error;
        }
        return buildOfflineXaiExplainResponse(
            trimmedCellName,
            isObj ? cellNameOrObj.properties || cellNameOrObj : null
        );
    }
};

export const fetchXaiExplain = getXaiExplain;

/**
 * ------------------------------------------------------------------------------
 * 22. TÍNH NĂNG #3 (TUẦN 8): GIẢ LẬP ĐỘT BIẾN LƯU LƯỢNG WHAT-IF (x1.5, x3, x5)
 * ------------------------------------------------------------------------------
 * Gọi API: POST /api/simulation/what-if
 * Body JSON: { multiplier, province }
 * Tự động chạy mô phỏng dự phòng 33 Cell khớp hợp đồng ai-service/what_if_simulator.py khi tắt Backend.
 */
const buildOfflineWhatIfResponse = ({ multiplier = 1.5, province = 'ALL', cells = null } = {}) => {
    const mult = Number(Math.max(1.0, Math.min(10.0, Number(multiplier) || 1.5)).toFixed(2));
    const prov = String(province || 'ALL').trim().toUpperCase();

    const baseDataset = Array.isArray(cells)
        ? cells
        : OFFLINE_VNPT_CELLS_V2.map((cell) => {
              const override = OFFLINE_SON_MIDTERM_OVERRIDES[cell.cell_name];
              const merged = override ? { ...cell, ...override } : { ...cell };
              // Chuẩn hóa tải nền PRB cho Cell NORMAL (tránh giữ baseline 100% khiến mọi Cell đã quá tải trước khi nhân)
              const baselineLoad =
                  !merged.is_anomaly && merged.coverage_issue === 'NONE' && merged.traffic_percent_hour >= 85
                      ? Number(Math.min(62.0, Math.max(24.0, (merged.traffic_gb / 11.0) * 100.0)).toFixed(2))
                      : merged.traffic_percent_hour;
              return {
                  ...merged,
                  traffic_percent_hour: baselineLoad
              };
          });

    const impactedCells = [];
    let highRiskCount = 0;
    let mediumRiskCount = 0;
    let lowRiskCount = 0;
    let newlyDegradedCount = 0;

    baseDataset.forEach((row) => {
        const cellName = String(row.cell_name || '').trim();
        if (!cellName) return;
        const provCode = String(row.province_code || cellName.split('-').pop() || '').toUpperCase();
        if (prov !== 'ALL' && provCode !== prov) return;

        const cssrBefore = Number(Math.max(0, Math.min(100, Number(row.cssr ?? 98.0))).toFixed(2));
        const loadBefore = Number(Math.max(0, Number(row.traffic_percent_hour ?? 45.0)).toFixed(2));
        const wasDegraded = cssrBefore < 95.0 || loadBefore >= 85.0;

        const loadAfter = Number(Math.min(250.0, loadBefore * mult).toFixed(2));
        const overloadRatio = Math.max(0, (loadAfter - 80.0) / 100.0);
        const cssrAfter = Number(Math.max(65.0, cssrBefore - overloadRatio * 9.5).toFixed(2));

        let riskAfter = 'LOW';
        if (cssrAfter < 95.0 || loadAfter >= 100.0) {
            riskAfter = 'HIGH';
            highRiskCount += 1;
        } else if (cssrAfter < 97.5 || loadAfter >= 80.0) {
            riskAfter = 'MEDIUM';
            mediumRiskCount += 1;
        } else {
            lowRiskCount += 1;
        }

        const isDegradedAfter = cssrAfter < 95.0 || loadAfter >= 85.0;
        if (!wasDegraded && isDegradedAfter) {
            newlyDegradedCount += 1;
        }

        impactedCells.push({
            cell_name: cellName,
            node_name: row.node_name || null,
            province_code: provCode,
            latitude: row.latitude ?? null,
            longitude: row.longitude ?? null,
            cssr_before: cssrBefore,
            cssr_after: cssrAfter,
            load_before_pct: loadBefore,
            load_after_pct: loadAfter,
            risk_after: riskAfter
        });
    });

    impactedCells.sort((a, b) => b.load_after_pct - a.load_after_pct || a.cssr_after - b.cssr_after);

    const summary = {
        total_cells: impactedCells.length,
        newly_degraded_count: newlyDegradedCount,
        high_risk_count: highRiskCount,
        medium_risk_count: mediumRiskCount,
        low_risk_count: lowRiskCount
    };

    const resultPayload = {
        multiplier: mult,
        province: prov,
        summary,
        impacted_cells: impactedCells
    };

    return {
        status: 'success',
        message: `Giả lập What-If tăng lưu lượng x${mult} tại ${prov} (dự phòng Offline khi tắt Backend)`,
        data_source: 'Fallback_Offline_Frontend',
        is_fallback: true,
        ...resultPayload,
        data: resultPayload,
        evaluated_at: new Date().toISOString()
    };
};

/**
 * Chạy kịch bản giả lập đột biến lưu lượng Lễ Tết / Sự kiện (What-If x1.5, x3.0, x5.0).
 * Gọi API: POST /api/simulation/what-if
 *
 * @param {Object} params - { multiplier = 1.5, province = 'ALL', cells = null }
 */
export const runWhatIfSimulation = async ({ multiplier = 1.5, province = 'ALL', cells = null } = {}) => {
    const parsedMultiplier = Number(multiplier);
    if (!Number.isFinite(parsedMultiplier) || parsedMultiplier < 1.0 || parsedMultiplier > 10.0) {
        const validationError = new Error(
            'Hệ số nhân lưu lượng (multiplier) không hợp lệ (chỉ chấp nhận từ 1.0 đến 10.0)'
        );
        validationError.statusCode = 400;
        throw validationError;
    }

    const normalizedProvince = String(province || 'ALL').trim().toUpperCase() || 'ALL';
    const requestBody = {
        multiplier: parsedMultiplier,
        province: normalizedProvince,
        ...(Array.isArray(cells) ? { cells } : {})
    };

    try {
        const response = await apiClient.post('/simulation/what-if', requestBody);
        return {
            ...response.data,
            is_fallback: false
        };
    } catch (error) {
        if (error.response && [400, 422].includes(error.response.status)) {
            throw error;
        }
        return buildOfflineWhatIfResponse(requestBody);
    }
};

export const simulateWhatIf = runWhatIfSimulation;

/**
 * Kiểm tra trạng thái hoạt động của máy chủ Backend
 * Gọi API: GET /api/health
 */
export const checkBackendHealth = async () => {
    const response = await apiClient.get('/health');
    return response.data;
};

export default apiClient;
