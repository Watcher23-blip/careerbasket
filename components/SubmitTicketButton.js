"use client";

import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

export default function SubmitTicketButton() {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className="px-10 sm:px-14 py-4 bg-violet-600 text-white rounded-2xl font-bold text-[10px] tracking-[0.2em] hover:bg-violet-700 transition-colors shadow-xl shadow-violet-100 uppercase active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 cursor-pointer"
    >
      {pending ? (
        <>
          <Loader2 size={14} className="animate-spin" />
          Opening...
        </>
      ) : (
        "Open Ticket"
      )}
    </button>
  );
}
