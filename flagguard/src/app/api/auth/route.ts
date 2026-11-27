import { NextResponse } from 'next/server';
import {
  checkRateLimit,
  createSessionToken,
  getAdminPassword,
  getClientIp,
  isAuthConfigured,
  isAuthenticatedRequest,
  safeEqual,
  SESSION_COOKIE_NAME,
} from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const authenticated = await isAuthenticatedRequest(req);
  return NextResponse.json({
    authConfigured: isAuthConfigured(),
    authenticated,
  });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  if (!checkRateLimit('auth_login', ip, 10, 60_000)) {
    return NextResponse.json({ error: 'Too many login attempts. Try again in a minute.' }, { status: 429 });
  }

  const body = (await req.json().catch(() => ({}))) as { action?: string; password?: string };

  if (body.action === 'logout') {
    const res = NextResponse.json({ ok: true, authenticated: false });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  }

  const expected = getAdminPassword();
  if (!expected) {
    return NextResponse.json({ ok: true, authenticated: true });
  }

  if (!body.password || !safeEqual(String(body.password), expected)) {
    return NextResponse.json({ error: 'Invalid admin password' }, { status: 401 });
  }

  const token = createSessionToken();
  const res = NextResponse.json({ ok: true, authenticated: true });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: 60 * 60 * 24,
  });
  return res;
}
