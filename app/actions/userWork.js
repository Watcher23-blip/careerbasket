"use server";

import connectDB from "@/lib/db";
import Resume from "@/models/Resume";
import User from "@/models/User";
import ResumeInstance from "@/models/ResumeInstance";
import mongoose from "mongoose";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSelfOrAdmin } from "@/lib/auth";

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * User ke liye resumes fetch karne ka server action with Smart Expiry Guards
 */
export async function getResumesForUser(page = 1, limit = 8, userId) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        const skip = (page - 1) * limit;

        const [user, resumes, total] = await Promise.all([
            User.findById(resolvedUserId).select('endDate role').lean(),
            Resume.find({})
                .select('resumeNo uniqueId originalName fileUrl fileType fileSize isAvailable totalHits createdAt')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Resume.countDocuments({}),
        ]);

        if (!user) return { success: false, error: "User not found" };

        const now = new Date();
        const expiry = new Date(user.endDate);
        expiry.setHours(23, 59, 59, 999);
        const isExpired = now > expiry && user.role !== "admin";

        const resumeIds = resumes.map((r) => r._id);
        const userInstances = resumeIds.length > 0
            ? await ResumeInstance.find({ userId: resolvedUserId, resumeId: { $in: resumeIds } })
                .select('resumeId status')
                .lean()
            : [];

        const instanceMap = new Map(
            userInstances.map((inst) => [inst.resumeId.toString(), inst.status])
        );

        const mappedData = resumes.map(res => {
            let status = instanceMap.get(res._id.toString()) || 'available';

            if (isExpired && status === 'available') {
                status = 'locked';
            }

            return {
                ...res,
                workStatus: status,
            };
        });

        return {
            success: true,
            data: JSON.parse(JSON.stringify(mappedData)),
            totalPages: Math.ceil(total / limit),
            currentPage: page,
        };
    } catch (error) {
        console.error("Fetch Error:", error);
        return { success: false, error: "Failed to fetch pool" };
    }
}

const assignInFlightMap =
    globalThis.__userAssignInFlight ||
    (globalThis.__userAssignInFlight = new Map());

async function claimNextAvailableResume(workedResumes) {
    return Resume.findOneAndUpdate(
        {
            isAvailable: true,
            _id: { $nin: workedResumes },
        },
        {
            $set: { isAvailable: false },
            $inc: { totalHits: 1 },
        },
        {
            new: true,
            sort: { resumeNo: 1, _id: 1 },
            select: "_id",
        }
    ).lean();
}

async function releaseClaimedResume(resumeId) {
    if (!resumeId) return;
    await Resume.findByIdAndUpdate(resumeId, {
        $set: { isAvailable: true },
        $inc: { totalHits: -1 },
    }).catch(() => {});
}

/**
 * Automatically assigns an available resume atomically so two users never receive the same resume
 */
