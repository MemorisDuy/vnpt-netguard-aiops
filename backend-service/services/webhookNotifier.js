
// ==============================================================================
// SERVICE: GỬI CẢNH BÁO QUA DISCORD WEBHOOK VÀ VIBER BOT
// Đề tài N3.2: Hệ thống dự báo khu vực có nguy cơ suy giảm chất lượng mạng
// Phụ trách phát triển: Võ Anh Thao (MSSV: 054205001770) - Backend Developer
// Tính năng #5a - Auto-Scan & Notification Adapter
// ==============================================================================

/**
 * HÀM HỖ TRỢ 1: XÂY DỰNG DISCORD EMBED
 * Chuẩn hóa nội dung cảnh báo trước khi gửi đến nhóm vận hành.
 */
const PROVINCE_NAMES = {
    HCM: 'TP. Hồ Chí Minh',
    CTO: 'Cần Thơ',
    BTE: 'Bến Tre',
    AGG: 'An Giang',
    ALL: 'Toàn mạng VNPT Miền Nam'
};

const buildDiscordEmbed = (alert) => {
    const tier = String(alert.priority_tier || 'P1').toUpperCase();
    const sev = String(alert.severity || 'CRITICAL').toUpperCase();
    const score = alert.priority_score !== undefined && alert.priority_score !== null
        ? Number(alert.priority_score).toFixed(1)
        : 'N/A';

    const provCode = String(alert.province_code || '').toUpperCase();
    const provFull = PROVINCE_NAMES[provCode] || (provCode || 'Mạng 4G LTE VNPT');

    const hasCoords = Number.isFinite(Number(alert.latitude)) && Number.isFinite(Number(alert.longitude));
    const mapsUrl = alert.google_maps_url || (hasCoords
        ? `https://www.google.com/maps/dir/?api=1&destination=${alert.latitude},${alert.longitude}`
        : null);

    const deptRaw = String(alert.department || '');
    const isOps = deptRaw.toLowerCase().includes('vận hành') || deptRaw.toLowerCase().includes('vh');
    const deptFriendly = deptRaw || 'Phòng Vận hành / Kỹ thuật';

    const plainSituation = alert.message
        || `Trạm phát sóng **${alert.node_name || alert.cell_name}** tại **${provFull}** đang bị suy giảm chất lượng mạng (nghẽn lưu lượng hoặc rớt kết nối). Khách hàng đứng gần khu vực này có thể vào mạng chậm hoặc bị rớt cuộc gọi.`;

    const stepGuide = alert.diagnosis || (isOps
        ? '1️⃣ **Nhân viên Vận hành (ngồi tại trung tâm):** Kiểm tra lại cấu hình phần mềm & phân bổ tải từ xa qua hệ thống quản trị (dự kiến ~30 phút).\n2️⃣ **Tổng đài viên:** Nếu khách hàng khu vực này gọi báo mạng yếu/rớt cuộc gọi, ghi nhận hỗ trợ và báo đội kỹ thuật đang xử lý ưu tiên trong **2 giờ tới**.'
        : '1️⃣ **Kỹ thuật viên Hiện trường:** Chuẩn bị thiết bị đo kiểm, di chuyển ra tận cột phát sóng (theo link bản đồ bên dưới) để kiểm tra phần cứng, ăng-ten và nguồn điện.\n2️⃣ **Tổng đài viên:** Nếu có khách hàng khu vực này phản ánh mất sóng/mạng chậm, thông báo trạm đang được đội kỹ thuật ưu tiên khắc phục trong **2 giờ tới**.');

    const fields = [
        {
            name: '📍 Địa điểm xảy ra sự cố',
            value: `**${provFull}**\nTrạm/Điểm phát: \`${alert.cell_name}\`${alert.node_name ? ` (Trạm ${alert.node_name})` : ''}`,
            inline: true
        },
        {
            name: '⏱️ Mức độ khẩn cấp',
            value: `**Khẩn cấp (${tier})**\nĐiểm ảnh hưởng: **${score}/100**\nThời hạn xử lý tối đa: **2 giờ**`,
            inline: true
        },
        {
            name: '👥 Bộ phận tiếp nhận',
            value: deptFriendly,
            inline: true
        },
        {
            name: '🛠️ Hướng dẫn xử lý chi tiết (dành cho Điều phối & Tổng đài)',
            value: stepGuide,
            inline: false
        }
    ];

    if (mapsUrl) {
        fields.push({
            name: '🗺️ Bản đồ chỉ đường tới tận trạm phát sóng',
            value: `[📍 Bấm vào đây để mở Google Maps dẫn đường tới trạm](${mapsUrl})\n*(Tọa độ GPS: \`${alert.latitude}, ${alert.longitude}\`)*`,
            inline: false
        });
    }

    if (Array.isArray(alert.cells) && alert.cells.length > 0) {
        const listText = alert.cells
            .slice(0, 5)
            .map((c, i) => {
                const pName = PROVINCE_NAMES[String(c.province_code || '').toUpperCase()] || c.province_code || 'VNPT';
                return `${i + 1}. \`${c.cell_name}\` (**${pName}**) — Mức ảnh hưởng: **${c.priority_score ?? 'N/A'}/100**`;
            })
            .join('\n');
        fields.push({
            name: `📋 Các điểm nóng khác đang cần xử lý gấp (Tổng ${alert.critical_count || alert.cells.length} điểm)`,
            value: listText,
            inline: false
        });
    }

    return {
        title: `🚨 CẢNH BÁO SỰ CỐ MẠNG KHẨN CẤP — ${provFull.toUpperCase()}`,
        description: plainSituation,
        color: 0xff3b5c,
        fields,
        footer: {
            text: 'Hệ thống Giám sát Mạng VNPT NetGuard · Thông báo tự động gửi đội Điều phối & Tổng đài'
        },
        timestamp: new Date().toISOString()
    };
};

