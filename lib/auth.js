import crypto from "crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import connectDB from "@/lib/db";
import User from "@/models/User";

export const SESSION_COOKIE_NAME = "session_token";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getSessionSecret() {
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("NEXTAUTH_SECRET environment variable is not configured.");
  }
  return secret;
}

export function createSessionToken(userId, role) {
  const payload = {
    userId: String(userId),
    role: String(role),
    exp: Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
      .update(payloadB64)
      .digest("base64url");

    const sigBuf = Buffer.from(sigB64, "utf8");
    const expectedBuf = Buffer.from(expectedSig, "utf8");
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!payload?.userId || !payload?.role || !payload?.exp) return null;
    if (Date.now() > Number(payload.exp)) return null;

    return {
      userId: String(payload.userId),
      role: String(payload.role),
    };
  } catch {
    return null;
  }
}

/**
 * Per-request memoized session lookup: verifies signed cookie AND validates live DB user once per request.
 */
export const getServerSessionUser = cache(async () => {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const verified = verifySessionToken(token);
    if (!verified) return null;

    await connectDB();
    const user = await User.findById(verified.userId)
      .select("role isActive name email stats kycStatus bankDetailsStatus endDate startDate createdAt loginId")
      .lean();

    if (!user) return null;
    if (user.role === "user" && !user.isActive) return null;

    return user;
  } catch (error) {
    if (error?.digest === "DYNAMIC_SERVER_USAGE") {
      throw error;
    }
    console.error("[Auth] Session verification failed:", error.message);
    return null;
  }
});

export async function getServerSession() {
  const user = await getServerSessionUser();
  if (!user) return null;

  return {
    userId: user._id.toString(),
    role: user.role,
    isActive: Boolean(user.isActive),
    name: user.name,
    loginId: user.loginId || null,
  };
}

export async function requireAuth(allowedRoles = null) {
  const session = await getServerSession();
  if (!session) {
    return { ok: false, error: "Unauthorized: Please sign in again." };
  }
  if (Array.isArray(allowedRoles) && !allowedRoles.includes(session.role)) {
    return { ok: false, error: "Forbidden: Insufficient permissions." };
  }
  return { ok: true, session };
}

export async function requireAdmin() {
  return requireAuth(["admin"]);
}

export async function requireSelfOrAdmin(targetUserId) {
  const auth = await requireAuth(["user", "admin"]);
  if (!auth.ok) return auth;

  if (
    auth.session.role !== "admin" &&
    (!targetUserId || String(targetUserId) !== auth.session.userId)
  ) {
    return { ok: false, error: "Forbidden: You cannot access another user's records." };
  }

  return auth;
}
