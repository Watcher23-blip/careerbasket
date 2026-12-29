"use client";

import { useState, useMemo, useRef } from "react";
import { useUserStore } from "@/store/useUserStore";
import { passero, robotoSlab } from "@/lib/fonts";
import Link from "next/link";
import {
  UserCircle, BarChart3, HelpCircle,
  IndianRupee, TrendingUp, SquareCheckBig, CheckCheck, ArrowUpRight
} from "lucide-react";
import { useRouter } from "next/navigation";
import { autoAssignAndGetId } from "@/app/actions/userWork";
import Logout from "@/components/Logout";
import SubmissionTimer from "@/components/SubmissionTimer";

export default function UserDashboard() {
  const user = useUserStore((s) => s.user);
  const router = useRouter();
  const [isAssigning, setIsAssigning] = useState(false);
  const assignLockRef = useRef(false);

  const userId = user?.id || user?._id;
  const endDate = user?.endDate;
  const loginId = user?.loginId;

  // ── ⚡ FIXED DYNAMIC METRICS PARSING DIRECTLY FROM STORE NODE ──
  // Keeps UI clean, highly synchronized, and perfectly balanced against the backend ledger keys
  const metrics = useMemo(() => {
    const submitted = user?.stats?.submittedCount ?? 0;
    const approved = user?.stats?.approvedCount ?? 0;
    const assigned = user?.stats?.assignedCount ?? 0; // Maps perfectly to backend Schema key
    const review = user?.stats?.reviewCount ?? 0;
    const rejected = user?.stats?.rejectedCount ?? 0;
    const inProgress = user?.stats?.inProgressCount ?? 0;
    const saved = user?.stats?.savedCount ?? 0; // Optional: If you want to include saved drafts in metrics, otherwise ignore this line and variable

    // ✅ FIXED TOTAL: Summing all valid database counts ensures that your ledger
    // remains completely flat when a resume transitions status (e.g. re-assigned -> submitted)
    const totalCompleted = submitted + approved + assigned + review + rejected + inProgress + saved;
    const todayCompleted = user?.stats?.todayCompletedCount ?? 0;

    // Fixed internal billing parameter matrix
    const earningsPerForm = 60;
    const totalEarnings = totalCompleted * earningsPerForm;

    return {
      total: totalCompleted,
      today: todayCompleted,
      earnings: totalEarnings
    };
  }, [user]);

  const handleQuickStart = async () => {
    if (!userId) return alert("Session expired, login again");
    if (assignLockRef.current) return;
    assignLockRef.current = true;
    setIsAssigning(true);
    try {
      const res = await autoAssignAndGetId(userId);
      if (res.success) {
        router.push(`/user/workspace/${res.resumeId}`);
      } else {
        alert(res.error);
      }
    } catch {
      alert("A system error occurred while verifying assignments.");
    } finally {
      assignLockRef.current = false;
      setIsAssigning(false);
    }
  };

  return (
    <div className={`min-h-screen pt-0 p-4 sm:p-8 lg:p-8 lg:pt-0 ${robotoSlab.className}`}>
      <div className="max-w-6xl mx-auto space-y-8 sm:space-y-12">
        <header className="min-h-16 sm:h-20 py-3 sm:py-0 flex flex-wrap items-center border-b-2 border-slate-300 justify-between gap-3 sticky top-14 lg:top-0 z-30 bg-white/95">
          <div className="flex items-center gap-4 sm:gap-6">
            <div className="flex items-center gap-3">
              <div className="text-left">
                <p className={`${passero.className} text-sm sm:text-[18px] font-bold text-violet-700 leading-none`}>
                  User ID : <span className={` ${robotoSlab.className} text-sm sm:text-[17px] font-bold text-black`}> {loginId || "N/A"}</span>
                </p>
                <p className={`${passero.className} text-xs sm:text-[15px] font-bold text-violet-700 leading-none mt-1`}>
                  Last Date : <span className={` ${robotoSlab.className} text-xs sm:text-[13px] font-bold text-black`} > {endDate ? new Date(endDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : "N/A"}</span>
                </p>
              </div>
            </div>
          </div>
          <Logout />
        </header>

        {/* --- WELCOME HEADER --- */}
        <div className="space-y-1">
          <p className="text-xs text-black/40 ml-1 sm:ml-2 mb-2 tracking-[0.3em] uppercase">Dashboard</p>
          <h1 className="text-3xl sm:text-4xl font-light text-black">
            Welcome back, <span className="font-bold">{user?.name || "User"}</span>
          </h1>
          <p className="text-sm text-black/60 mt-2 ml-1 sm:ml-2 max-w-md">
            Your workspace is Ready. Track your work, progress milestones, and earnings.
          </p>
        </div>

        {/* --- ACTION BUTTONS ROW --- */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          <button
            onClick={handleQuickStart}
            disabled={isAssigning}
            className="group relative flex cursor-pointer flex-col items-center justify-center p-6 h-20 shadow-lg rounded-[2.5rem] transition-colors bg-violet-600 text-white hover:bg-zinc-900 active:scale-95 shadow-slate-200 disabled:opacity-40"
          >
            <div className="flex justify-between w-full items-center">
              <p className="text-md font-black uppercase tracking-tighter leading-none">
                {isAssigning ? "Assigning..." : "Start Work"}
              </p>
              <ArrowUpRight size={20} className="bg-white text-violet-600 p-1 rounded-full group-hover:text-black" />
            </div>
          </button>

          <QuickAction href="/user/profile" label="Setup Profile" icon={<UserCircle size={20} />} />
          <QuickAction href="/user/reportuser" label="Check Report" icon={<BarChart3 size={20} />} />
          <QuickAction href="/user/queries" label="Queries" icon={<HelpCircle size={20} />} />
        </div>

        {/* --- PROGRESS & STATS SECTION ─── */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mt-12">
          <StatCard label="Resumes Completed Today" value={metrics.today} subLabel="Daily Productivity" variant="violet" icon={<CheckCheck size={22} />} />
          <StatCard label="Total Estimated Earnings" value={`₹ ${metrics.earnings}`} subLabel="Based on work logs" variant="green" icon={<IndianRupee size={22} />} />
          <StatCard label="Total Resumes Completed" value={metrics.total} subLabel="All time (Total Ledger Balance)" variant="red" icon={<TrendingUp size={22} />} />
          <StatCard label="Joining Bonus" value="₹ 2000" subLabel="After 500 accurate resumes" variant="orange" icon={<SquareCheckBig size={22} />} />
        </div>

        {/* ─── MILESTONE PROGRESS SECTION ─── */}
        <div className="space-y-6">
          <h2 className="text-2xl font-bold text-black">Your Progress Towards Milestones</h2>
          <p className="text-sm text-black/60">
            Keep up the great work! Here’s how close you are to reaching your next rewards.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mt-12">
          <MilestoneCircle label="Tier 1 Goal" total={metrics.total} target={300} variant="violet" />
          <MilestoneCircle label="Tier 2 Goal" total={metrics.total} target={500} variant="red" />
          <MilestoneCircle label="Tier 3 Goal" total={metrics.total} target={700} variant="yellow" />
        </div>

        <WorkJourneyGuide />

        <SubmissionTimer
          startDate={user?.startDate || user?.createdAt}
          endDate={user?.endDate}
        />

      </div>
    </div>
  );
}

/* --- REUSABLE SUB-COMPONENTS --- */

function QuickAction({ href, label, icon, isBlack = false }) {
  const blackStyle = "bg-black text-white hover:bg-white hover:text-black shadow-lg";
  const whiteStyle = "bg-white text-black hover:bg-black hover:text-white shadow-sm";

  return (
    <Link href={href} className={`flex items-center justify-between p-6 rounded-[2rem] transition-colors duration-200 group ${isBlack ? blackStyle : whiteStyle}`}>
      <span className="text-sm font-bold uppercase tracking-widest">{label}</span>
      <div className={`p-2 rounded-xl transition-colors duration-200 ${isBlack ? 'bg-white/10 group-hover:bg-black/5' : 'bg-black/5 group-hover:bg-white/10'}`}>
        {icon}
      </div>
    </Link>
  );
}

function StatCard({ label, value, subLabel, icon, variant = "violet" }) {
  const themes = {
    violet: "bg-gradient-to-br from-indigo-600 to-violet-500",
    green: "bg-gradient-to-br from-emerald-600 to-teal-500",
    red: "bg-gradient-to-br from-rose-600 to-red-500",
    orange: "bg-gradient-to-br from-orange-600 to-amber-700",
  };

  return (
    <div className={`${themes[variant]} p-6 sm:p-8 rounded-lg text-white shadow-md flex flex-col h-40 relative overflow-hidden`}>
      <div className="flex justify-between items-start relative z-10">
        <span className="text-[10px] font-black uppercase tracking-widest opacity-80 leading-tight max-w-[130px]">{label}</span>
        <div className="bg-white/20 p-3 rounded-2xl border border-white/10">{icon}</div>
      </div>
      <div className="mt-auto relative z-10">
        <h4 className={`${robotoSlab.className} text-3xl sm:text-4xl font-black leading-none tracking-tighter`}>{value}</h4>
        <p className="text-[9px] uppercase tracking-[0.2em] opacity-60 mt-2 font-bold">{subLabel}</p>
      </div>
    </div>
  );
}

function MilestoneCircle({ total, target, label, variant = "violet" }) {
  const percentage = Math.min(Math.round((total / target) * 100), 100);
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (percentage / 100) * circumference;

  const themes = {
    violet: { stroke: "stroke-indigo-600", bg: "bg-indigo-50", text: "text-indigo-600" },
    red: { stroke: "stroke-red-600", bg: "bg-red-50", text: "text-red-600" },
    yellow: { stroke: "stroke-amber-500", bg: "bg-amber-50", text: "text-amber-500" },
  };

  const theme = themes[variant];

  return (
    <div className="bg-white border-2 border-slate-200 shadow-md p-6 sm:p-8 rounded-[3rem] flex flex-col items-center justify-center text-center relative overflow-hidden">
      <div className="relative flex items-center justify-center mb-6">
        <svg className="w-40 h-40 transform -rotate-90">
          <circle cx="80" cy="80" r={radius} stroke="currentColor" strokeWidth="10" fill="transparent" className="text-slate-100" />
          <circle
            cx="80" cy="80" r={radius} stroke="currentColor" strokeWidth="10" fill="transparent"
            strokeDasharray={circumference}
            style={{ strokeDashoffset, transition: "stroke-dashoffset 1.5s ease-in-out" }}
            className={`${theme.stroke} stroke-round`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`${passero.className} text-4xl text-black`}>{percentage}%</span>
        </div>
      </div>
      <div className="space-y-1">
        <h3 className="text-[14px] font-semibold text-black">{label}</h3>
        <p className="text-[12px] font-bold text-black">{total} <span className="text-violet-600">/</span> {target}</p>
      </div>
      <div className={`mt-4 px-3 py-1 rounded-full text-[12px] font-black uppercase tracking-widest ${theme.bg} ${theme.text}`}>
        {percentage === 100 ? "Milestone Reached" : `${target - total} More To Go`}
      </div>
    </div>
  );
}

function WorkJourneyGuide() {
  const steps = [
    { number: "1", title: "Account Registered", desc: "You have successfully registered and received work access.", variant: "blue" },
    { number: "2", title: "Start Working", desc: "Begin resume work and maintain accuracy while typing.", variant: "white" },
    { number: "3", title: "Submit & Review", desc: "Submit completed resumes. Quality team will review your work.", variant: "white" },
    { number: "4", title: "Payout Released", desc: "After approval, payout will be released to your account.", variant: "green" },
  ];

  const themes = {
    blue: "bg-indigo-600 text-white",
    green: "bg-emerald-600 text-white",
    white: "bg-white text-black border-2 border-slate-100",
  };

  const numberColors = { blue: "text-white/40", green: "text-white/40", white: "text-indigo-600" };

  return (
    <div className="mt-20 space-y-8">
      <div className="space-y-1">
        <h2 className="text-2xl font-black flex items-center gap-3 text-black">Work Journey Guide</h2>
        <p className="text-xs font-bold text-slate-400 uppercase tracking-widest ml-1">Understand your complete workflow from start to payout.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        {steps.map((step, i) => (
          <div key={i} className={`${themes[step.variant]} p-8 rounded-xl h-48 flex flex-col justify-between shadow-sm transition-transform hover:-translate-y-1 duration-300`}>
            <span className={`${robotoSlab.className} text-3xl leading-none ${numberColors[step.variant]}`}>{step.number}</span>
            <div className="space-y-2">
              <h3 className="font-black text-lg leading-tight uppercase tracking-tighter">{step.title}</h3>
              <p className="text-[11px] font-medium opacity-70 leading-relaxed">{step.desc}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="bg-amber-50 border-2 border-amber-100 p-5 rounded-2xl flex items-center gap-4">
        <div className="text-xl">⚠️</div>
        <p className="text-[11px] font-black text-amber-900 uppercase tracking-widest">
          Complete minimum required resumes with accuracy to receive payout and bonus.
        </p>
      </div>
    </div>
  );
}