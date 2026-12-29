"use client";

import dynamic from 'next/dynamic';
import React, { useState, useEffect, useCallback, useRef, useMemo, memo } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
    submitResume,
    holdAndSaveResume,
    getWorkspaceData,
    skipResume,
} from "@/app/actions/userWork";
import { useUserStore } from "@/store/useUserStore";
import { passero } from "@/lib/fonts";
import GlobalSkeleton from "@/components/GlobalSkeleton";
import {
    ArrowLeft, Loader2,
    FileText, Database, User,
    GraduationCap, Briefcase, MapPin, Lock, ArrowUpRight,
    SkipForward
} from "lucide-react";
import Link from "next/link";

const PdfViewer = dynamic(() => import('./PdfViewer'), {
    ssr: false,
    loading: () => (
        <div className="w-full h-full flex flex-col items-center justify-center gap-4 bg-white">
            <Loader2 className="animate-spin text-zinc-300" size={28} />
            <span className="text-[10px] font-black uppercase tracking-[0.3em] text-zinc-300">
                Loading Document...
            </span>
        </div>
    ),
});

const INITIAL_FORM_DATA = {
    firstName: "", middleName: "", lastName: "", dob: "", gender: "",
    nationality: "", maritalStatus: "", passport: "", hobbies: "", languages: "",
    address: "", landmark: "", city: "", state: "", pincode: "", mobile: "", email: "",
    sscResult: "", sscBoard: "", sscYear: "",
    hscResult: "", hscBoard: "", hscYear: "",
    gradDegree: "", gradResult: "", gradUniversity: "", gradYear: "",
    pgDegree: "", pgResult: "", pgYear: "", higherEducation: "",
    expMonths: "", expYears: "", totalMonths: "", noOfCompanies: "", lastEmployer: ""
};

const FORM_FIELD_KEYS = Object.keys(INITIAL_FORM_DATA);

const PdfPane = memo(function PdfPane({ fileUrl, isVisible }) {
    return (
        <section className={`${isVisible ? 'flex' : 'hidden'} lg:flex w-full lg:w-1/2 h-full flex-col lg:border-r-2 bg-white overflow-hidden`}>
            <div className="flex-1 bg-zinc-200 p-2 sm:p-4 relative overflow-hidden">
                <div className="w-full h-full bg-white rounded-2xl border-2 border-black shadow-[10px_10px_0px_0px_rgba(0,0,0,0.05)] relative overflow-hidden">
                    {fileUrl ? (
                        <PdfViewer fileUrl={fileUrl} />
                    ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-4 bg-white">
                            <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center border-2 border-dashed border-slate-200">
                                <FileText size={24} className="text-slate-300" />
                            </div>
                            <span className="block text-[10px] font-black uppercase tracking-[0.3em] text-slate-300 italic">
                                Awaiting Document...
                            </span>
                        </div>
                    )}
                </div>
            </div>
            <div className="px-4 sm:px-6 py-3 bg-white border-t-2 border-slate-100 flex justify-between items-center">
                <div className="flex items-center gap-2">
                    <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full" />
                    <span className="text-[8px] font-bold uppercase tracking-widest text-slate-400">SSL Encrypted Stream</span>
                </div>
                <span className={`${passero.className} text-xs text-slate-300 opacity-50`}>DataSort Reader v2</span>
            </div>
        </section>
    );
});

