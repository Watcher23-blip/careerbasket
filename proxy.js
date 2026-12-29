import { NextResponse } from 'next/server';

const SESSION_COOKIE_NAME = 'session_token';

function decodeBase64Url(str) {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function verifySignedSession(token) {
  if (!token || typeof token !== 'string') return null;
  const secret = process.env.NEXTAUTH_SECRET?.trim();
  if (!secret) return null;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);

  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const sigBytes = decodeBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      encoder.encode(payloadB64)
    );
    if (!valid) return null;

    const payloadBytes = decodeBase64Url(payloadB64);
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!payload?.userId || !payload?.role || !payload?.exp) return null;
    if (Date.now() > Number(payload.exp)) return null;

    return { userId: String(payload.userId), role: String(payload.role) };
  } catch {
    return null;
  }
}

// Renamed from 'middleware' to 'proxy' for Next.js 16 compatibility
export async function proxy(request) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySignedSession(token);

  // 1. Require valid signed session for protected dashboard routes
  if (!session && (pathname.startsWith('/admin') || pathname.startsWith('/user'))) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // 2. Admin Protection: If verified role is NOT admin, block /admin routes
  if (pathname.startsWith('/admin') && session.role !== 'admin') {
    return NextResponse.redirect(new URL('/user', request.url));
  }

  // 3. User Protection: If verified role is NOT user, block /user routes
  if (pathname.startsWith('/user') && session.role !== 'user') {
    return NextResponse.redirect(new URL('/admin', request.url));
  }

  return NextResponse.next();
}

// Exclude Server Action POST requests (which carry `next-action` and verify auth
// inside the action itself) so proxy body-cloning does not buffer or truncate
// large multipart FormData uploads. Page navigations remain protected.
export const config = {
  matcher: [
    {
      source: '/admin/:path*',
      missing: [{ type: 'header', key: 'next-action' }],
    },
    {
      source: '/user/:path*',
      missing: [{ type: 'header', key: 'next-action' }],
    },
  ],
};