export async function autoAssignAndGetId(userId) {
    const auth = await requireSelfOrAdmin(userId);
    if (!auth.ok) return { success: false, error: auth.error };
    const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

    const existingPromise = assignInFlightMap.get(resolvedUserId);
    if (existingPromise) return existingPromise;

    const run = (async () => {
        let claimedResumeId = null;
        try {
            await connectDB();

            const user = await User.findById(resolvedUserId).select('endDate role').lean();
            if (!user) return { success: false, error: "User profile not found." };

            const now = new Date();
            const expiry = new Date(user.endDate);
            expiry.setHours(23, 59, 59, 999);

            if (now > expiry && user.role !== "admin") {
                return {
                    success: false,
                    error: "Project Timeline Completed. New assignments are locked."
                };
            }

            const [existingTask, workedResumes] = await Promise.all([
                ResumeInstance.findOne({
                    userId: resolvedUserId,
                    status: "in-progress"
                }).select("resumeId").lean(),
                ResumeInstance.find({ userId: resolvedUserId }).distinct('resumeId'),
            ]);

            if (existingTask) {
                return { success: true, resumeId: existingTask.resumeId.toString() };
            }

            const nextResume = await claimNextAvailableResume(workedResumes);
            if (!nextResume) {
                return { success: false, error: "All resumes completed!" };
            }
            claimedResumeId = nextResume._id;

            await Promise.all([
                ResumeInstance.create({
                    userId: resolvedUserId,
                    resumeId: nextResume._id,
                    status: "in-progress",
                    formData: {}
                }),
                User.findByIdAndUpdate(resolvedUserId, {
                    $inc: { "stats.inProgressCount": 1 }
                }),
            ]);

            revalidatePath("/user");
            return { success: true, resumeId: nextResume._id.toString() };
        } catch (error) {
            if (claimedResumeId) {
                await releaseClaimedResume(claimedResumeId);
            }
            if (error?.code === 11000) {
                const existing = await ResumeInstance.findOne({
                    userId: resolvedUserId,
                    status: "in-progress",
                }).select("resumeId").lean();
                if (existing) {
                    return { success: true, resumeId: existing.resumeId.toString() };
                }
            }
            console.error("Auto-assign error:", error);
            return { success: false, error: error.message };
        } finally {
            assignInFlightMap.delete(resolvedUserId);
        }
    })();

    assignInFlightMap.set(resolvedUserId, run);
    return run;
}

/**
 * Increment master resume visual hit counters
 */
export async function incrementResumeHits(resumeId) {
    try {
        const auth = await requireAuth(["user", "admin"]);
        if (!auth.ok) return { success: false, error: auth.error };
        if (!mongoose.Types.ObjectId.isValid(resumeId)) return { success: false };

        await connectDB();
        await Resume.findByIdAndUpdate(resumeId, {
            $inc: { totalHits: 1 }
        });
        return { success: true };
    } catch (error) {
        console.error("Error incrementing hits:", error);
        return { success: false };
    }
}

/**
 * Explicit Hold & Save action to park a resume out of active queues (atomic transition)
 */
export async function holdAndSaveResume(resumeId, userId, data) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        if (!resolvedUserId) throw new Error("User ID parameter is missing");
        if (!resumeId) throw new Error("Resume ID parameter is missing");

        const userDoc = await User.findById(resolvedUserId).select("stats").lean();
        const currentStats = userDoc?.stats || {};

        let prevDoc = await ResumeInstance.findOneAndUpdate(
            {
                resumeId,
                userId: resolvedUserId,
                status: { $nin: ["submitted", "approved"] },
            },
            {
                $set: {
                    formData: data || {},
                    status: 'saved',
                    isTouched: true,
                    updatedAt: new Date()
                },
                $inc: { revisionCount: 1 }
            },
            { new: false }
        ).select("status").lean();

        if (!prevDoc) {
            const existing = await ResumeInstance.findOne({ resumeId, userId: resolvedUserId })
                .select("status")
                .lean();
            if (existing) {
                return { success: false, error: "Submitted resumes cannot be saved as draft." };
            }
            await ResumeInstance.create({
                resumeId,
                userId: resolvedUserId,
                formData: data || {},
                status: "saved",
                isTouched: true,
                revisionCount: 1,
            });
            prevDoc = { status: "default" };
        }

        const oldStatus = prevDoc.status || 'default';

        let updatedUser = userDoc;
        if (oldStatus !== 'saved') {
            const incOps = { "stats.savedCount": 1 };

            if (oldStatus === 'in-progress' || oldStatus === 're-assigned') {
                if (currentStats.inProgressCount > 0) {
                    incOps["stats.inProgressCount"] = -1;
                }
            } else if (oldStatus === 'rejected' && currentStats.rejectedCount > 0) {
                incOps["stats.rejectedCount"] = -1;
            }

            updatedUser = await User.findByIdAndUpdate(
                resolvedUserId,
                { $inc: incOps },
                { new: true }
            ).select("stats").lean();
        }

        revalidatePath("/user");

        return {
            success: true,
            message: "Resume parked in 'Saved' list successfully.",
            newData: { stats: updatedUser.stats }
        };

    } catch (error) {
        if (error?.code === 11000) {
            return { success: false, error: "Save already in progress. Please wait." };
        }
        console.error("❌ HOLD/SAVE ERROR:", error.message);
        return { success: false, error: error.message || "Failed to update ledger records." };
    }
}