function WorkspaceContent() {
    const { id } = useParams();
    const router = useRouter();
    const searchParams = useSearchParams();

    const userId = useUserStore((state) => state.user?.id);
    const userEndDate = useUserStore((state) => state.user?.endDate);
    const updateUser = useUserStore((state) => state.updateUser);

    const isReadOnly = searchParams.get('mode') === 'review';

    const [resume, setResume] = useState(null);
    const [loading, setLoading] = useState(!!(id && id !== "undefined" && userId));
    const [activeAction, setActiveAction] = useState(null);
    const [globalError, setGlobalError] = useState(null);
    const [mobileTab, setMobileTab] = useState("pdf");
    const [initialValues, setInitialValues] = useState(INITIAL_FORM_DATA);
    const [isFormComplete, setIsFormComplete] = useState(false);
    const [toast, setToast] = useState(null);
    const [showSkipConfirm, setShowSkipConfirm] = useState(false);

    const actionLockRef = useRef(false);
    const formDataRef = useRef({ ...INITIAL_FORM_DATA });
    const filledFieldsRef = useRef(new Set());

    const notify = useCallback((message, type = "error") => {
        setToast({ message, type });
    }, []);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 4000);
        return () => clearTimeout(t);
    }, [toast]);

    const isExpired = useMemo(() => {
        if (!userEndDate) return false;
        const now = new Date();
        const expiry = new Date(userEndDate);
        expiry.setHours(23, 59, 59, 999);
        return now > expiry;
    }, [userEndDate]);

    // 1. Initial Data Load Sequence
    useEffect(() => {
        if (!id || id === "undefined" || !userId) return;
        let isMounted = true;
        async function fetchResumeData() {
            try {
                const res = await getWorkspaceData(id, userId);
                if (!isMounted) return;
                if (!res.success) { setGlobalError(res.message || res.error); return; }
                setResume(res.data);

                const merged = { ...INITIAL_FORM_DATA, ...(res.data?.formData || {}) };
                formDataRef.current = merged;
                const filled = new Set();
                for (const key of FORM_FIELD_KEYS) {
                    const val = merged[key];
                    if (val !== null && val !== undefined && String(val).trim() !== "") {
                        filled.add(key);
                    }
                }
                filledFieldsRef.current = filled;
                setInitialValues(merged);
                setIsFormComplete(filled.size === FORM_FIELD_KEYS.length);
            } catch (err) {
                console.error("Workspace fetch error:", err);
            } finally {
                if (isMounted) setLoading(false);
            }
        }
        fetchResumeData();
        return () => { isMounted = false; };
    }, [id, userId]);

    // 2. Zero-rerender change handler (updates ref, flips completeness only when crossing boundary)
    const handleChange = useCallback((e) => {
        if (isReadOnly || globalError || isExpired) return;
        const { name, value } = e.target;
        formDataRef.current[name] = value;

        const isNowFilled = String(value).trim() !== "";
        const wasFilled = filledFieldsRef.current.has(name);
        if (isNowFilled !== wasFilled) {
            if (isNowFilled) filledFieldsRef.current.add(name);
            else filledFieldsRef.current.delete(name);

            const nextComplete = filledFieldsRef.current.size === FORM_FIELD_KEYS.length;
            setIsFormComplete((prev) => (prev === nextComplete ? prev : nextComplete));
        }
    }, [isReadOnly, globalError, isExpired]);

    const handleHoldSave = async () => {
        if (isReadOnly || globalError || isExpired || activeAction || actionLockRef.current) return;

        if (!isFormComplete) {
            notify("Please fill in all fields before saving.", "error");
            return;
        }

        actionLockRef.current = true;
        setActiveAction('save');

        try {
            const cleanData = { ...formDataRef.current };
            const res = await holdAndSaveResume(id, userId, cleanData);

            if (res.success) {
                if (res.newData) updateUser(res.newData);
                router.push("/user/reassigned");
            } else {
                notify(res.error || "Save failed.", "error");
            }
        } catch (err) {
            console.error("🔥 Manual Save Crash:", err);
            notify(`An error occurred: ${err.message}`, "error");
        } finally {
            actionLockRef.current = false;
            setActiveAction(null);
        }
    };

    const handleSubmit = async () => {
        if (isReadOnly || globalError || isExpired || activeAction || actionLockRef.current) return;
        if (!isFormComplete) {
            notify("Please fill in all fields before saving.", "error");
            return;
        }

        actionLockRef.current = true;
        setActiveAction('submit');
        try {
            const res = await submitResume(id, userId, { ...formDataRef.current });
            if (res.success) {
                if (res.newData) updateUser(res.newData);
                router.push("/user/submitted");
            } else {
                notify(res.error || "Submission failed.", "error");
            }
        } catch (err) {
            console.error("Submission Crash:", err);
            notify("An error occurred during submission.", "error");
        } finally {
            actionLockRef.current = false;
            setActiveAction(null);
        }
    };

    const handleSkip = () => {
        if (isReadOnly || globalError || isExpired || activeAction || actionLockRef.current) return;
        setShowSkipConfirm(true);
    };

    const confirmSkip = async () => {
        setShowSkipConfirm(false);
        if (isReadOnly || globalError || isExpired || activeAction || actionLockRef.current) return;

        actionLockRef.current = true;
        setActiveAction('skip');
        try {
            const res = await skipResume(id, userId);
            if (res.success) {
                if (res.resumeId) {
                    router.push(`/user/workspace/${res.resumeId}`);
                    router.refresh();
                } else {
                    notify(res.message || "All files completed across system queues.", "success");
                    router.push("/user");
                }
            } else {
                notify(res.error || "Skip process rejected.", "error");
            }
        } catch {
            notify("Internal worker script crash while executing skip.", "error");
        } finally {
            actionLockRef.current = false;
            setActiveAction(null);
        }
    };

    if (globalError || isExpired) {
        return (
            <div className="h-screen flex flex-col items-center justify-center p-6 sm:p-10 text-center bg-slate-50 font-sans">
                <div className="bg-white p-8 sm:p-12 rounded-[3rem] shadow-2xl border-2 border-red-100 max-w-md w-full">
                    <div className="w-20 h-20 bg-red-50 text-red-500 rounded-3xl flex items-center justify-center mx-auto mb-8">
                        <Lock size={40} />
                    </div>
                    <h2 className={`${passero.className} text-3xl uppercase tracking-tighter text-slate-900 mb-4`}>
                        Workspace Locked
                    </h2>
                    <p className="text-xs font-bold text-slate-500 leading-relaxed uppercase tracking-widest">
                        {isExpired || globalError === "ACCESS_DENIED"
                            ? "Your project timeline has ended. Access to this workspace has been restricted."
                            : globalError}
                    </p>
                    <button
                        onClick={() => router.push('/user')}
                        className="mt-8 w-full bg-slate-900 text-white py-5 rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] hover:bg-blue-600 transition-colors shadow-xl"
                    >
                        Return to Dashboard
                    </button>
                </div>
            </div>
        );
    }

    if (loading) return <GlobalSkeleton type="table" count={6} />;

    const anyActionLoading = !!activeAction;
    const formInstanceKey = `${id}-${resume?._id || "init"}`;

    return (
        <div className="h-[calc(100dvh-3.5rem)] lg:h-screen flex flex-col bg-white overflow-hidden font-sans">

            {/* --- HEADER --- */}
            <header className="shrink-0 min-h-16 lg:h-24 border-b border-slate-500 px-4 sm:px-6 py-3 lg:py-0 flex flex-wrap items-center justify-between gap-3 bg-white z-30">
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <Link
                        href={isReadOnly ? "/user/rejected" : "/user/reassigned"}
                        className="p-2 hover:bg-black hover:text-white rounded-xl transition-colors shrink-0"
                    >
                        <ArrowLeft size={18} />
                    </Link>
                    <div className="w-px h-8 sm:h-12 bg-black shrink-0" />
                    <div className="flex flex-col gap-1 min-w-0">
                        <h2 className="text-xs sm:text-[14px] font-black text-black flex items-center gap-2 min-w-0">
                            <FileText size={14} className="shrink-0" />
                            <span className="truncate max-w-[180px] sm:max-w-xs">{resume?.originalName || "Untitled Resume"}</span>
                        </h2>
                    </div>
                </div>

                {!isReadOnly && (
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto justify-end">
                        {/* SKIP ACTION */}
                        <button
                            onClick={handleSkip}
                            disabled={anyActionLoading}
                            className="group px-3 sm:px-5 py-2.5 sm:py-3 border-2 border-amber-400 bg-white text-amber-600 text-[10px] font-black uppercase tracking-[0.15em] sm:tracking-[0.2em] cursor-pointer hover:bg-amber-400 hover:text-white transition-colors duration-200 disabled:opacity-30 rounded-xl flex items-center justify-center sm:min-w-[130px]"
                        >
                            {activeAction === 'skip' ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <span className="flex items-center gap-1.5 sm:gap-2">
                                    <SkipForward size={14} className="group-hover:translate-x-0.5 transition-transform" />
                                    Skip Track
                                </span>
                            )}
                        </button>

                        {/* HOLD & SAVE BUTTON */}
                        <button
                            type="button"
                            onClick={handleHoldSave}
                            disabled={anyActionLoading || !isFormComplete}
                            title={!isFormComplete ? "Fill in all fields to enable saving" : undefined}
                            className="px-4 sm:px-6 py-2.5 sm:py-3 border-2 border-violet-600 bg-white text-violet-600 text-[10px] font-black uppercase tracking-[0.15em] sm:tracking-[0.2em] disabled:opacity-30 disabled:cursor-not-allowed rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                            {activeAction === 'save' ? (
                                <>
                                    <Loader2 size={14} className="animate-spin" />
                                    Parking...
                                </>
                            ) : "Hold & Save"}
                        </button>

                        {/* SUBMIT FINAL */}
                        <button
                            onClick={handleSubmit}
                            disabled={anyActionLoading || !isFormComplete}
                            title={!isFormComplete ? "Fill in all fields to enable submission" : undefined}
                            className="group px-4 sm:px-6 py-2.5 sm:py-3 bg-emerald-600 border-2 border-emerald-600 text-white text-[10px] font-black uppercase tracking-[0.15em] sm:tracking-[0.2em] cursor-pointer hover:bg-emerald-700 hover:border-emerald-700 transition-colors duration-200 disabled:opacity-30 disabled:cursor-not-allowed rounded-xl flex items-center justify-center sm:min-w-[150px]"
                        >
                            {activeAction === 'submit' ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <span className="flex items-center gap-1.5 sm:gap-2">
                                    Submit Final
                                    <ArrowUpRight size={16} className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                                </span>
                            )}
                        </button>
                    </div>
                )}
            </header>

            {/* Mobile / Tablet Switcher Tabs */}
            <div className="lg:hidden shrink-0 grid grid-cols-2 border-b border-slate-200 bg-slate-50 p-1.5 gap-1.5">
                <button
                    type="button"
                    onClick={() => setMobileTab("pdf")}
                    className={`py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${mobileTab === "pdf" ? "bg-black text-white" : "text-slate-600 hover:bg-white"
                        }`}
                >
                    Document PDF
                </button>
                <button
                    type="button"
                    onClick={() => setMobileTab("form")}
                    className={`py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer ${mobileTab === "form" ? "bg-black text-white" : "text-slate-600 hover:bg-white"
                        }`}
                >
                    Extraction Form
                </button>
            </div>

            {/* --- BODY --- */}
            <main className="flex flex-1 min-h-0 overflow-hidden">
                {/* LEFT: CANVAS PDF */}
                <PdfPane fileUrl={resume?.fileUrl} isVisible={mobileTab === "pdf"} />

                {/* RIGHT: DATA FIELDS SHEET FORM (uncontrolled inputs -> 0 sibling re-renders per keystroke) */}
                <section
                    key={formInstanceKey}
                    className={`${mobileTab === "form" ? 'block' : 'hidden'} lg:block w-full lg:w-1/2 h-full overflow-y-auto bg-white p-4 sm:p-8 lg:p-10 scroll-smooth ${isReadOnly ? 'bg-zinc-50' : ''}`}
                >
                    <div className="max-w-2xl mx-auto space-y-10 sm:space-y-14 pb-24">
                        <header className="space-y-3">
                            <div className="inline-flex items-center gap-2 px-3 py-1 bg-black text-white rounded-md">
                                <Database size={12} />
                                <span className="text-[9px] font-black uppercase tracking-widest">
                                    ID: {id?.slice(-6) ?? "------"}
                                </span>
                            </div>
                            <h3 className={`${passero.className} text-3xl sm:text-5xl uppercase tracking-tighter text-black leading-none`}>
                                Data Extraction
                            </h3>
                        </header>

                        {/* --- IDENTITY SECTION --- */}
                        <FormSection icon={<User size={14} />} title="Identity Details">
                            <Input label="First Name" name="firstName" defaultValue={initialValues.firstName} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Middle Name" name="middleName" defaultValue={initialValues.middleName} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Last Name" name="lastName" defaultValue={initialValues.lastName} onChange={handleChange} disabled={isReadOnly} />
                            <DobInput label="Date of Birth" name="dob" defaultValue={initialValues.dob} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Gender" name="gender" defaultValue={initialValues.gender} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Nationality" name="nationality" defaultValue={initialValues.nationality} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Marital Status" name="maritalStatus" defaultValue={initialValues.maritalStatus} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Passport ID" name="passport" defaultValue={initialValues.passport} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Hobbies / Interests" name="hobbies" defaultValue={initialValues.hobbies} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Linguistic Skills" name="languages" defaultValue={initialValues.languages} onChange={handleChange} disabled={isReadOnly} />
                        </FormSection>

                        {/* --- CONTACT SECTION --- */}
                        <FormSection icon={<MapPin size={14} />} title="Geolocation & Comms">
                            <Input label="Full Address" name="address" defaultValue={initialValues.address} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Landmark Location" name="landmark" defaultValue={initialValues.landmark} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="City" name="city" defaultValue={initialValues.city} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="State / Region" name="state" defaultValue={initialValues.state} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Pincode" name="pincode" defaultValue={initialValues.pincode} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Secure Mobile" name="mobile" defaultValue={initialValues.mobile} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Verified Email" name="email" defaultValue={initialValues.email} onChange={handleChange} type="email" disabled={isReadOnly} />
                        </FormSection>

                        {/* --- ACADEMIC SECTION --- */}
                        <FormSection icon={<GraduationCap size={14} />} title="Academic History">
                            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 sm:p-5 space-y-4">
                                <p className="text-[9px] font-black uppercase tracking-widest text-zinc-400">SSC Details</p>
                                <Input label="SSC %" name="sscResult" defaultValue={initialValues.sscResult} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Board" name="sscBoard" defaultValue={initialValues.sscBoard} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Year" name="sscYear" defaultValue={initialValues.sscYear} onChange={handleChange} disabled={isReadOnly} />
                            </div>
                            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 sm:p-5 space-y-4">
                                <p className="text-[9px] font-black uppercase tracking-widest text-zinc-400">HSC Details</p>
                                <Input label="HSC %" name="hscResult" defaultValue={initialValues.hscResult} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Board" name="hscBoard" defaultValue={initialValues.hscBoard} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Year" name="hscYear" defaultValue={initialValues.hscYear} onChange={handleChange} disabled={isReadOnly} />
                            </div>
                            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 sm:p-5 space-y-4">
                                <p className="text-[9px] font-black uppercase tracking-widest text-zinc-400">Graduation</p>
                                <Input label="Degree" name="gradDegree" defaultValue={initialValues.gradDegree} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="CGPA / Result" name="gradResult" defaultValue={initialValues.gradResult} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="University" name="gradUniversity" defaultValue={initialValues.gradUniversity} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Year" name="gradYear" defaultValue={initialValues.gradYear} onChange={handleChange} disabled={isReadOnly} />
                            </div>
                            <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 sm:p-5 space-y-4">
                                <p className="text-[9px] font-black uppercase tracking-widest text-zinc-400">Post Graduation (if any)</p>
                                <Input label="PG Degree" name="pgDegree" defaultValue={initialValues.pgDegree} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="PG Result" name="pgResult" defaultValue={initialValues.pgResult} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="PG Year" name="pgYear" defaultValue={initialValues.pgYear} onChange={handleChange} disabled={isReadOnly} />
                                <Input label="Higher Education" name="higherEducation" defaultValue={initialValues.higherEducation} onChange={handleChange} disabled={isReadOnly} />
                            </div>
                        </FormSection>

                        {/* --- WORK EXPERIENCE SECTION --- */}
                        <FormSection icon={<Briefcase size={14} />} title="Work Experience">
                            <Input label="Experience (Months)" name="expMonths" defaultValue={initialValues.expMonths} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Experience (Years)" name="expYears" defaultValue={initialValues.expYears} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Total Months" name="totalMonths" defaultValue={initialValues.totalMonths} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="No. of Companies" name="noOfCompanies" defaultValue={initialValues.noOfCompanies} onChange={handleChange} disabled={isReadOnly} />
                            <Input label="Last Employer" name="lastEmployer" defaultValue={initialValues.lastEmployer} onChange={handleChange} disabled={isReadOnly} />
                        </FormSection>

                        <footer className="pt-4 opacity-20 text-center">
                            <p className={`${passero.className} text-sm uppercase tracking-[0.5em]`}>Data Extraction Complete</p>
                        </footer>
                    </div>
                </section>
            </main>

            {toast && (
                <div
                    className={`fixed bottom-6 right-6 z-50 px-5 py-3.5 rounded-xl border-2 text-xs font-bold shadow-lg flex items-center gap-3 max-w-sm ${toast.type === "success"
                            ? "bg-emerald-50 border-emerald-600 text-emerald-900"
                            : "bg-red-50 border-red-600 text-red-900"
                        }`}
                >
                    <span>{toast.message}</span>
                    <button
                        type="button"
                        onClick={() => setToast(null)}
                        className="text-[10px] font-black uppercase tracking-wider opacity-60 hover:opacity-100 cursor-pointer"
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {showSkipConfirm && (
                <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
                    <div className="bg-white border-2 border-black rounded-2xl p-6 max-w-sm w-full space-y-5 shadow-xl">
                        <h4 className="text-sm font-black uppercase tracking-widest text-black">
                            Skip Track?
                        </h4>
                        <p className="text-xs font-medium text-zinc-600 leading-relaxed">
                            Skip this template layout and request the next available data file?
                        </p>
                        <div className="flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowSkipConfirm(false)}
                                className="px-4 py-2.5 rounded-xl border-2 border-zinc-200 text-[10px] font-black uppercase tracking-widest text-zinc-700 hover:border-black cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={confirmSkip}
                                className="px-4 py-2.5 rounded-xl bg-amber-400 border-2 border-amber-400 text-[10px] font-black uppercase tracking-widest text-white hover:bg-amber-500 cursor-pointer"
                            >
                                Skip File
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

const FormSection = memo(function FormSection({ icon, title, children }) {
    return (
        <div className="space-y-5">
            <div className="flex items-center gap-3 border-b-2 border-black pb-2">
                <div className="bg-black text-white p-2 rounded-lg">{icon}</div>
                <h4 className="text-[11px] font-black uppercase tracking-[0.2em] text-black">{title}</h4>
            </div>
            <div className="space-y-4">{children}</div>
        </div>
    );
});

const Input = memo(function Input({ label, name, defaultValue, onChange, type = "text", disabled = false }) {
    return (
        <div className="space-y-1.5">
            <label className="text-[12px] font-bold tracking-widest text-zinc-900">{label}</label>
            <input
                type={type}
                name={name}
                defaultValue={defaultValue || ""}
                onChange={onChange}
                disabled={disabled}
                placeholder={disabled ? "" : "---"}
                className={`w-full border-2 rounded-xl px-4 sm:px-5 py-3.5 text-xs font-bold outline-none transition-colors placeholder:text-zinc-300
                    ${disabled
                        ? 'bg-zinc-50 border-zinc-100 text-zinc-800 cursor-not-allowed'
                        : 'bg-white border-zinc-200 focus:border-black cursor-text'
                    }`}
            />
        </div>
    );
});

const DobInput = memo(function DobInput({ label, name, defaultValue, onChange, disabled = false }) {
    return (
        <div className="space-y-1.5">
            <label className="text-[12px] font-bold tracking-widest text-zinc-900">{label}</label>
            <input
                type="text"
                name={name}
                defaultValue={defaultValue || ""}
                onChange={onChange}
                disabled={disabled}
                placeholder="DD/MM/YYYY"
                maxLength={10}
                className={`w-full border-2 rounded-xl px-4 sm:px-5 py-3.5 text-xs font-bold outline-none transition-colors placeholder:text-zinc-300
                    ${disabled
                        ? 'bg-zinc-50 border-zinc-100 text-zinc-800 cursor-not-allowed'
                        : 'bg-white border-zinc-200 focus:border-black cursor-text'
                    }`}
            />
        </div>
    );
});

export default dynamic(() => Promise.resolve(WorkspaceContent), { ssr: false });
