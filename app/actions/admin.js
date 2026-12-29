// app/actions/admin.js
"use server";

import mongoose from "mongoose";
import connectDB from "@/lib/db";
import User from "@/models/User";
import Resume from "@/models/Resume";
import ResumeInstance from "@/models/ResumeInstance";
import Kyc from "@/models/Kyc";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializePlain(data) {
  return JSON.parse(JSON.stringify(data));
}

function serializeFormData(formData) {
  if (!formData) return {};
  if (formData instanceof Map) return Object.fromEntries(formData);
  return JSON.parse(JSON.stringify(formData));
}

/**
 * Fetch users directory safely with projection (kept for legacy callers)
 */
export async function getAllUsers() {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const users = await User.find({ role: "user" })
      .select("name email phone loginId password isActive startDate endDate kycStatus bankDetailsStatus stats createdAt")
      .sort({ createdAt: -1 })
      .lean();

    return {
      success: true,
      data: serializePlain(users),
      count: users.length
    };
  } catch (error) {
    console.error("Admin: Error fetching users ->", error);
    return { success: false, error: "Failed to fetch users directory." };
  }
}

/**
 * Server-paginated & server-filtered users directory
 */
export async function getUsersPaginated({
  page = 1,
  limit = 25,
  search = "",
  status = "all",
  kyc = "all",
  bank = "all",
  endDateFrom = "",
  endDateTo = "",
  sortBy = "name",
  sortDir = "asc",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safePage = Math.max(Number(page) || 1, 1);
    const skip = (safePage - 1) * safeLimit;

    const query = { role: "user" };
    const cleanSearch = search?.trim();
    if (cleanSearch) {
      const regex = new RegExp(escapeRegex(cleanSearch), "i");
      query.$or = [{ name: regex }, { loginId: regex }, { email: regex }];
    }

    if (status === "active") query.isActive = true;
    else if (status === "blocked") query.isActive = false;

    if (kyc !== "all") {
      if (kyc === "pending") {
        query.$and = [...(query.$and || []), { $or: [{ kycStatus: "pending" }, { kycStatus: { $exists: false } }] }];
      } else {
        query.kycStatus = kyc;
      }
    }

    if (bank !== "all") {
      if (bank === "pending") {
        query.$and = [...(query.$and || []), { $or: [{ bankDetailsStatus: "pending" }, { bankDetailsStatus: { $exists: false } }] }];
      } else {
        query.bankDetailsStatus = bank;
      }
    }

    if (endDateFrom || endDateTo) {
      query.endDate = {};
      if (endDateFrom) query.endDate.$gte = new Date(endDateFrom);
      if (endDateTo) query.endDate.$lte = new Date(endDateTo);
    }

    const dir = sortDir === "desc" ? -1 : 1;
    const sortMap = {
      name: { name: dir },
      endDate: { endDate: dir },
      approved: { "stats.approvedCount": dir },
      joinDate: { createdAt: dir },
    };
    const sortSpec = sortMap[sortBy] || { name: 1 };

    const [users, filteredCount, totalUsers, activeUsers] = await Promise.all([
      User.find(query)
        .select("name email phone loginId password isActive startDate endDate kycStatus bankDetailsStatus stats createdAt")
        .sort(sortSpec)
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      User.countDocuments(query),
      User.countDocuments({ role: "user" }),
      User.countDocuments({ role: "user", isActive: true }),
    ]);

    return {
      success: true,
      data: serializePlain(users),
      totalCount: filteredCount,
      totalPages: Math.max(1, Math.ceil(filteredCount / safeLimit)),
      currentPage: safePage,
      counts: {
        total: totalUsers,
        active: activeUsers,
        blocked: Math.max(0, totalUsers - activeUsers),
      },
    };
  } catch (error) {
    console.error("Admin: Error fetching paginated users ->", error);
    return { success: false, error: "Failed to fetch users directory." };
  }
}

