"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import { getKycRequestsPaginated, updateComplianceStatus } from "@/app/actions/admin";
import { X, CheckCheck, Landmark, ShieldCheck, Search, Loader2, UserCheck, SquareArrowRightEnter, Undo2, CloudDownload, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { Toaster, toast } from "sonner";
import { robotoSlab } from "@/lib/fonts";
import GlobalSkeleton from "@/components/GlobalSkeleton";

const PAGE_SIZE = 20;

export default function KycReviewPage() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewTab, setViewTab] = useState("pending");
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [modal, setModal] = useState({ show: false, type: null, data: null, reqId: null, previewUrl: null });
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);
  const actionLockRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setCurrentPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  const loadRequests = useCallback(async () => {
    const res = await getKycRequestsPaginated({
      page: currentPage,
      limit: PAGE_SIZE,
      tab: viewTab,
      search: debouncedSearch,
    });
    if (res.success) {
      setRequests(res.data);
      setTotalPages(res.totalPages || 1);
    }
    setLoading(false);
  }, [currentPage, viewTab, debouncedSearch]);

  useEffect(() => {
    let cancelled = false;
    getKycRequestsPaginated({
      page: currentPage,
      limit: PAGE_SIZE,
      tab: viewTab,
      search: debouncedSearch,
    })
      .then((res) => {
        if (!cancelled && res.success) {
          setRequests(res.data);
          setTotalPages(res.totalPages || 1);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [currentPage, viewTab, debouncedSearch]);

  const handleAction = async (status) => {
    if (actionLockRef.current || isSubmittingAction) return;
    actionLockRef.current = true;
    setIsSubmittingAction(true);
    try {
      const { reqId, type } = modal;
      const res = await updateComplianceStatus(reqId, type, status);
      if (res.success) {
        toast.success(`SYSTEM: ${type.toUpperCase()} set to ${status.toUpperCase()}`);
        setModal({ show: false, type: null, data: null, reqId: null, previewUrl: null });
        loadRequests();
      } else {
        toast.error(res.error);
      }
    } finally {
      actionLockRef.current = false;
      setIsSubmittingAction(false);
    }
  };

  const isImageFile = (url) => {
    if (!url) return false;
    return url.match(/\.(jpeg|jpg|gif|png|webp)/i) != null || url.includes("image/upload");
  };

  if (loading && requests.length === 0) return <GlobalSkeleton type="table" count={6} />;

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 md:p-10 bg-white min-h-screen text-black">
      <Toaster position="top-center" richColors />

      {/* --- INTEGRATED HEADER & CONTROL BAR --- */}
      <div className="flex flex-col xl:flex-row justify-between items-center mb-10 sm:mb-16 gap-6 sm:gap-8 border-b border-slate-100 shadow-md p-6 sm:p-8 rounded pb-8 sm:pb-10">
        <div className="flex items-center gap-4 sm:gap-6">
          <div className="w-14 h-14 sm:w-20 sm:h-20 bg-black rounded-2xl flex items-center justify-center text-white shrink-0">
            <UserCheck size={32} />
          </div>
          <div>
            <h1 className={`${robotoSlab.className} text-3xl sm:text-5xl lg:text-6xl mb-1 sm:mb-2`}>KYC <span className="text-violet-600 text-2xl sm:text-4xl lg:text-5xl">Review</span> </h1>
            <p className="text-[12px] font-semibold text-black/80 sm:ml-2">Approve and Reject KYC Requests</p>
          </div>
        </div>

        <div className="flex flex-col md:flex-row items-center gap-4 w-full xl:w-auto">
          <div className="relative w-full md:w-72">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300" size={14} />
            <input
              placeholder="SEARCH USER..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 border border-slate-100 rounded-xl pl-12 pr-4 py-3 text-[10px] font-bold uppercase outline-none focus:border-violet-600 transition-all"
            />
          </div>

          <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
            {["pending", "verified"].map((tab) => (
              <button
                key={tab}
                onClick={() => { setViewTab(tab); setCurrentPage(1); }}
                className={`px-8 py-2.5 rounded-lg text-[9px] font-black uppercase tracking-[0.2em] transition-all ${viewTab === tab ? 'bg-white text-black shadow-sm border border-slate-200' : 'text-slate-400 hover:text-black'}`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* --- REFINED TABLE --- */}
      <div className="space-y-4">
        {requests.length === 0 ? (
          <div className="py-20 text-center border-2 border-dashed border-slate-100">
            <p className="text-black font-black uppercase tracking-widest text-md ">No matching records found in database.</p>
          </div>
        ) : (
          requests.map((req, index) => (
            <div key={req._id} className="group bg-white border border-slate-200 shadow-sm rounded-md p-4 sm:p-6 flex flex-wrap md:flex-nowrap items-center justify-between gap-4 sm:gap-6 transition-colors">
              <div className="flex items-center gap-8 flex-1">
                <span className="text-lg font-black text-slate-900 w-6  group-hover:text-violet-600">{(currentPage - 1) * PAGE_SIZE + index + 1}</span>
                <div className="flex items-center gap-5">
                  <div className="w-12 h-12 bg-slate-50 rounded-xl flex items-center justify-center text-slate-400 group-hover:bg-violet-600 group-hover:text-white transition-colors">
                    <UserCheck size={20} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-tight">{req.userId?.name}</h3>
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-tighter">ID: {req.userId?.loginId}</p>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setModal({ show: true, type: 'kyc', data: req.documents, reqId: req._id, previewUrl: req.documents?.idProof?.fileUrl })}
                  className={`px-6 py-3 rounded-full text-[12px] cursor-pointer font-black uppercase tracking-widest border transition-all flex items-center gap-2 ${req.documents?.status === 'verified' ? 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-800 hover:text-white' : 'bg-white text-black border-slate-100 hover:bg-black hover:text-white'}`}
                >
                  <ShieldCheck size={14} /> KYC {req.documents?.status === 'verified' && <span className="text-[8px]  ">(Verified)</span>}
                </button>

                <button
                  onClick={() => setModal({ show: true, type: 'bank', data: req.bankDetails, reqId: req._id, previewUrl: null })}
                  className={`px-6 py-3 rounded-full text-[12px] cursor-pointer font-black uppercase tracking-widest border transition-all flex items-center gap-2 ${req.bankDetails?.status === 'verified' ? 'bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-800 hover:text-white' : 'bg-white text-black border-slate-100 hover:bg-black hover:text-white'}`}
                >
                  <Landmark size={14} /> Bank {req.bankDetails?.status === 'verified' && <span className="text-[8px] ">(Verified)</span>}
                </button>
                <div className="h-8 w-[1px] bg-slate-100 mx-2 hidden md:block" />
              </div>
            </div>
          ))
        )}
      </div>

      {totalPages > 1 && (
        <div className="mt-8 flex items-center justify-between bg-white border border-slate-200 rounded-xl px-5 py-3 shadow-xs">
          <button
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-black disabled:opacity-30 cursor-pointer"
          >
            <ChevronLeft size={14} /> Prev
          </button>
          <span className="text-[10px] font-mono font-bold uppercase text-slate-400">
            Page {currentPage} / {totalPages}
          </span>
          <button
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            className="flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-black disabled:opacity-30 cursor-pointer"
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      )}

      {/* --- REVIEW MODAL --- */}
      {modal.show && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-2 sm:p-4">
          <div className={`bg-white w-full h-[90dvh] sm:h-[85vh] shadow-xl border-2 border-white flex flex-col md:flex-row overflow-hidden ${modal.type === 'bank' ? 'max-w-lg' : 'max-w-6xl'}`}>

            {/* --- LEFT PANEL --- */}
            <div className={`p-5 sm:p-8 lg:p-10 flex flex-col bg-white h-full ${modal.type === 'kyc' ? 'w-full md:w-[35%] md:border-r-4 md:border-black' : 'w-full'}`}>
              <div className="flex justify-between items-center mb-6 sm:mb-10">
                <div>
                  <h2 className={`${robotoSlab.className} text-2xl sm:text-4xl`}>Review KYC</h2>
                </div>
                <button
                  onClick={() => setModal({ show: false, type: null, data: null, reqId: null, previewUrl: null })}
                  className="p-3 bg-white text-red-600 border-red-600 border rounded-full hover:text-white hover:bg-red-600 cursor-pointer transition-colors"
                ><Undo2 size={20} /></button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto pr-2 custom-scrollbar">
                {modal.type === 'kyc' ? (
                  <div className="space-y-4">
                    <div className="flex justify-between text-[14px]  pb-2">
                      <span className="text-black">ID PROOF </span>
                      <span className="text-black">{modal.data.idProof?.idType}</span>
                    </div>
                    <div className="flex justify-between text-[14px]  pb-2">
                      <span className="text-black">ID NO </span>
                      <span className="text-black italic">{modal.data.idProof?.idNumber}</span>
                    </div>
                    <button
                      onClick={() => setModal({ ...modal, previewUrl: modal.data.idProof?.fileUrl })}
                      className="w-full py-4 flex items-center justify-center gap-3 cursor-pointer bg-violet-50 text-violet-600 text-[10px] font-black uppercase rounded-2xl border-2 border-violet-100 transition-all hover:bg-violet-600 hover:text-white shadow-sm group"
                    >
                      <SquareArrowRightEnter size={18} className="transition-transform group-hover:translate-x-1" />
                      Load ID Preview
                    </button>
                    <div className="h-6" />

                    <div className="flex justify-between text-[14px]  pb-2">
                      <span className="text-black">ADRSS PROOF </span>
                      <span className="text-black">{modal.data.addressProof?.idType?.replace('_', ' ')}</span>
                    </div>
                    <div className="flex justify-between text-[14px]  pb-2">
                      <span className="text-black/">ADRESS ID NO </span>
                      <span className="text-black italic">{modal.data.addressProof?.idNumber}</span>
                    </div>
                    <button
                      onClick={() => setModal({ ...modal, previewUrl: modal.data.addressProof?.fileUrl })}
                      className="w-full py-4 flex items-center justify-center gap-3 cursor-pointer bg-violet-50 text-violet-600 text-[10px] font-black uppercase rounded-2xl border-2 border-violet-100 transition-all hover:bg-violet-600 hover:text-white shadow-sm group"
                    >
                      <SquareArrowRightEnter size={18} className="transition-transform group-hover:translate-x-1" />
                      Load Address ID Preview
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {[
                      { l: "HOLDER NAME", v: modal.data.data?.accountHolderName },
                      { l: "ACCOUNT NO", v: modal.data.data?.accountNumber },
                      { l: "BANK NAME", v: modal.data.data?.bankName },
                      { l: "IFSC CODE", v: modal.data.data?.ifscCode },
                      { l: "TYPE", v: modal.data.data?.accountType },
                      { l: "METHOD", v: modal.data.data?.paymentMethod },
                      { l: "UPI NO", v: modal.data.data?.paymentMobile },
                    ].map(row => (
                      <div key={row.l} className="flex justify-between text-[14px]  pb-2">
                        <span className="text-black">{row.l} </span>
                        <span className="text-black">{row.v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {modal.type === 'kyc' && modal.previewUrl && (
                <a
                  href={isImageFile(modal.previewUrl) ? modal.previewUrl : `/api/proxy-pdf?url=${encodeURIComponent(modal.previewUrl)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="md:hidden mt-3 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-black text-white text-[10px] font-black uppercase tracking-wider"
                >
                  <ExternalLink size={14} /> Open Document Preview
                </a>
              )}

              <div className="flex gap-4 pt-6 sm:pt-8 border-t-4 border-black mt-4 sm:mt-6">
                <button 
                  disabled={isSubmittingAction}
                  onClick={() => handleAction('rejected')} 
                  className="group relative flex-1 py-4 sm:py-5 overflow-hidden rounded-md cursor-pointer bg-white text-[10px] font-black uppercase tracking-widest text-rose-600 transition-colors duration-200 disabled:opacity-50"
                >
                  <span className="absolute inset-0 top-0 left-0 z-0 h-full w-full bg-rose-600 translate-x-full transition-transform duration-300 ease-out group-hover:translate-x-0" />
                  <div className="relative z-10 flex items-center justify-center gap-2 group-hover:text-white transition-colors duration-200">
                    {isSubmittingAction ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />} Reject 
                  </div>
                </button>

                <button 
                  disabled={isSubmittingAction}
                  onClick={() => handleAction('verified')} 
                  className="group relative flex-1 py-4 sm:py-5 overflow-hidden rounded-md cursor-pointer bg-white text-[10px] font-black uppercase tracking-widest text-emerald-600 transition-colors duration-200 shadow-sm disabled:opacity-50"
                >
                  <span className="absolute inset-0 top-0 left-0 z-0 h-full w-full bg-emerald-600 translate-x-full transition-transform duration-300 ease-out group-hover:translate-x-0" />
                  <div className="relative z-10 flex items-center justify-center gap-2 group-hover:text-white transition-colors duration-200">
                    {isSubmittingAction ? <Loader2 size={16} className="animate-spin" /> : <CheckCheck size={16} />} Approve
                  </div>
                </button>
              </div>
            </div>

            {/* --- RIGHT PANEL: SECURE PROXIED VIEW WINDOW --- */}
            {modal.type === 'kyc' && (
              <div className="hidden md:flex flex-1 bg-black relative">
                {modal.previewUrl ? (
                  isImageFile(modal.previewUrl) ? (
                    <div className="w-full h-full p-8 flex items-center justify-center bg-zinc-950 relative">
                      <Image
                        src={modal.previewUrl}
                        alt="Proof Preview"
                        fill
                        sizes="(min-width: 768px) 60vw, 100vw"
                        className="object-contain p-4"
                      />
                    </div>
                  ) : (
                    /* ✅ PROXIED STREAM MATRIX: Feeds data from the secure API proxy, eliminating domain blocking errors permanently */
                    <iframe
                      src={`/api/proxy-pdf?url=${encodeURIComponent(modal.previewUrl)}`}
                      className="w-full h-full border-none bg-white"
                      title="Viewer"
                    />
                  )
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-20 text-center space-y-6">
                    <div className="w-20 h-20 bg-white/5 flex items-center justify-center border-2 border-white/10 animate-pulse">
                      <CloudDownload size={30} className="text-white/20" />
                    </div>
                    <p className="text-white font-black uppercase italic tracking-[0.4em] text-[10px]">Files Will be Displayed Here</p>
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      )}
    </div>
  );
}