/**
 * Finalizes form payload submissions atomically, blocking duplicate submits
 */
export async function submitResume(resumeId, userId, data) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        const userDoc = await User.findById(resolvedUserId)
            .select("stats kycStatus bankDetailsStatus")
            .lean();
        const currentStats = userDoc?.stats || {};

        let prevDoc = await ResumeInstance.findOneAndUpdate(
            {
                resumeId,
                userId: resolvedUserId,
                status: { $nin: ["submitted", "approved"] },
            },
            {
                $set: {
                    formData: data,
                    status: 'submitted',
                    submittedAt: new Date(),
                    isTouched: true
                },
                $inc: { revisionCount: 1 }
            },
            { new: false }
        ).select("status").lean();

        if (!prevDoc) {
            const existing = await ResumeInstance.findOne({ resumeId, userId: resolvedUserId })
                .select("status")
                .lean();
            if (existing) {
                return { success: false, error: "This resume has already been submitted." };
            }
            await ResumeInstance.create({
                resumeId,
                userId: resolvedUserId,
                formData: data,
                status: "submitted",
                submittedAt: new Date(),
                isTouched: true,
                revisionCount: 1,
            });
            prevDoc = { status: null };
        }

        const oldStatus = prevDoc.status;
        const statsUpdate = {};

        if (oldStatus !== 'submitted') {
            statsUpdate["stats.submittedCount"] = 1;

            if (oldStatus === 're-assigned' && currentStats.assignedCount > 0) {
                statsUpdate["stats.assignedCount"] = -1;
            }
            else if (oldStatus === 'in-progress' && currentStats.inProgressCount > 0) {
                statsUpdate["stats.inProgressCount"] = -1;
            }
            else if (oldStatus === 'review' && currentStats.reviewCount > 0) {
                statsUpdate["stats.reviewCount"] = -1;
            }
            else if (oldStatus === 'rejected' && currentStats.rejectedCount > 0) {
                statsUpdate["stats.rejectedCount"] = -1;
            }
            else if (oldStatus === 'saved' && currentStats.savedCount > 0) {
                statsUpdate["stats.savedCount"] = -1;
            }
        }

        const istString = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
        const localIstDate = new Date(istString);

        const startOfToday = new Date(
            localIstDate.getFullYear(),
            localIstDate.getMonth(),
            localIstDate.getDate(),
            0, 0, 0, 0
        );

        const [updatedUser, todayCount] = await Promise.all([
            Object.keys(statsUpdate).length > 0
                ? User.findByIdAndUpdate(resolvedUserId, { $inc: statsUpdate }, { new: true })
                    .select("stats kycStatus bankDetailsStatus")
                    .lean()
                : Promise.resolve(userDoc),
            ResumeInstance.countDocuments({
                userId: resolvedUserId,
                status: { $in: ["submitted", "saved", "approved", "re-assigned", "review"] },
                updatedAt: { $gte: startOfToday }
            }),
        ]);

        revalidatePath("/user");

        return {
            success: true,
            newData: {
                stats: {
                    ...updatedUser.stats,
                    todayCompletedCount: todayCount
                },
                kycStatus: updatedUser.kycStatus,
                bankDetailsStatus: updatedUser.bankDetailsStatus
            }
        };

    } catch (error) {
        if (error?.code === 11000) {
            return { success: false, error: "This resume has already been submitted." };
        }
        console.error("❌ SUBMIT RESUME SYSTEM ERROR:", error.message);
        return { success: false, error: error.message };
    }
}