export async function exportUsersByIds(userIds) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    if (!Array.isArray(userIds) || userIds.length === 0) {
      return { success: true, data: [] };
    }
    await connectDB();

    const users = await User.find({ _id: { $in: userIds }, role: "user" })
      .select("name email phone loginId password isActive endDate kycStatus bankDetailsStatus stats createdAt")
      .lean();

    return { success: true, data: serializePlain(users) };
  } catch (error) {
    console.error("Admin Export Users Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Master Access and Project Timeline Duration Manager
 */
export async function manageUserAccess(userId, updates) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, message: auth.error };
    await connectDB();

    const user = await User.findById(userId).select("endDate").lean();
    if (!user) return { success: false, message: "Target user node not located." };

    let updateFields = {};

    if (typeof updates.isActive !== 'undefined') {
      updateFields.isActive = updates.isActive;
    }

    if (updates.daysToAdd) {
      const currentEnd = new Date(user.endDate || new Date());
      currentEnd.setDate(currentEnd.getDate() + updates.daysToAdd);
      updateFields.endDate = currentEnd;
    }

    if (updates.fixedEndDate) {
      updateFields.endDate = new Date(updates.fixedEndDate);
    }

    await User.findByIdAndUpdate(userId, { $set: updateFields });

    revalidatePath("/admin/users");
    return { success: true, message: "User access parameters updated successfully." };
  } catch (error) {
    console.error("Admin Access Update Error:", error);
    return { success: false, message: error.message };
  }
}

/**
 * Fetch a single ResumeInstance record by ID for review pages
 */
export async function getAdminReportById(instanceId) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    if (!instanceId || !mongoose.Types.ObjectId.isValid(instanceId)) {
      return { success: false, error: "Invalid record ID." };
    }

    await connectDB();

    const item = await ResumeInstance.findById(instanceId)
      .populate("resumeId", "originalName fileUrl")
      .populate("userId", "name email loginId")
      .lean();

    if (!item) {
      return { success: false, error: "Record not found." };
    }

    return {
      success: true,
      data: {
        ...serializePlain(item),
        formData: serializeFormData(item.formData),
      },
    };
  } catch (error) {
    console.error("Admin Single Fetch Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Get Submitted Reports (kept for legacy callers)
 */
export async function getAdminReports(statusFilter = ["submitted", "approved", "rejected", "review"]) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const results = await ResumeInstance.find({ status: { $in: statusFilter } })
      .populate("resumeId", "originalName fileUrl")
      .populate("userId", "name email loginId")
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();

    return { success: true, data: serializePlain(results) };
  } catch (error) {
    console.error("Admin Fetch Error:", error);
    return { success: false, error: error.message };
  }
}

async function buildResumeInstanceSearchFilter(search, userFilter) {
  const query = {};
  if (userFilter && userFilter !== "all" && mongoose.Types.ObjectId.isValid(userFilter)) {
    query.userId = new mongoose.Types.ObjectId(userFilter);
  }

  const cleanSearch = search?.trim();
  if (cleanSearch) {
    const regex = new RegExp(escapeRegex(cleanSearch), "i");
    const [matchingResumes, matchingUsers] = await Promise.all([
      Resume.find({ originalName: regex }).select("_id").lean(),
      userFilter && userFilter !== "all"
        ? Promise.resolve([])
        : User.find({ $or: [{ name: regex }, { email: regex }, { loginId: regex }] }).select("_id").lean(),
    ]);

    const orClauses = [];
    if (matchingResumes.length > 0) {
      orClauses.push({ resumeId: { $in: matchingResumes.map((r) => r._id) } });
    }
    if (matchingUsers.length > 0) {
      orClauses.push({ userId: { $in: matchingUsers.map((u) => u._id) } });
    }

    if (orClauses.length === 0) {
      return { empty: true, query };
    }
    query.$or = orClauses;
  }

  return { empty: false, query };
}

/**
 * Server-paginated & server-filtered Review Portal / Submitted reports
 */
