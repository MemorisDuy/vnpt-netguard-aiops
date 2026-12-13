import { useState } from "react";
import "./HelpGuideModal.css";

const GUIDE_TABS = [
  { id: "intro", label: "1. Giới thiệu tổng quan" },
  { id: "steps", label: "2. Cách thao tác 4 bước" },
  { id: "glossary", label: "3. Giải thích thuật ngữ (Dễ hiểu)" },
];

export default function HelpGuideModal({ isOpen, onClose }) {
  const [activeTab, setActiveTab] = useState("intro");

  if (!isOpen) return null;

  return (
    <div className="help-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="help-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="help-modal-header">
          <div>
            <h2>Hướng dẫn sử dụng &amp; Giải thích Hệ thống VNPT NetGuard AIOps</h2>
            <p>
              Tài liệu tóm tắt giúp người mới vận hành, kỹ sư phần mềm và người chấm điểm nắm ngay nghiệp vụ 4G LTE trong 1 phút.
            </p>
          </div>
          <button type="button" className="help-close-btn" onClick={onClose} aria-label="Đóng hướng dẫn">
            Đóng
          </button>
        </div>

        <div className="help-modal-tabs">
          {GUIDE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`help-tab-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="help-modal-body">
          {activeTab === "intro" && (
            <div className="help-section">
              <div className="help-highlight-box">
                <strong>VNPT NetGuard AIOps là gì?</strong>
                <p>
                  Là trung tâm giám sát bản đồ số (Web GIS) kết hợp Trí tuệ nhân tạo (AI) giúp phát hiện sớm các trạm phát sóng 4G bị yếu sóng hoặc quá tải tại 4 tỉnh phía Nam (TP.HCM, Cần Thơ, Bến Tre, An Giang), chỉ ra nguyên nhân và gợi ý cách xử lý theo mức độ khẩn cấp.
                </p>
              </div>

              <h3>Mô hình thực tế: 1 Trạm eNodeB gồm 3 Cell (3 hướng phát sóng)</h3>
              <ul className="help-list">
                <li>
                  <strong>1 Trạm phát sóng (eNodeB / BTS):</strong> Cột ăng-ten ngoài thực tế, gắn 3 bộ phát hướng về 3 phía cách nhau <code>120°</code> (gọi là <strong>Sector 11, 12, 13</strong>).
                </li>
                <li>
                  <strong>Tầng 1 (Phát hiện tức thời - XGBoost):</strong> Kiểm tra 5 chỉ số mạng mỗi giờ để tách ngay 2 nhóm lỗi: <strong>Phòng Vận hành</strong> (rớt cuộc gọi/mất sóng) và <strong>Phòng Kỹ thuật</strong> (nghẽn tải/chậm mạng).
                </li>
                <li>
                  <strong>Tầng 2 (Dự báo chuỗi 12 giờ - PyTorch LSTM):</strong> Học chuỗi 12 giờ liên tiếp để dự báo sớm nguyên nhân gốc (<code>RRC / S1 / E-RAB</code>) và ước lượng thời gian sắp chạm ngưỡng sập (<code>Time-to-Breach</code>).
                </li>
                <li>
                  <strong>Tầng 3 (Khoanh vùng bản đồ PostGIS &amp; Điều phối NOC):</strong> Gom các trạm lỗi gần nhau thành vùng cảnh báo, chấm điểm ưu tiên cứu hỏa <code>P1/P2/P3</code> và chỉ đường GPS tới trạm.
                </li>
              </ul>
            </div>
          )}

          {activeTab === "steps" && (
            <div className="help-section">
              <h3>Quy trình thao tác chuẩn cho người mới sử dụng</h3>
              <div className="help-steps-grid">
                <div className="help-step-card">
                  <span className="help-step-num">Bước 1</span>
                  <strong>Nhìn tổng quan bản đồ &amp; Lọc điểm nóng</strong>
                  <p>
                    Ở thanh bên trái, giữ bộ lọc <b>Tất cả</b> hoặc bấm <b>Vận hành</b> (chấm Đỏ - mất sóng/rớt mạng) / <b>Kỹ thuật</b> (chấm Cam - quá tải). Có thể chọn riêng 1 tỉnh ở ô lọc trên cùng.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 2</span>
                  <strong>Chọn trạm cần cứu gấp nhất ở Tab &quot;Ưu tiên&quot;</strong>
                  <p>
                    Bấm tab <b>Ưu tiên</b>, lọc <b>P1</b> (khẩn cấp SLA 2 giờ) rồi click vào dòng Cell đầu tiên, hoặc click thẳng vào một <b>chấm Đỏ/Cam</b> trên bản đồ.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 3</span>
                  <strong>Phóng to xem Quạt sóng 3 cánh &amp; Panel Chẩn đoán</strong>
                  <p>
                    Lăn chuột phóng to tới <b>zoom &gt;= 14</b> để thấy 3 cánh quạt 120° quanh cột trạm (tách <i>Lõm sóng</i> vs <i>Nghẽn tải</i>). Đọc ngay <b>Panel Chẩn đoán</b> bên trái để biết lỗi 1 hướng hay đứt truyền dẫn cả trạm.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 4</span>
                  <strong>Chạy &quot;Dự báo AI&quot; &amp; Kiểm tra hướng dẫn xử lý</strong>
                  <p>
                    Bấm nút <b>Dự báo AI</b> trên thẻ Cell để gọi mô hình XGBoost + LSTM xác nhận xác suất rủi ro (%), xem khuyến nghị <b>Đi hiện trường</b> hay <b>Fix từ xa</b>.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "glossary" && (
            <div className="help-section">
              <h3>Từ điển đối chiếu: Chuyên môn VNPT &amp; Giải thích đời thường</h3>
              <table className="help-glossary-table">
                <thead>
                  <tr>
                    <th>Thuật ngữ / Ký hiệu trên App</th>
                    <th>Ý nghĩa chuyên môn viễn thông</th>
                    <th>Giải thích dễ hiểu cho người mới</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><b>Vận hành (A1_rule_vh - Đỏ)</b></td>
                    <td>Vi phạm ngưỡng CSSR hoặc Service Drop All theo lưu lượng</td>
                    <td><b>Lỗi nghiêm trọng trực tiếp tới người dùng:</b> Gọi không được, rớt cuộc gọi, mất sóng 4G.</td>
                  </tr>
                  <tr>
                    <td><b>Kỹ thuật (A1_rule_kt - Cam)</b></td>
                    <td>Tăng đột biến Traffic (%) kèm suy giảm Throughput (%)</td>
                    <td><b>Quá tải / nghẽn mạng:</b> Nhiều người dùng cùng lúc làm mạng 4G bị chậm, xoay vòng.</td>
                  </tr>
                  <tr>
                    <td><b>CSSR &amp; Service Drop</b></td>
                    <td>Call Setup Success Rate (%) &amp; Tỷ lệ rớt kết nối (%)</td>
                    <td><b>CSSR</b> càng cao càng tốt (chuẩn &gt;= 95%). <b>Drop</b> càng thấp càng tốt (chuẩn &lt;= 5%).</td>
                  </tr>
                  <tr>
                    <td><b>COVERAGE_HOLE (Viền tím đứt)</b></td>
                    <td>cqi_bad_ratio &gt;= 30% và lưu lượng thấp (&lt; 80%)</td>
                    <td><b>Lõm sóng vật lý:</b> Khu vực bị khuất nhà cao tầng/cây cối hoặc ăng-ten hỏng, ít người bắt được sóng.</td>
                  </tr>
                  <tr>
                    <td><b>CONGESTION (Viền cam)</b></td>
                    <td>Lưu lượng &gt;= 120% và tốc độ tải xuống suy giảm</td>
                    <td><b>Nghẽn tải:</b> Sóng vẫn mạnh nhưng quá đông người dùng một chỗ (khu chợ, trường học, sự kiện).</td>
                  </tr>
                  <tr>
                    <td><b>RRC / S1 / E-RAB</b></td>
                    <td>3 nhóm cờ nguyên nhân gốc Tầng 2 (A4)</td>
                    <td>
                      <b>RRC:</b> Hỏng sóng/ăng-ten tại 1 hướng.<br />
                      <b>S1:</b> Nghi đứt cáp/mất nguồn cả trạm (cả 3 hướng lỗi).<br />
                      <b>E-RAB:</b> Nghẽn kết nối, ưu tiên chỉnh cấu hình từ xa.
                    </td>
                  </tr>
                  <tr>
                    <td><b>Ưu tiên P1 / P2 / P3</b></td>
                    <td>Xếp hạng theo lượng thuê bao &amp; VIP bị ảnh hưởng (SLA 2h/4h/8h)</td>
                    <td><b>Thứ tự đi sửa:</b> P1 sửa gấp trong 2 giờ, P2 trong 4 giờ, P3 trong 8 giờ.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="help-modal-footer">
          <span className="help-footer-note">
            Mẹo: Bạn có thể mở lại bảng này bất kỳ lúc nào bằng nút <b>&quot;Hướng dẫn sử dụng&quot;</b> ở góc trên bên phải.
          </span>
          <button type="button" className="help-confirm-btn" onClick={onClose}>
            Đã hiểu, bắt đầu giám sát
          </button>
        </div>
      </div>
    </div>
  );
}
