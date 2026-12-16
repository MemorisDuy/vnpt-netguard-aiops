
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
const buildDiscordEmbed = (alert) => ({
    title: 'VNPT NetGuard - Canh bao mang',
    description: `Cell: ${alert.cell_name}`,
    color: 0xff3b5c,
    fields: [
        {
            name: 'Mức ưu tiên',
            value: String(alert.priority_tier || 'N/A'),
            inline: true
        },
        {
            name: 'Mức cảnh báo',
            value: String(alert.severity || 'N/A'),
            inline: true
        },
        {
            name: 'Điểm ưu tiên',
            value: String(alert.priority_score ?? 'N/A'),
            inline: true
        }
    ],
    timestamp: new Date().toISOString()
});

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
