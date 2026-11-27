import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import {
  getApiKey,
  getSessionSecret,
  isAuthConfigured,
  safeEqual,
} from './security-core';

export * from './security-core';

export const SESSION_COOKIE_NAME = 'flagguard_session';

export function createSessionToken(): string {
  const exp = Date.now() + 24 * 60 * 60 * 1000;
  const payload = `admin:${exp}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('hex');
  return `${payload}:${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(':');
  if (parts.length !== 3) return false;
  const [role, expStr, sig] = parts;
  if (role !== 'admin') return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(`${role}:${expStr}`).digest('hex');
  return safeEqual(sig, expected);
}

export async function isAuthenticatedRequest(req?: Request): Promise<boolean> {
  if (!isAuthConfigured()) {
    return true;
  }
  if (req) {
    const authHeader = req.headers.get('authorization') || '';
    const apiKey = getApiKey();
    if (apiKey && authHeader.startsWith('Bearer ')) {
      const provided = authHeader.slice(7).trim();
      if (safeEqual(provided, apiKey)) return true;
    }
    const headerKey = req.headers.get('x-flagguard-key') || '';
    if (apiKey && headerKey && safeEqual(headerKey, apiKey)) return true;
  }

  try {
    const store = await cookies();
    const cookieVal = store.get(SESSION_COOKIE_NAME)?.value;
    if (verifySessionToken(cookieVal)) return true;
  } catch {
    // ignore outside request context
  }
  return false;
}
