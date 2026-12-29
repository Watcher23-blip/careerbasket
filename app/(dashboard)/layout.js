import { redirect } from "next/navigation";
import { Suspense } from "react";
import Sidebar from "@/components/Sidebar";
import ClientInitializer from "@/components/ClientInitializer";
import { getServerSessionUser } from "@/lib/auth";
import ResumeInstance from "@/models/ResumeInstance"; 
import { passero } from "@/lib/fonts";
import { Loader2 } from "lucide-react";

export default function DashboardLayout({ children }) {
  return (
    <div className="flex min-h-screen bg-white text-black antialiased font-sans">
      <Suspense fallback={<DashboardSkeleton />}>
        <DashboardAsyncContent>{children}</DashboardAsyncContent>
      </Suspense>
    </div>
  );
}

async function DashboardAsyncContent({ children }) {
  const userDoc = await getServerSessionUser();
  if (!userDoc) {
    redirect('/login');
  }

  const fullUser = JSON.parse(JSON.stringify(userDoc));
  let todayCount = 0;

  // Only regular users track daily completed counts; skip this DB query for admins
  if (fullUser.role === 'user') {
    const istString = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
    const localIstDate = new Date(istString);

    const year = localIstDate.getFullYear();
    const month = localIstDate.getMonth();
    const date = localIstDate.getDate();
    const pad = (num) => String(num).padStart(2, '0');

    const formattedIstMidnight = `${year}-${pad(month + 1)}-${pad(date)}T00:00:00+05:30`;
    const startOfToday = new Date(formattedIstMidnight);

    todayCount = await ResumeInstance.countDocuments({
      userId: userDoc._id,
      status: { $in: ["submitted", "saved", "approved", "re-assigned", "review", "rejected"] },
      updatedAt: { $gte: startOfToday }
    });
  }

  const userData = {
    id: fullUser._id,
    role: fullUser.role,
    name: fullUser.name,
    email: fullUser.email,
    stats: {
      ...(fullUser.stats || {}),
      todayCompletedCount: todayCount,
    },
    kycStatus: fullUser.kycStatus || 'pending',
    bankDetailsStatus: fullUser.bankDetailsStatus || 'pending',
    endDate: fullUser.endDate || null,
    startDate: fullUser.startDate || fullUser.createdAt || null,
    isActive: fullUser.isActive || false,
    loginId: fullUser.loginId || null,
  };

  return (
    <>
      <ClientInitializer user={userData} />
      <Sidebar initialUser={userData} />

      <main className="flex-1 ml-0 lg:ml-64 pt-14 lg:pt-0 flex flex-col min-w-0 overflow-x-hidden">
        <div className="w-full">{children}</div>
      </main>
    </>
  );
} // 👈 FIXED: Closed out the DashboardAsyncContent function context properly

// ✅ FIXED: Extracted Skeleton layout component safely into its own global block scope
function DashboardSkeleton() {
  return (
    <div className="flex flex-col items-center justify-center w-screen h-screen bg-white gap-4 text-black">
      <Loader2 className="animate-spin text-neutral-800" size={36} />
      <span className={`${passero.className} text-xs uppercase tracking-[0.4em] text-neutral-400`}>
        Initializing Workspace Node...
      </span>
    </div>
  );
}