async function buildUserResumeSearchFilter(resolvedUserId, search) {
    const query = { userId: resolvedUserId };
    const cleanSearch = search?.trim();
    if (!cleanSearch) return { empty: false, query };

    const regex = new RegExp(escapeRegex(cleanSearch), "i");
    const matchingResumes = await Resume.find({ originalName: regex }).select("_id").lean();

    if (matchingResumes.length === 0) {
        return { empty: true, query };
    }
    query.resumeId = { $in: matchingResumes.map((r) => r._id) };
    return { empty: false, query };
}

export async function getSubmittedResumes(userId, options = null) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        const statuses = ['submitted', 'pending', 'approved', 'rejected'];
        if (!options) {
            const results = await ResumeInstance.find({
                userId: resolvedUserId,
                status: { $in: statuses }
            })
                .select('-formData')
                .populate('resumeId', 'originalName')
                .sort({ submittedAt: -1 })
                .lean();

            return { success: true, data: JSON.parse(JSON.stringify(results)) };
        }

        const safeLimit = Math.min(Math.max(Number(options.limit) || 10, 1), 100);
        const safePage = Math.max(Number(options.page) || 1, 1);
        const skip = (safePage - 1) * safeLimit;
        const { empty, query } = await buildUserResumeSearchFilter(resolvedUserId, options.search || "");
        if (empty) {
            return { success: true, data: [], totalCount: 0, totalPages: 1, currentPage: 1 };
        }

        const fullQuery = { ...query, status: { $in: statuses } };
        const [results, totalCount] = await Promise.all([
            ResumeInstance.find(fullQuery)
                .select('-formData')
                .populate('resumeId', 'originalName')
                .sort({ submittedAt: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),
            ResumeInstance.countDocuments(fullQuery),
        ]);

        return {
            success: true,
            data: JSON.parse(JSON.stringify(results)),
            totalCount,
            totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
            currentPage: safePage,
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

export async function getInProgressResumes(userId) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();
        const results = await ResumeInstance.find({
            userId: resolvedUserId,
            status: 'in-progress'
        })
            .select('-formData')
            .populate('resumeId', 'originalName')
            .sort({ updatedAt: -1 })
            .lean();

        return { success: true, data: JSON.parse(JSON.stringify(results)) };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

export async function getUserSavedResumes(userId, { page = 1, limit = 10, search = "" } = {}) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();
        const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 100);
        const safePage = Math.max(Number(page) || 1, 1);
        const skip = (safePage - 1) * safeLimit;

        const { empty, query } = await buildUserResumeSearchFilter(resolvedUserId, search);
        if (empty) {
            return { success: true, data: [], totalCount: 0, totalPages: 1, currentPage: 1 };
        }

        const fullQuery = {
            ...query,
            status: { $in: ["re-assigned", "saved", "review", "in-progress"] },
        };

        const [results, totalCount] = await Promise.all([
            ResumeInstance.find(fullQuery)
                .select("-formData")
                .populate("resumeId", "originalName fileUrl")
                .sort({ updatedAt: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),
            ResumeInstance.countDocuments(fullQuery),
        ]);

        return {
            success: true,
            data: JSON.parse(JSON.stringify(results)),
            totalCount,
            totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
            currentPage: safePage,
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Workspace fetch engine with automatic live state re-balancing logic
 */
/**
 * Workspace fetch engine with automatic live state re-balancing logic
 * FIXED: Safely flattens Mongoose Map structures into plain serializable objects
 */
export async function getWorkspaceData(resumeId, userId) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        if (!resumeId || resumeId === "undefined") return { success: false, error: "Invalid ID" };

        await connectDB();

        const [resume, instance, user] = await Promise.all([
            Resume.findById(resumeId).select("originalName fileUrl").lean(),
            ResumeInstance.findOne({ resumeId, userId: resolvedUserId }).lean(),
            User.findById(resolvedUserId).select("isActive endDate role stats").lean()
        ]);

        if (!resume || !user) return { success: false, error: "Data not found" };

        const now = new Date();
        const expiry = new Date(user.endDate);
        expiry.setHours(23, 59, 59, 999);

        if (!user.isActive || (now > expiry && user.role !== "admin")) {
            return {
                success: false,
                error: "ACCESS_DENIED",
                message: "Project timeline completed. This workspace is locked."
            };
        }

        // Atomic live state counter ledger re-balancing on load
        if (instance && (instance.status === 'saved' || instance.status === 're-assigned' || instance.status === 'rejected')) {
            const transitioned = await ResumeInstance.findOneAndUpdate(
                {
                    _id: instance._id,
                    status: { $in: ['saved', 're-assigned', 'rejected'] },
                },
                { $set: { status: 'in-progress' } },
                { new: false }
            ).select("status").lean();

            if (transitioned) {
                const oldStatus = transitioned.status;
                const statsUpdate = { "stats.inProgressCount": 1 };

                if (oldStatus === 'saved' && user.stats.savedCount > 0) {
                    statsUpdate["stats.savedCount"] = -1;
                } else if (oldStatus === 're-assigned' && user.stats.assignedCount > 0) {
                    statsUpdate["stats.assignedCount"] = -1;
                } else if (oldStatus === 'rejected' && user.stats.rejectedCount > 0) {
                    statsUpdate["stats.rejectedCount"] = -1;
                }

                await User.findByIdAndUpdate(resolvedUserId, { $inc: statsUpdate });
            }
        }

        // ⚡ SERIALIZATION FIX: Convert Mongoose Map to Plain Object cleanly
        let plainFormData = null;
        if (instance?.formData) {
            plainFormData = instance.formData instanceof Map 
                ? Object.fromEntries(instance.formData) // Converts Map to plain structure {}
                : JSON.parse(JSON.stringify(instance.formData)); // Fallback sanity check
        }

        return {
            success: true,
            data: { 
                ...JSON.parse(JSON.stringify(resume)), 
                formData: plainFormData // ✅ Safe serialization across wire boundary
            }
        };
    } catch (error) {
        console.error("Workspace Serialization Error:", error);
        return { success: false, error: error.message };
    }
}

export async function getReassignedResumes(userId) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();
        const results = await ResumeInstance.find({
            userId: resolvedUserId,
            status: { $in: ["re-assigned", "saved", "review"] }
        })
            .select("-formData")
            .populate("resumeId", "originalName fileUrl")
            .sort({ updatedAt: -1 })
            .lean();
        return { success: true, data: JSON.parse(JSON.stringify(results)) };
    } catch (error) {
        console.error("User: Error fetching re-assigned resumes ->", error);
        return { success: false, error: error.message };
    }
}