export async function getAdminReportsPaginated({
  page = 1,
  limit = 25,
  status = "submitted",
  userId = "all",
  search = "",
  sortBy = "newest",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safePage = Math.max(Number(page) || 1, 1);
    const skip = (safePage - 1) * safeLimit;

    const allowedTabs = ["submitted", "approved", "rejected", "review"];
    const targetStatus = allowedTabs.includes(status) ? status : "submitted";

    const { empty, query: searchFilter } = await buildResumeInstanceSearchFilter(search, userId);

    const sortSpec =
      sortBy === "oldest" ? { updatedAt: 1 } : { updatedAt: -1 };

    const tabCountMatch = {};
    if (searchFilter.userId) tabCountMatch.userId = searchFilter.userId;
    if (searchFilter.$or) tabCountMatch.$or = searchFilter.$or;

    const listQuery = { ...searchFilter, status: targetStatus };

    const [items, totalCount, countsRaw, usersList] = await Promise.all([
      empty
        ? Promise.resolve([])
        : ResumeInstance.find(listQuery)
            .select("-formData")
            .populate("resumeId", "originalName fileUrl")
            .populate("userId", "name email loginId")
            .sort(sortSpec)
            .skip(skip)
            .limit(safeLimit)
            .lean(),
      empty ? Promise.resolve(0) : ResumeInstance.countDocuments(listQuery),
      empty
        ? Promise.resolve([])
        : ResumeInstance.aggregate([
            { $match: { ...tabCountMatch, status: { $in: allowedTabs } } },
            { $group: { _id: "$status", count: { $sum: 1 } } },
          ]),
      User.find({ role: "user" }).select("name").sort({ name: 1 }).lean(),
    ]);

    const tabCounts = { submitted: 0, approved: 0, rejected: 0, review: 0 };
    for (const row of countsRaw) {
      if (tabCounts[row._id] !== undefined) tabCounts[row._id] = row.count;
    }

    let finalItems = serializePlain(items);
    if (sortBy === "alphabetical") {
      finalItems.sort((a, b) =>
        (a.resumeId?.originalName || "").localeCompare(b.resumeId?.originalName || "")
      );
    }

    return {
      success: true,
      data: finalItems,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
      currentPage: safePage,
      tabCounts,
      usersList: usersList.map((u) => ({ id: u._id.toString(), name: u.name })),
    };
  } catch (error) {
    console.error("Admin Paginated Reports Error:", error);
    return { success: false, error: error.message };
  }
}