/**
 * HÀM XỬ LÝ 1: GỬI CẢNH BÁO DISCORD
 *
 * - dryRun = true: Chỉ tạo nội dung để kiểm thử.
 * - Không có Webhook URL: Bỏ qua việc gửi.
 * - Không trả URL bí mật trong API Response.
 */
const sendDiscordAlert = async (alert, dryRun = true) => {
    const payload = {
        embeds: [buildDiscordEmbed(alert)],
        allowed_mentions: { parse: [] }
    };

    // Chế độ kiểm thử an toàn, không gọi Discord thật
    if (dryRun) {
        return {
            channel: 'DISCORD',
            status: 'DRY_RUN',
            sent: false,
            payload
        };
    }

    const webhookUrl = process.env.DISCORD_WEBHOOK_URL;

    // Không gửi nếu môi trường chưa cấu hình Webhook
    if (!webhookUrl) {
        return {
            channel: 'DISCORD',
            status: 'SKIPPED_NO_WEBHOOK',
            sent: false
        };
    }

    try {
        const response = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(5000)
        });

        if (!response.ok) {
            return {
                channel: 'DISCORD',
                status: 'FAILED',
                sent: false,
                http_status: response.status
            };
        }

        return {
            channel: 'DISCORD',
            status: 'SENT',
            sent: true
        };

    } catch (error) {
        return {
            channel: 'DISCORD',
            status: 'FAILED',
            sent: false,
            message: 'Không thể gửi cảnh báo Discord'
        };
    }
};

/**
 * HÀM XỬ LÝ 2: ADAPTER CHỜ VIBER BOT
 * Giữ sẵn cổng tích hợp cho giai đoạn triển khai tiếp theo.
 * Chưa thực hiện gửi tin nhắn Viber thật.
 */
const sendViberAlert = async (alert, dryRun = true) => {
    return {
        channel: 'VIBER',
        status: dryRun
            ? 'DRY_RUN'
            : 'NOT_IMPLEMENTED',
        sent: false
    };
};

module.exports = {
    buildDiscordEmbed,
    sendDiscordAlert,
    sendViberAlert
};
