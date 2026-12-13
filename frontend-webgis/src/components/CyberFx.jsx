import { useEffect, useRef, useState } from "react";
import "./CyberFx.css";

export function MatrixRain() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    const glyphs = "01ABCDEF0123456789";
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
      drops = Array.from({ length: columns }, () => Math.random() * -15);
    };

    const draw = () => {
      ctx.fillStyle = "rgba(4, 12, 26, 0.22)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = `${fontSize}px Consolas, monospace`;
      for (let i = 0; i < columns; i += 2) {
        const char = glyphs[Math.floor(Math.random() * glyphs.length)];
        const x = i * fontSize;
        const y = drops[i] * fontSize;
        ctx.fillStyle = "#00e5a0";
        ctx.fillText(char, x, y);
        if (y > canvas.height && Math.random() > 0.96) drops[i] = 0;
        drops[i] += 0.5;
      }
    };

    resize();
    timer = setInterval(draw, 85);
    window.addEventListener("resize", resize);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="matrix-rain-canvas" aria-hidden="true" />;
}

export function LiveClockBadge() {
  const [stamp, setStamp] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setStamp(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const hh = String(stamp.getHours()).padStart(2, "0");
  const mm = String(stamp.getMinutes()).padStart(2, "0");
  const ss = String(stamp.getSeconds()).padStart(2, "0");

  return (
    <span className="live-feed-ticker">
      <span className="live-feed-tag">LIVE</span>
      <span className="live-feed-time">{`${hh}:${mm}:${ss}`}</span>
      <span className="live-feed-line">NOC MONITORING ACTIVE</span>
    </span>
  );
}
