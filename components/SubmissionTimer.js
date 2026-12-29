"use client";

import { useState, useEffect } from "react";
import { Clock } from "lucide-react";
import { passero } from "@/lib/fonts";

export default function SubmissionTimer({ startDate, endDate }) {
  const [timeLeft, setTimeLeft] = useState({ d: "00", h: "00", m: "00", s: "00" });
  const [timeProgress, setTimeProgress] = useState(0);

  useEffect(() => {
    if (!startDate || !endDate) return;

    const start = new Date(startDate).getTime();
    const end = new Date(endDate).getTime();
    if (isNaN(start) || isNaN(end) || end <= start) return;

    const tick = () => {
      const now = Date.now();
      const total = end - start;
      const remaining = end - now;

      const elapsed = now - start;
      const currentProgress = Math.min(Math.max((elapsed / total) * 100, 0), 100);
      setTimeProgress(currentProgress);

      if (remaining <= 0) {
        setTimeLeft({ d: "00", h: "00", m: "00", s: "00" });
        return;
      }

      const d = Math.floor(remaining / (1000 * 60 * 60 * 24));
      const h = Math.floor((remaining % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const m = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
      const s = Math.floor((remaining % (1000 * 60)) / 1000);

      setTimeLeft({
        d: String(d).padStart(2, "0"),
        h: String(h).padStart(2, "0"),
        m: String(m).padStart(2, "0"),
        s: String(s).padStart(2, "0"),
      });
    };

    const initId = window.setTimeout(tick, 0);
    const timerId = window.setInterval(tick, 1000);

    return () => {
      window.clearTimeout(initId);
      window.clearInterval(timerId);
    };
  }, [startDate, endDate]);

  return (
    <div className="bg-white border-2 border-slate-100 p-8 rounded-4xl shadow-sm space-y-8 mt-12">
      <div className="flex items-center gap-4">
        <div className="bg-orange-500 p-3 rounded-2xl text-white shadow-lg shadow-orange-100">
          <Clock size={24} />
        </div>
        <div>
          <h2 className="text-xl font-black text-black leading-none">Submission Timer</h2>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
            Target: 300 - 700 Resumes
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Days", val: timeLeft.d, color: "text-rose-600 bg-rose-50 border-rose-100" },
          { label: "Hours", val: timeLeft.h, color: "text-slate-600 bg-slate-50 border-slate-100" },
          { label: "Minutes", val: timeLeft.m, color: "text-slate-600 bg-slate-50 border-slate-100" },
          { label: "Seconds", val: timeLeft.s, color: "text-slate-600 bg-slate-50 border-slate-100" },
        ].map((box) => (
          <div key={box.label} className={`${box.color} py-6 rounded-3xl flex flex-col items-center border-2`}>
            <span className={`${passero.className} text-5xl font-black`}>{box.val}</span>
            <span className="text-[10px] font-black uppercase opacity-60 tracking-widest">{box.label}</span>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex justify-between items-end px-1">
          <span className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em]">Time Progress</span>
          <span className="text-[11px] font-black text-black">{Math.round(timeProgress)}%</span>
        </div>
        <div className="h-4 w-full bg-slate-100 rounded-4xl overflow-hidden border border-slate-50">
          <div
            className="h-full bg-orange-500 origin-left transition-transform duration-1000 ease-linear shadow-[0_0_15px_rgba(249,115,22,0.3)]"
            style={{ transform: `scaleX(${timeProgress / 100})` }}
          />
        </div>
      </div>
    </div>
  );
}
