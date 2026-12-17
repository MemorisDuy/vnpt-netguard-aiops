import { useState } from "react";
import "./HelpGuideModal.css";

const GUIDE_TABS = [
  { id: "intro", label: "1. Tổng quan dễ hiểu" },
  { id: "steps", label: "2. Kịch bản Demo 7 bước" },
  { id: "glossary", label: "3. Từ điển A–Z (Chuyên ngành & Tiếng Anh)" },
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
              <h3>Kịch bản Thao tác &amp; Demo Chuẩn 7 Bước (Ai cũng thao tác được)</h3>
              <div className="help-steps-grid">
                <div className="help-step-card">
                  <span className="help-step-num">Bước 1 · Tổng quan</span>
                  <strong>Bản đồ 33 Cell &amp; Quạt phủ sóng 3 cánh 120°</strong>
                  <p>
                    Mở web kiểm tra góc trên hiện <b>API Live (33 / 33 Cell)</b>. Bật công tắc <b>Quạt phủ sóng</b> rồi zoom gần (<code>zoom &gt;= 14</code>) vào 1 trạm bất kỳ để thấy 3 hướng phát sóng chụm chung 1 tâm cột ăng-ten (tách rõ <i>Lõm sóng</i> vs <i>Nghẽn tải</i>).
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 2 · Cảnh báo</span>
                  <strong>Tab &quot;Ưu tiên&quot; &amp; Chuông NOC gửi Discord</strong>
                  <p>
                    Xem tab <b>Ưu tiên</b> lọc các điểm <b>P1 (Đỏ - cứu trong 2 giờ)</b>. Bấm vào <b>icon Chuông</b> góc trên phải Sidebar rồi bấm <b>Gửi cảnh báo Discord</b> để bắn ngay tin nhắn tiếng Việt chi tiết + link Google Maps sang kênh điều phối.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 3 · Chẩn đoán</span>
                  <strong>Chọn Cell lỗi &amp; Bấm &quot;⛶ Phóng lớn&quot; để dễ nhìn</strong>
                  <p>
                    Click 1 Cell đỏ bất kỳ, rồi bấm nút <b>⛶ Phóng lớn</b> ở góc trên bảng Chẩn đoán để mở màn hình 2 cột rộng rãi: bên trái xem <b>Nguyên nhân + Playbook 4 bước + Google Maps GPS</b>, bên phải xem toàn bộ biểu đồ AI.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 4 · Time-to-Breach &amp; XAI</span>
                  <strong>Đọc Đồng hồ sập mạng 12h &amp; Lý do AI dự báo</strong>
                  <p>
                    Xem thẻ <b>Time-to-Breach</b> (biết còn bao nhiêu giờ nữa thì chạm ngưỡng nguy hiểm kèm biểu đồ 12 giờ) và <b>Biểu đồ XAI</b> (giải thích chỉ số nào làm tăng rủi ro nhiều nhất, không phải AI &quot;đoán mò&quot;).
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 5 · Domino</span>
                  <strong>Kiểm tra hiệu ứng lan truyền sang trạm hàng xóm</strong>
                  <p>
                    Bật công tắc <b>Luồng Domino</b> trên bản đồ (hoặc chọn tab <b>Cụm Tầng 3</b>) để thấy các mũi tên cảnh báo nguy cơ khi 1 trạm sập làm thuê bao dồn sang làm quá tải trạm kế bên.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 6 · San tải SON</span>
                  <strong>Bật tia xanh san tải sang hàng xóm rảnh</strong>
                  <p>
                    Tại mục <b>Đề xuất San tải AI (SON - #9)</b> (ví dụ Cell <code>SIM-07-12-HCM</code>), xem bảng so sánh <b>Before / After</b> rồi bấm <b>Hiển thị tia san tải trên bản đồ</b> để thấy tia xanh ngọc nối trực tiếp sang Cell rảnh tải.
                  </p>
                </div>

                <div className="help-step-card">
                  <span className="help-step-num">Bước 7 · What-If Lễ Tết</span>
                  <strong>Diễn tập giả lập tăng tải x1.5 / x3</strong>
                  <p>
                    Trên thanh <b>Giả lập Lễ Tết</b> ở Sidebar, bấm <b>x3</b> để xem bản đồ chuyển sang chế độ diễn tập (banner cam + vòng tròn đỏ nét đứt quanh các Cell mới quá tải). Demo xong bấm <b>Quay về 1x</b>.
                  </p>
                </div>
              </div>
            </div>
          )}

          {activeTab === "glossary" && (
            <div className="help-section">
              <h3>Từ điển A–Z: Giải thích toàn bộ từ chuyên ngành &amp; từ Tiếng Anh trên App</h3>
              <table className="help-glossary-table">
                <thead>
                  <tr>
                    <th>Thuật ngữ / Từ Tiếng Anh trên Web</th>
                    <th>Ý nghĩa kỹ thuật ngắn gọn</th>
                    <th>Giải thích bình dân (Người không chuyên đọc là hiểu)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><b>eNodeB / Trạm BTS / Cell / Sector 11-12-13</b></td>
                    <td>Trạm thu phát gốc 4G và 3 vùng phát sóng định hướng</td>
                    <td><b>eNodeB/BTS</b> là 1 cây cột phát sóng ngoài đường. Trên mỗi cột gắn 3 cái ăng-ten quay về 3 hướng khác nhau (120°/hướng), mỗi hướng gọi là 1 <b>Cell (Sector 11, 12, 13)</b>.</td>
                  </tr>
                  <tr>
                    <td><b>KPI / API Live / Fallback</b></td>
                    <td>Key Performance Indicator / Dữ liệu máy chủ / Dữ liệu dự phòng</td>
                    <td><b>KPI</b> là điểm đo sức khỏe của cột sóng. <b>API Live</b> nghĩa là web đang lấy dữ liệu thật từ Database; <b>Fallback</b> là chế độ mẫu dự phòng nếu tắt máy chủ.</td>
                  </tr>
                  <tr>
                    <td><b>Vận hành (A1_rule_vh - Đỏ)</b></td>
                    <td>Vi phạm ngưỡng CSSR, Service Drop hoặc sụt Traffic đột ngột</td>
                    <td><b>Lỗi nặng ảnh hưởng trực tiếp khách hàng:</b> Người dùng đứng gần bị mất sóng, gọi không được hoặc đang gọi bị rớt giữa chừng.</td>
                  </tr>
                  <tr>
                    <td><b>Kỹ thuật (A1_rule_kt - Cam)</b></td>
                    <td>Tăng đột biến lưu lượng (Traffic Up) hoặc tụt tốc độ (Throughput)</td>
                    <td><b>Nghẽn mạng / Chậm mạng:</b> Sóng vẫn còn nhưng quá đông người dùng một lúc khiến mạng 4G xoay vòng, tải web rất chậm.</td>
                  </tr>
                  <tr>
                    <td><b>CSSR (Call Setup Success Rate)</b></td>
                    <td>Tỷ lệ thiết lập kết nối thành công (%) — chuẩn tốt &gt;= 95%</td>
                    <td><b>Tỷ lệ bấm gọi / vào mạng thành công ngay lần đầu.</b> Số này càng cao càng tốt (từ 95% trở lên là mạng khỏe).</td>
                  </tr>
                  <tr>
                    <td><b>Service Drop (Tỷ lệ rớt)</b></td>
                    <td>Service Drop All (%) — chuẩn tốt &lt;= 5%</td>
                    <td><b>Tỷ lệ đang gọi hoặc đang lướt mạng bị văng ra ngoài.</b> Số càng nhỏ càng tốt (vượt 5% là khách hàng bắt đầu phàn nàn).</td>
                  </tr>
                  <tr>
                    <td><b>Traffic (GB) &amp; Throughput</b></td>
                    <td>Tổng lưu lượng dữ liệu &amp; Tốc độ tải xuống trung bình</td>
                    <td><b>Traffic</b> là lượng data (GB) khách hàng dùng trong 1 giờ. <b>Throughput</b> là tốc độ mạng nhanh hay chậm mà người dùng cảm nhận được.</td>
                  </tr>
                  <tr>
                    <td><b>CQI (0–15) &amp; cqi_bad_ratio</b></td>
                    <td>Channel Quality Indicator — Chỉ số chất lượng sóng vô tuyến</td>
                    <td>Thang điểm chất lượng sóng từ điện thoại đo về trạm (0 là tệ nhất, 15 là nét nhất). <b>cqi_bad_ratio</b> là tỷ lệ người dùng bắt được sóng yếu.</td>
                  </tr>
                  <tr>
                    <td><b>COVERAGE_HOLE (Lõm sóng - Viền tím đứt)</b></td>
                    <td>Sóng yếu (cqi_bad_ratio &gt;= 30%) và lưu lượng thấp</td>
                    <td><b>Điểm mù / Lõm sóng vật lý:</b> Khu vực bị khuất nhà cao tầng hoặc hỏng hướng ăng-ten khiến sóng yếu, ít máy bắt được.</td>
                  </tr>
                  <tr>
                    <td><b>CONGESTION (Nghẽn tải - Viền cam)</b></td>
                    <td>Lưu lượng tăng cao (&gt;= 120%) kèm giảm tốc độ tải</td>
                    <td><b>Kẹt xe mạng:</b> Sóng vẫn tốt nhưng quá nhiều người tụ tập (khu chợ, trường học, lễ hội) làm nghẽn băng thông.</td>
                  </tr>
                  <tr>
                    <td><b>7 cờ A4 (RRC / S1 / E-RAB / Handover)</b></td>
                    <td>Các cờ lỗi gốc kéo dài 6–8 giờ trong khung 06h–22h</td>
                    <td>
                      <b>RRC (rrcincrease / rrcfailure):</b> Lỗi bước xin kết nối đầu vào 1 hướng ăng-ten.<br />
                      <b>S1 (s1signallingfailure):</b> Nghi đứt cáp hoặc mất kết nối đường truyền cả trạm.<br />
                      <b>E-RAB (erabfailure / erabrelabnormal):</b> Lỗi luồng truyền dữ liệu, hay rớt mạng giữa chừng.<br />
                      <b>Handover (hoprepfailure / hoexefailure):</b> Lỗi chuyển vùng sóng khi khách đang chạy xe qua trạm khác.
                    </td>
                  </tr>
                  <tr>
                    <td><b>Ưu tiên P1 / P2 / P3 &amp; SLA</b></td>
                    <td>Thứ tự xử lý theo thiệt hại thuê bao &amp; cam kết thời gian sửa</td>
                    <td><b>P1</b> = Cứu gấp trong <b>2 giờ</b> (ảnh hưởng nhiều người nhất); <b>P2</b> = Sửa trong <b>4 giờ</b>; <b>P3</b> = Sửa trong <b>8 giờ</b>.</td>
                  </tr>
                  <tr>
                    <td><b>Fix từ xa vs Đi hiện trường (Playbook)</b></td>
                    <td>Remote Fix vs Field Dispatch &amp; Các bước kiểm tra</td>
                    <td><b>Fix từ xa</b> là kỹ sư ngồi văn phòng chỉnh lại thông số phần mềm; <b>Đi hiện trường</b> là phải chạy xe ra tận cột sóng kiểm tra dây cáp/nguồn điện (kèm nút mở Google Maps).</td>
                  </tr>
                  <tr>
                    <td><b>Time-to-Breach (T+1h, T+3h · CRITICAL / WARNING / SAFE)</b></td>
                    <td>Dự báo thời gian sắp chạm ngưỡng suy giảm trong 1–3 giờ tới</td>
                    <td><b>Đồng hồ đếm ngược sập mạng:</b> <b>CRITICAL</b> (Nguy kịch, sắp lỗi ngay), <b>WARNING</b> (Cảnh báo sớm), <b>SAFE</b> (An toàn). Giúp sửa trước khi khách hàng kịp thấy lag.</td>
                  </tr>
                  <tr>
                    <td><b>Luồng Domino (ST_DWithin)</b></td>
                    <td>Phân tích lan truyền quá tải sang trạm hàng xóm trong bán kính gần</td>
                    <td>Giống quân cờ Domino: trạm này sập thì điện thoại khách hàng tự động nhảy sang trạm kế bên, làm trạm kế bên có nguy cơ quá tải theo.</td>
                  </tr>
                  <tr>
                    <td><b>SON (Before / After)</b></td>
                    <td>Self-Organizing Network — Tự động san tải mạng</td>
                    <td><b>Chia bớt gánh nặng thông minh:</b> AI tìm trạm hàng xóm đang rảnh tải để chuyển bớt 20–30% lưu lượng sang, giúp cả hai trạm đều khỏe lại (bảng Before = trước khi san, After = sau khi san).</td>
                  </tr>
                  <tr>
                    <td><b>XAI (Explainable AI)</b></td>
                    <td>Trí tuệ nhân tạo có khả năng giải thích lý do</td>
                    <td><b>AI biết giải thích vì sao:</b> Thay vì chỉ báo lỗi chung chung, biểu đồ XAI chỉ rõ bao nhiêu % do Tải cao, bao nhiêu % do Tụt CSSR hay Rớt mạng.</td>
                  </tr>
                  <tr>
                    <td><b>What-If (Giả lập Lễ Tết x1.5 / x3 / x5)</b></td>
                    <td>Mô phỏng kịch bản tăng đột biến lượng truy cập</td>
                    <td><b>Diễn tập phòng chống bão mạng:</b> Thử bấm x3 xem nếu tối Giao thừa lượng người dùng tăng gấp 3 lần thì những trạm nào sẽ sập để chuẩn bị xe phát sóng lưu động trước.</td>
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