export async function getRejectedResumes(userId, options = null) {
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        const resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        if (!options) {
            const results = await ResumeInstance.find({
                userId: resolvedUserId,
                status: "rejected"
            })
                .select("-formData")
                .populate("resumeId", "originalName fileUrl")
                .sort({ updatedAt: -1 })
                .lean();

            return { success: true, data: JSON.parse(JSON.stringify(results)) };
        }

        const safeLimit = Math.min(Math.max(Number(options.limit) || 12, 1), 100);
        const safePage = Math.max(Number(options.page) || 1, 1);
        const skip = (safePage - 1) * safeLimit;
        const { empty, query } = await buildUserResumeSearchFilter(resolvedUserId, options.search || "");
        if (empty) {
            return { success: true, data: [], totalCount: 0, totalPages: 1, currentPage: 1 };
        }

        const fullQuery = { ...query, status: "rejected" };
        const [results, totalCount] = await Promise.all([
            ResumeInstance.find(fullQuery)
                .select("-formData")
                .populate("resumeId", "originalName fileUrl")
                .sort({ updatedAt: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),
            ResumeInstance.countDocuments(fullQuery),
        ]);

        return {
            success: true,
            data: JSON.parse(JSON.stringify(results)),
            totalCount,
            totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
            currentPage: safePage,
        };
    } catch (error) {
        console.error("User: Error fetching rejected resumes ->", error);
        return { success: false, error: error.message };
    }
}

