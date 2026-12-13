import { useEffect, useState } from "react";
import "./CyberFx.css";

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
