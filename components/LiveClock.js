"use client";

import { useState, useEffect } from "react";

export default function LiveClock({
  className = "",
  hour12 = true,
  fallback = "--:--:--",
}) {
  const [currentTime, setCurrentTime] = useState("");

  useEffect(() => {
    const formatTime = () =>
      new Date().toLocaleTimeString("en-IN", { hour12 });
    const initId = window.setTimeout(() => setCurrentTime(formatTime()), 0);
    const timer = window.setInterval(() => setCurrentTime(formatTime()), 1000);
    return () => {
      window.clearTimeout(initId);
      window.clearInterval(timer);
    };
  }, [hour12]);

  return <span className={className}>{currentTime || fallback}</span>;
}