export async function exportAdminReportsData({
  ids = null,
  statuses = ["submitted", "approved", "rejected", "review"],
  userId = "all",
  search = "",
  sortBy = "newest",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    let query;
    if (Array.isArray(ids) && ids.length > 0) {
      query = { _id: { $in: ids } };
    } else {
      const { empty, query: searchFilter } = await buildResumeInstanceSearchFilter(search, userId);
      if (empty) return { success: true, data: [] };
      query = { ...searchFilter, status: { $in: statuses } };
    }

    const sortSpec = sortBy === "oldest" ? { updatedAt: 1 } : { updatedAt: -1 };
    const rows = await ResumeInstance.find(query)
      .populate("resumeId", "originalName")
      .populate("userId", "name email")
      .sort(sortSpec)
      .limit(1000)
      .lean();

    const serialized = rows.map((item) => ({
      ...serializePlain(item),
      formData: serializeFormData(item.formData),
    }));

    return { success: true, data: serialized };
  } catch (error) {
    console.error("Admin Export Reports Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * High-Speed Bulk Status Updates using updateMany + User.bulkWrite (no save() loops)
 */
export async function bulkUpdateResumeStatus(instanceIds, newStatus) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    const validStatuses = ["default", "in-progress", "submitted", "pending", "approved", "rejected", "re-assigned", "review"];
    if (!validStatuses.includes(newStatus)) {
      throw new Error("Invalid status update requested");
    }

    const uniqueIds = Array.from(new Set((instanceIds || []).map(String))).filter((id) =>
      mongoose.Types.ObjectId.isValid(id)
    );
    if (!uniqueIds.length) return { success: false, error: "No target instances located." };

    await connectDB();

    const instances = await ResumeInstance.find({
      _id: { $in: uniqueIds },
      status: { $ne: newStatus },
    })
      .select("_id userId status")
      .lean();

    if (!instances.length) {
      return { success: true, message: "No status changes required." };
    }

    const userStatsMap = {};
    const changedIds = [];

    for (const inst of instances) {
      changedIds.push(inst._id);
      const oldStatus = inst.status;
      const uId = inst.userId.toString();

      if (!userStatsMap[uId]) {
        userStatsMap[uId] = {};
      }
      if (oldStatus && oldStatus !== "default") {
        userStatsMap[uId][`stats.${oldStatus}Count`] = (userStatsMap[uId][`stats.${oldStatus}Count`] || 0) - 1;
      }
      if (newStatus && newStatus !== "default") {
        userStatsMap[uId][`stats.${newStatus}Count`] = (userStatsMap[uId][`stats.${newStatus}Count`] || 0) + 1;
      }
    }

    const userBulkOps = Object.entries(userStatsMap)
      .filter(([, increments]) => Object.keys(increments).length > 0)
      .map(([uId, increments]) => ({
        updateOne: {
          filter: { _id: new mongoose.Types.ObjectId(uId) },
          update: { $inc: increments },
        },
      }));

    await Promise.all([
      ResumeInstance.updateMany(
        { _id: { $in: changedIds }, status: { $ne: newStatus } },
        { $set: { status: newStatus, processedAt: new Date() } }
      ),
      userBulkOps.length > 0 ? User.bulkWrite(userBulkOps) : Promise.resolve(),
    ]);

    revalidatePath("/user");
    revalidatePath("/admin");

    return { success: true, message: `${changedIds.length} instances processed across synchronized terminals.` };
  } catch (error) {
    console.error("Admin Bulk Update Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Pull Unique Reassignable Resumes safely (legacy wrapper)
 */
export async function getReassignableResumes(targetUserId) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const [approvedInstances, userExistingInstances] = await Promise.all([
      ResumeInstance.find({ status: "approved" })
        .select("-formData")
        .populate("resumeId", "originalName fileUrl")
        .populate("userId", "name email loginId")
        .lean(),
      ResumeInstance.find({ userId: targetUserId })
        .select("resumeId")
        .lean(),
    ]);

    const touchedResumeIds = new Set(
      userExistingInstances.map(inst => inst.resumeId?.toString()).filter(Boolean)
    );

    const uniqueMap = new Map();
    for (const inst of approvedInstances) {
      if (!inst.resumeId?._id) continue;
      const rIdStr = inst.resumeId._id.toString();

      if (!uniqueMap.has(rIdStr)) {
        uniqueMap.set(rIdStr, {
          ...inst,
          isLocked: touchedResumeIds.has(rIdStr)
        });
      }
    }

    return {
      success: true,
      data: serializePlain(Array.from(uniqueMap.values()))
    };
  } catch (error) {
    console.error("Fetch Reassignable Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Server-paginated & server-searched Reassignable Resumes pool
 */
export async function getReassignableResumesPaginated({
  targetUserId,
  page = 1,
  limit = 20,
  search = "",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return { success: false, error: "Invalid target user ID." };
    }

    await connectDB();

    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const safePage = Math.max(Number(page) || 1, 1);

    const { empty, query: searchFilter } = await buildResumeInstanceSearchFilter(search, "all");
    if (empty) {
      return {
        success: true,
        data: [],
        totalCount: 0,
        availableCount: 0,
        totalPages: 1,
        currentPage: 1,
      };
    }

    const [approvedInstances, userExistingInstances] = await Promise.all([
      ResumeInstance.find({ ...searchFilter, status: "approved" })
        .select("resumeId userId status updatedAt")
        .populate("resumeId", "originalName fileUrl")
        .populate("userId", "name email loginId")
        .sort({ updatedAt: -1 })
        .lean(),
      ResumeInstance.find({ userId: targetUserId }).select("resumeId").lean(),
    ]);

    const touchedResumeIds = new Set(
      userExistingInstances.map((inst) => inst.resumeId?.toString()).filter(Boolean)
    );

    const uniqueList = [];
    const seenResumeIds = new Set();
    let availableCount = 0;

    for (const inst of approvedInstances) {
      if (!inst.resumeId?._id) continue;
      const rIdStr = inst.resumeId._id.toString();
      if (seenResumeIds.has(rIdStr)) continue;
      seenResumeIds.add(rIdStr);

      const isLocked = touchedResumeIds.has(rIdStr);
      if (!isLocked) availableCount++;
      uniqueList.push({ ...inst, isLocked });
    }

    const totalCount = uniqueList.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / safeLimit));
    const boundedPage = Math.min(safePage, totalPages);
    const start = (boundedPage - 1) * safeLimit;
    const pageData = uniqueList.slice(start, start + safeLimit);

    return {
      success: true,
      data: serializePlain(pageData),
      totalCount,
      availableCount,
      totalPages,
      currentPage: boundedPage,
    };
  } catch (error) {
    console.error("Fetch Paginated Reassignable Error:", error);
    return { success: false, error: error.message };
  }
}

export async function getTopAvailableReassignables({
  targetUserId,
  search = "",
  count = 10,
  excludeIds = [],
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      return { success: false, error: "Invalid target user ID." };
    }

    await connectDB();

    const safeCount = Math.min(Math.max(Number(count) || 0, 1), 200);
    const { empty, query: searchFilter } = await buildResumeInstanceSearchFilter(search, "all");
    if (empty) return { success: true, data: [] };

    const [approvedInstances, userExistingInstances] = await Promise.all([
      ResumeInstance.find({ ...searchFilter, status: "approved" })
        .select("resumeId userId status updatedAt")
        .populate("resumeId", "originalName fileUrl")
        .populate("userId", "name email loginId")
        .sort({ updatedAt: -1 })
        .lean(),
      ResumeInstance.find({ userId: targetUserId }).select("resumeId").lean(),
    ]);

    const touchedResumeIds = new Set(
      userExistingInstances.map((inst) => inst.resumeId?.toString()).filter(Boolean)
    );
    const excludedSet = new Set((excludeIds || []).map(String));
    const seenResumeIds = new Set();
    const picked = [];

    for (const inst of approvedInstances) {
      if (!inst.resumeId?._id) continue;
      const rIdStr = inst.resumeId._id.toString();
      if (seenResumeIds.has(rIdStr)) continue;
      seenResumeIds.add(rIdStr);

      if (touchedResumeIds.has(rIdStr)) continue;
      if (excludedSet.has(inst._id.toString())) continue;

      picked.push({ ...inst, isLocked: false });
      if (picked.length >= safeCount) break;
    }

    return { success: true, data: serializePlain(picked) };
  } catch (error) {
    console.error("Fetch Top Reassignable Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Execute Bulk Assignment Actions safely
 */
export async function executeBulkReassign(targetUserId, sourceInstances) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const missingFormSourceIds = sourceInstances
      .filter((inst) => inst._id && !inst.formData)
      .map((inst) => inst._id);

    const formMap = new Map();
    if (missingFormSourceIds.length > 0) {
      const sourceDocs = await ResumeInstance.find({ _id: { $in: missingFormSourceIds } })
        .select("formData")
        .lean();
      for (const doc of sourceDocs) {
        formMap.set(doc._id.toString(), doc.formData || {});
      }
    }

    const newInstances = sourceInstances.map(inst => ({
      resumeId: inst.resumeId?._id || inst.resumeId,
      userId: targetUserId,
      formData: inst.formData || formMap.get(String(inst._id)) || {},
      status: "re-assigned",
      isTouched: true,
      startedAt: new Date(),
    })).filter(inst => inst.resumeId);

    if (newInstances.length > 0) {
      await ResumeInstance.insertMany(newInstances);

      await User.findByIdAndUpdate(targetUserId, {
        $inc: {
          "stats.assignedCount": newInstances.length
        }
      });
    }

    revalidatePath("/admin/reassign");
    revalidatePath("/user");

    return { success: true, message: `Successfully allocated ${newInstances.length} resumes.` };
  } catch (error) {
    console.error("Bulk Re-assign Error:", error);
    if (error.code === 11000) {
      return { success: false, error: "One or more resumes are already assigned to this user." };
    }
    return { success: false, error: error.message };
  }
}

/**
 * Fetch Compliance Requests Directory Node Data (legacy)
 */
export async function getAllKycRequests() {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();
    const requests = await Kyc.find({})
      .populate("userId", "name email role loginId")
      .sort({ updatedAt: -1 })
      .lean();

    return { success: true, data: serializePlain(requests) };
  } catch (error) {
    console.error("Fetch Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Server-paginated & server-searched KYC review queue
 */
export async function getKycRequestsPaginated({
  page = 1,
  limit = 20,
  tab = "pending",
  search = "",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const safePage = Math.max(Number(page) || 1, 1);
    const skip = (safePage - 1) * safeLimit;

    const query =
      tab === "verified"
        ? { "documents.status": "verified", "bankDetails.status": "verified" }
        : { $or: [{ "documents.status": "pending" }, { "bankDetails.status": "pending" }] };

    const cleanSearch = search?.trim();
    if (cleanSearch) {
      const regex = new RegExp(escapeRegex(cleanSearch), "i");
      const matchingUsers = await User.find({
        $or: [{ name: regex }, { loginId: regex }],
      })
        .select("_id")
        .lean();

      if (matchingUsers.length === 0) {
        return {
          success: true,
          data: [],
          totalCount: 0,
          totalPages: 1,
          currentPage: 1,
        };
      }
      query.userId = { $in: matchingUsers.map((u) => u._id) };
    }

    const [requests, totalCount] = await Promise.all([
      Kyc.find(query)
        .populate("userId", "name email role loginId")
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      Kyc.countDocuments(query),
    ]);

    return {
      success: true,
      data: serializePlain(requests),
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
      currentPage: safePage,
    };
  } catch (error) {
    console.error("Fetch Paginated KYC Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * High-Performance Compliance Sync Engine
 */
export async function updateComplianceStatus(kycId, type, status, remarks = "") {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const updateKey = type === 'kyc' ? "documents.status" : "bankDetails.status";

    const updatedKyc = await Kyc.findByIdAndUpdate(
      kycId,
      {
        $set: {
          [updateKey]: status,
          adminRemarks: remarks?.trim() || "",
          lastUpdated: new Date()
        }
      },
      { new: true, runValidators: true }
    ).lean();

    if (!updatedKyc) {
      return { success: false, error: "Target compliance tracking document node not found." };
    }

    // KycSchema post('findOneAndUpdate') hook already synced kycStatus / bankDetailsStatus onto User
    revalidatePath("/admin/kycreview");
    revalidatePath("/user/profile");

    return {
      success: true,
      message: `System node verified compliance change to ${status.toUpperCase()}.`,
      updatedFields: {
        kycStatus: updatedKyc.documents?.status || "pending",
        bankDetailsStatus: updatedKyc.bankDetails?.status || "pending",
      }
    };
  } catch (error) {
    console.error("Critical Compliance Sync Fault:", error.message);
    return { success: false, error: "Internal transaction bridge dropped your request context." };
  }
}

/**
 * Core Live Analytics Node Aggregator (parallelized with $facet + Promise.all)
 */
export async function fetchAdminLiveStats() {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const latencyStart = Date.now();
    const [
      totalUploadedResumes,
      facetedStats,
      actionHistoryRaw,
      usersCount,
    ] = await Promise.all([
      Resume.countDocuments(),
      ResumeInstance.aggregate([
        {
          $facet: {
            statusCounts: [
              {
                $group: {
                  _id: null,
                  total: { $sum: 1 },
                  appr: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
                  rejt: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
                  revw: { $sum: { $cond: [{ $eq: ["$status", "review"] }, 1, 0] } },
                  prog: { $sum: { $cond: [{ $eq: ["$status", "in-progress"] }, 1, 0] } },
                  subm: { $sum: { $cond: [{ $eq: ["$status", "submitted"] }, 1, 0] } },
                  saved: { $sum: { $cond: [{ $eq: ["$status", "saved"] }, 1, 0] } },
                  skip: { $sum: { $cond: [{ $eq: ["$status", "skipped"] }, 1, 0] } },
                },
              },
            ],
            chartRaw: [
              {
                $match: {
                  createdAt: { $gte: sevenDaysAgo },
                  status: { $ne: "skipped" },
                },
              },
              {
                $group: {
                  _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                  count: { $sum: 1 },
                },
              },
              { $sort: { _id: 1 } },
            ],
          },
        },
      ]),
      ResumeInstance.find(
        { status: { $in: ["approved", "rejected"] } },
        { status: 1, updatedAt: 1, userId: 1, resumeId: 1 }
      )
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      User.countDocuments({ role: "user" }),
    ]);
    const latency = Date.now() - latencyStart;

    const data = facetedStats[0]?.statusCounts[0] || {
      total: 0, appr: 0, rejt: 0, revw: 0, prog: 0, subm: 0, saved: 0, skip: 0,
    };
    const chartRaw = facetedStats[0]?.chartRaw || [];

    const chartData = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split("T")[0];
      const found = chartRaw.find(r => r._id === key);
      chartData.push({ date: key, count: found?.count ?? 0 });
    }

    const actionHistory = actionHistoryRaw.map((item) => ({
      id: item._id.toString(),
      resumeId: item.resumeId?.toString() ?? "",
      userId: item.userId?.toString() ?? "",
      status: item.status,
      updatedAt: item.updatedAt?.toISOString() ?? "",
    }));

    const finalized = data.appr + data.rejt;
    const accuracy = finalized > 0 ? Math.round((data.appr / finalized) * 100) : 0;
    const adjustedTotalInstances = Math.max(0, data.total - data.skip);

    return {
      success: true,
      totalUploaded: totalUploadedResumes,
      totalResumes: adjustedTotalInstances,
      approved: data.appr,
      rejected: data.rejt,
      saved: data.saved,
      inProgress: data.prog,
      pending: data.subm,
      skipped: data.skip,
      globalAccuracy: accuracy,
      activeUsersCount: usersCount,
      chartData,
      latency,
      actionHistory,
    };
  } catch (err) {
    console.error("Action Error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Pull Auto Saved and Parked items cleanly (legacy wrapper)
 */
export async function getAdminSavedResumes(statusFilter = ["saved", "in-progress", "re-assigned", "review"]) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const results = await ResumeInstance.find({ status: { $in: statusFilter } })
      .populate("resumeId", "originalName fileUrl")
      .populate("userId", "name email")
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean();

    return { success: true, data: serializePlain(results) };
  } catch (error) {
    console.error("Admin Fetch Error:", error);
    return { success: false, error: error.message };
  }
}

/**
 * Server-paginated & server-filtered Saved Drafts
 */
export async function getAdminSavedResumesPaginated({
  page = 1,
  limit = 25,
  status = "all",
  userId = "all",
  search = "",
  sortBy = "newest",
} = {}) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok) return { success: false, error: auth.error };
    await connectDB();

    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
    const safePage = Math.max(Number(page) || 1, 1);
    const skip = (safePage - 1) * safeLimit;

    const defaultStatuses = ["saved", "in-progress", "re-assigned", "review"];
    const statusQuery =
      status && status !== "all"
        ? status
        : { $in: defaultStatuses };

    const { empty, query: searchFilter } = await buildResumeInstanceSearchFilter(search, userId);
    const listQuery = { ...searchFilter, status: statusQuery };
    const sortSpec = sortBy === "oldest" ? { updatedAt: 1 } : { updatedAt: -1 };

    const [items, totalCount, usersList] = await Promise.all([
      empty
        ? Promise.resolve([])
        : ResumeInstance.find(listQuery)
            .select("-formData")
            .populate("resumeId", "originalName fileUrl")
            .populate("userId", "name email")
            .sort(sortSpec)
            .skip(skip)
            .limit(safeLimit)
            .lean(),
      empty ? Promise.resolve(0) : ResumeInstance.countDocuments(listQuery),
      User.find({ role: "user" }).select("name").sort({ name: 1 }).lean(),
    ]);

    let finalItems = serializePlain(items);
    if (sortBy === "alphabetical") {
      finalItems.sort((a, b) =>
        (a.resumeId?.originalName || "").localeCompare(b.resumeId?.originalName || "")
      );
    }

    return {
      success: true,
      data: finalItems,
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / safeLimit)),
      currentPage: safePage,
      usersList: usersList.map((u) => ({ id: u._id.toString(), name: u.name })),
    };
  } catch (error) {
    console.error("Admin Paginated Saved Error:", error);
    return { success: false, error: error.message };
  }
}
