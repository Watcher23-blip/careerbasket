// app/actions/auth.js
"use server";

import connectDB from "@/lib/db";
import User from "@/models/User";
import {
  generateLoginId,
  generateRandomPassword,
  validateEmail,
  validatePhone
} from "@/lib/utils";

import crypto from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sendSignupCredentialsEmail } from "@/lib/email";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
} from "@/lib/auth";

const RESEND_COOLDOWN_SECONDS = 60;
const PENDING_SIGNUP_COOKIE = "pending_signup_token";
const RESEND_COOLDOWN_COOKIE = "signup_resend_at";

const resendCooldownMap =
  globalThis.__signupResendCooldown ||
  (globalThis.__signupResendCooldown = new Map());

function getSigningKey() {
  if (process.env.NEXTAUTH_SECRET) {
    return process.env.NEXTAUTH_SECRET;
  }
  if (!globalThis.__ephemeralSignupSigningKey) {
    globalThis.__ephemeralSignupSigningKey = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__ephemeralSignupSigningKey;
}

function signPendingEmail(email) {
  const hmac = crypto
    .createHmac("sha256", getSigningKey())
    .update(email)
    .digest("hex");
  return `${email}|${hmac}`;
}

function verifyPendingEmail(token) {
  if (!token || typeof token !== "string") return null;
  const idx = token.lastIndexOf("|");
  if (idx <= 0) return null;
  const email = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto
    .createHmac("sha256", getSigningKey())
    .update(email)
    .digest("hex");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expectedBuf.length) return null;
  return crypto.timingSafeEqual(sigBuf, expectedBuf) ? email : null;
}

export async function registerUser(inputData) {
  try {
    await connectDB();

    // Universal data extractor: handles both native FormData and plain JSON objects seamlessly
    const name = (inputData instanceof FormData ? inputData.get('name') : inputData?.name)?.trim();
    const email = (inputData instanceof FormData ? inputData.get('email') : inputData?.email)?.trim();
    const phone = (inputData instanceof FormData ? inputData.get('phone') : inputData?.phone)?.trim();

    // 1. Strict input validation
    if (!name || name.length < 2) {
      return { success: false, error: "Please enter a valid name (min 2 chars)." };
    }
    if (!email || !validateEmail(email)) {
      return { success: false, error: "Please provide a valid email address." };
    }
    if (!phone || !validatePhone(phone)) {
      return { success: false, error: "Phone number must be exactly 10 digits." };
    }

    const normalizedEmail = email.toLowerCase();

    // 2. Prevent duplicate entries
    const existingUser = await User.findOne({
      $or: [{ email: normalizedEmail }, { phone: phone }]
    });

    if (existingUser) {
      return {
        success: false,
        error: "A workspace account with this email or phone number is already active."
      };
    }

    const loginId = generateLoginId();
    const rawPassword = generateRandomPassword();

    // 3. Save User securely to database
    await User.create({
      name,
      email: normalizedEmail,
      phone,
      loginId,
      password: rawPassword
    });

    // 4. Await credential email send and report real status back to client
    const emailResult = await sendSignupCredentialsEmail({
      name,
      email: normalizedEmail,
      loginId,
      rawPassword,
    });

    const now = Date.now();
    const cookieStore = await cookies();
    const pendingCookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 30, // 30 minutes to allow resend after signup
    };

    cookieStore.set(PENDING_SIGNUP_COOKIE, signPendingEmail(normalizedEmail), pendingCookieOptions);

    if (emailResult.ok) {
      resendCooldownMap.set(normalizedEmail, now);
      cookieStore.set(RESEND_COOLDOWN_COOKIE, String(now), pendingCookieOptions);
    }

    return {
      success: true,
      emailSent: emailResult.ok,
      email: normalizedEmail,
      cooldownSeconds: emailResult.ok ? RESEND_COOLDOWN_SECONDS : 0,
      message: emailResult.ok
        ? "Your registration was submitted and your credentials have been sent to your email."
        : `Account created, but we could not send your credentials email: ${emailResult.userMessage}`,
    };

  } catch (error) {
    if (error?.code === 11000) {
      return {
        success: false,
        error: "A workspace account with this email or phone number is already active.",
      };
    }
    console.error("Critical Registration Error:", error);
    return {
      success: false,
      error: "An internal cloud storage fault dropped connection. Please retry later."
    };
  }
}