/**
 * Permanently skips the current resume for this user and atomically assigns the next
 */
export async function skipResume(resumeId, userId) {
    let resolvedUserId = null;
    let claimedResumeId = null;
    try {
        const auth = await requireSelfOrAdmin(userId);
        if (!auth.ok) return { success: false, error: auth.error };
        resolvedUserId = auth.session.role === "admin" && userId ? userId : auth.session.userId;

        await connectDB();

        const user = await User.findById(resolvedUserId).select("endDate role stats").lean();
        if (!user) return { success: false, error: "User profile node not located." };

        const now = new Date();
        const expiry = new Date(user.endDate);
        expiry.setHours(23, 59, 59, 999);

        if (now > expiry && user.role !== "admin") {
            return {
                success: false,
                error: "Project Timeline Completed. New assignments are locked.",
            };
        }

        const skippedPrev = await ResumeInstance.findOneAndUpdate(
            {
                resumeId,
                userId: resolvedUserId,
                status: { $nin: ["skipped", "submitted", "approved"] },
            },
            {
                $set: {
                    status: "skipped",
                    formData: {},
                    isTouched: false,
                    updatedAt: new Date(),
                },
            },
            { new: false }
        ).select("status").lean();

        if (!skippedPrev) {
            const existing = await ResumeInstance.findOne({ resumeId, userId: resolvedUserId })
                .select("status")
                .lean();
            if (existing && (existing.status === "submitted" || existing.status === "approved")) {
                return { success: false, error: "Submitted resumes cannot be skipped." };
            }
            if (!existing) {
                await ResumeInstance.create({
                    resumeId,
                    userId: resolvedUserId,
                    status: "skipped",
                    formData: {},
                    isTouched: false,
                });
            }
        }

        const workedResumes = await ResumeInstance.find({ userId: resolvedUserId }).distinct("resumeId");

        const nextResume = await claimNextAvailableResume(workedResumes);

        if (!nextResume) {
            const statsUpdate = {};
            if (user.stats?.inProgressCount > 0) {
                statsUpdate["stats.inProgressCount"] = -1;
            }
            if (Object.keys(statsUpdate).length > 0) {
                await User.findByIdAndUpdate(resolvedUserId, { $inc: statsUpdate });
            }
            revalidatePath("/user");
            return {
                success: true,
                resumeId: null,
                message: "Resume skipped. No more resumes available right now.",
            };
        }

        claimedResumeId = nextResume._id;

        await Promise.all([
            ResumeInstance.create({
                userId: resolvedUserId,
                resumeId: nextResume._id,
                status: "in-progress",
                formData: {},
            }),
            User.findByIdAndUpdate(resolvedUserId, {
                $set: { "stats.inProgressCount": 1 }
            }),
        ]);

        revalidatePath("/user");
        return { success: true, resumeId: nextResume._id.toString() };

    } catch (error) {
        if (claimedResumeId) {
            await releaseClaimedResume(claimedResumeId);
        }
        console.error("Skip Resume Error:", error);

        if (error.code === 11000 && resolvedUserId) {
            const existing = await ResumeInstance.findOne({
                userId: resolvedUserId,
                status: "in-progress",
            }).lean();
            if (existing) {
                return { success: true, resumeId: existing.resumeId.toString() };
            }
        }
        return { success: false, error: "Internal database task swap failure." };
    }
}