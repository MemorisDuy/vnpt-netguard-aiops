// ==============================================================================
// COMPONENT: HIỆU ỨNG GIAO DIỆN CYBER-NOC (CHỈ TRANG TRÍ, KHÔNG ĐỘNG TỚI DỮ LIỆU)
// - BootSequence: màn hình khởi động kiểu terminal khi mở ứng dụng.
// - MatrixRain: mưa ký tự nhị phân/hex mờ phía sau thanh tiêu đề.
// - LiveFeedTicker: dòng log mạng chạy liên tục ở dải telemetry.
// ==============================================================================

import { useEffect, useRef, useState } from "react";
import "./CyberFx.css";

const BOOT_LINES = [
  "[ OK ] Khoi dong loi VNPT NetGuard AIOps v2 ...",
  "[ OK ] Ket noi CSDL PostgreSQL 15 + PostGIS 3.4 (cong 5432)",
  "[ OK ] Nap mo hinh kep XGBoost A1 + PyTorch LSTM A4 (cong 8000)",
  "[ OK ] Mo cong API Gateway Express (cong 5000) - Timeout 3s + Fallback",
  "[ OK ] Dong bo 33 Cell / 11 tram eNodeB tai 4 tinh mien Nam",
  "[ OK ] Kich hoat lop quat phu song 3 canh va lop chu quyen Viet Nam",
  "[ >> ] Trung tam giam sat NOC san sang.",
];

export function BootSequence() {
  const [visibleCount, setVisibleCount] = useState(0);
  const [done, setDone] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const timers = [];
    BOOT_LINES.forEach((_, i) => {
      timers.push(setTimeout(() => setVisibleCount(i + 1), 260 * (i + 1)));
    });
    timers.push(setTimeout(() => setFading(true), 260 * BOOT_LINES.length + 500));
    timers.push(setTimeout(() => setDone(true), 260 * BOOT_LINES.length + 1100));
    return () => timers.forEach(clearTimeout);
  }, []);

  if (done) return null;

  const skip = () => {
    setFading(true);
    setTimeout(() => setDone(true), 350);
  };

  return (
    <div
      className={`boot-overlay ${fading ? "boot-fading" : ""}`}
      onClick={skip}
      role="presentation"
    >
      <div className="boot-terminal">
        <div className="boot-title">
          <span className="boot-dot boot-dot-red" />
          <span className="boot-dot boot-dot-yellow" />
          <span className="boot-dot boot-dot-green" />
          <span className="boot-title-text">root@netguard-noc:~# ./start_monitoring.sh</span>
        </div>
        <div className="boot-body">
          {BOOT_LINES.slice(0, visibleCount).map((line) => (
            <div key={line} className="boot-line">
              {line}
            </div>
          ))}
          <span className="boot-cursor">_</span>
        </div>
        <div className="boot-skip">Nhan vao bat ky dau de bo qua</div>
      </div>
    </div>
  );
}

export function MatrixRain() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const glyphs = "01ABCDEF0123456789<>/\\[]{}#$%";
    const fontSize = 13;
    let columns = 0;
    let drops = [];
    let timer = null;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      canvas.width = parent.clientWidth;
      canvas.height = parent.clientHeight;
      columns = Math.ceil(canvas.width / fontSize);
      drops = Array.from({ length: columns }, () => Math.random() * -20);
    };

    const draw = () => {
      ctx.fillStyle = "rgba(4, 10, 20, 0.16)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = `${fontSize}px Consolas, monospace`;
      for (let i = 0; i < columns; i += 1) {
        const char = glyphs[Math.floor(Math.random() * glyphs.length)];
        const x = i * fontSize;
        const y = drops[i] * fontSize;
        ctx.fillStyle = Math.random() > 0.96 ? "#d1fae5" : "#00e5a0";
        ctx.fillText(char, x, y);
        if (y > canvas.height && Math.random() > 0.965) drops[i] = 0;
        drops[i] += 0.55;
      }
    };

    resize();
    timer = setInterval(draw, 70);
    window.addEventListener("resize", resize);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="matrix-rain-canvas" aria-hidden="true" />;
}

const FEED_POOL = [
  "ICMP echo -> 10.12.0.1 time=11ms TTL=62",
  "S1-MME handshake eNodeB-CTO-032 OK",
  "PostGIS ST_DWithin(33 cells, r=3000m) 14ms",
  "XGBoost A1 inference batch=33 latency=38ms",
  "LSTM A4 window=12h tensor=1x12x26 OK",
  "Telemetry CQI 0..15 sync -> cell_kpi_history",
  "GeoJSON sectors 120deg x3 render OK",
  "RRC setup success sampling window 60m",
  "Heartbeat backend:5000 /api/health 200",
  "Priority ranking P1/P2/P3 refreshed",
  "Fallback_VNPT_Rule_Engine standby",
  "AI Gateway timeout guard 3000ms armed",
];

export function LiveFeedTicker() {
  const [index, setIndex] = useState(0);
  const [stamp, setStamp] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => {
      setIndex((v) => (v + 1) % FEED_POOL.length);
      setStamp(new Date());
    }, 1700);
    return () => clearInterval(t);
  }, []);

  const hh = String(stamp.getHours()).padStart(2, "0");
  const mm = String(stamp.getMinutes()).padStart(2, "0");
  const ss = String(stamp.getSeconds()).padStart(2, "0");

  return (
    <span className="live-feed-ticker">
      <span className="live-feed-tag">LIVE</span>
      <span className="live-feed-time">{`${hh}:${mm}:${ss}`}</span>
      <span key={index} className="live-feed-line">
        {FEED_POOL[index]}
      </span>
    </span>
  );
}