export async function resendSignupEmail(emailInput) {
  try {
    const rawEmail = typeof emailInput === "string" ? emailInput.trim() : "";
    if (!rawEmail || !validateEmail(rawEmail)) {
      return { success: false, error: "Please provide a valid email address." };
    }

    const normalizedEmail = rawEmail.toLowerCase();
    const cookieStore = await cookies();
    const pendingToken = cookieStore.get(PENDING_SIGNUP_COOKIE)?.value;
    const verifiedEmail = verifyPendingEmail(pendingToken);

    if (!verifiedEmail || verifiedEmail !== normalizedEmail) {
      return {
        success: false,
        error: "Your signup session has expired. Please sign in or contact support.",
      };
    }

    const now = Date.now();
    const cookieSentAt = Number(cookieStore.get(RESEND_COOLDOWN_COOKIE)?.value || 0);
    const memorySentAt = resendCooldownMap.get(normalizedEmail) || 0;
    const lastSentAt = Math.max(cookieSentAt, memorySentAt);
    const elapsedSeconds = Math.floor((now - lastSentAt) / 1000);

    if (lastSentAt > 0 && elapsedSeconds < RESEND_COOLDOWN_SECONDS) {
      const remainingSeconds = RESEND_COOLDOWN_SECONDS - elapsedSeconds;
      return {
        success: false,
        remainingSeconds,
        error: `Please wait ${remainingSeconds}s before requesting another email.`,
      };
    }

    await connectDB();
    const user = await User.findOne({ email: normalizedEmail })
      .select("name email loginId password")
      .lean();

    if (!user) {
      return { success: false, error: "No matching registration record was found." };
    }

    const emailResult = await sendSignupCredentialsEmail({
      name: user.name,
      email: user.email,
      loginId: user.loginId,
      rawPassword: user.password,
    });

    if (!emailResult.ok) {
      return {
        success: false,
        cooldownSeconds: 15,
        error: emailResult.userMessage,
      };
    }

    const sentTime = Date.now();
    resendCooldownMap.set(normalizedEmail, sentTime);
    cookieStore.set(RESEND_COOLDOWN_COOKIE, String(sentTime), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 30,
    });

    return {
      success: true,
      cooldownSeconds: RESEND_COOLDOWN_SECONDS,
      message: `Credentials email re-sent to ${normalizedEmail}.`,
    };
  } catch (error) {
    console.error("[Signup Email] Resend Error:", error);
    return {
      success: false,
      error: "Unable to resend the email right now. Please try again shortly.",
    };
  }
}

export async function loginUser(formData) {
  try {
    await connectDB();
    const rawLoginId = formData.get('loginId');
    const rawPassword = formData.get('password');
    const loginId = typeof rawLoginId === 'string' ? rawLoginId.trim() : '';
    const password = typeof rawPassword === 'string' ? rawPassword : '';

    if (!loginId || !password) {
      return { success: false, message: "Please provide both ID and Password" };
    }

    // Fast unique-index lookups first, then collation fallback for legacy mixed-case IDs (no $regex)
    const normalizedUpper = loginId.toUpperCase();
    let user = await User.findOne({ loginId });
    if (!user && normalizedUpper !== loginId) {
      user = await User.findOne({ loginId: normalizedUpper });
    }
    if (!user) {
      user = await User.findOne({ loginId }).collation({ locale: "en", strength: 2 });
    }

    if (!user || password !== user.password) {
      return { success: false, message: "Invalid Terminal ID or password mapping parameters." };
    }

    if (user.role === "user" && !user.isActive) {
      return {
        success: false,
        message: "Your workstation instance is currently deactivated. Contact administration."
      };
    }

    const sessionToken = createSessionToken(user._id.toString(), user.role);
    const cookieStore = await cookies();
    const cookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    };

    cookieStore.set(SESSION_COOKIE_NAME, sessionToken, cookieOptions);
    cookieStore.set('role', user.role, cookieOptions);
    cookieStore.set('userId', user._id.toString(), cookieOptions);
    cookieStore.set('userName', user.name, cookieOptions);

    return { success: true, role: user.role };

  } catch (error) {
    console.error("Login Error:", error);
    return { success: false, message: "Something went wrong. Please try again." };
  }
}

export async function logoutUser() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
  cookieStore.delete("role");
  cookieStore.delete("userId");
  cookieStore.delete("userName");
  redirect("/login");
}