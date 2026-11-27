import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const globalForSec = globalThis as unknown as {
  __flagguardRuntimeSecret?: string;
  __flagguardRateMap?: Map<string, number[]>;
};

export function getSessionSecret(): string {
  if (process.env.FLAGGUARD_SESSION_SECRET && process.env.FLAGGUARD_SESSION_SECRET.length >= 16) {
    return process.env.FLAGGUARD_SESSION_SECRET;
  }
  if (!globalForSec.__flagguardRuntimeSecret) {
    globalForSec.__flagguardRuntimeSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForSec.__flagguardRuntimeSecret;
}

export function getAdminPassword(): string {
  return process.env.FLAGGUARD_ADMIN_PASSWORD || '';
}

export function getApiKey(): string {
  return process.env.FLAGGUARD_API_KEY || '';
}

export function getWebhookSecret(): string {
  return process.env.FLAGGUARD_WEBHOOK_SECRET || 'flagguard-webhook-secret';
}

export function getAlertSecret(): string {
  return process.env.FLAGGUARD_ALERT_SECRET || '';
}

export function isAuthConfigured(): boolean {
  return Boolean(getAdminPassword() || getApiKey());
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyFlagsmithSignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = getWebhookSecret();
  if (!secret) return true;
  if (!signatureHeader) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return safeEqual(expected, signatureHeader.trim());
}

export function checkRateLimit(bucket: string, key: string, maxRequests: number, windowMs: number): boolean {
  if (!globalForSec.__flagguardRateMap) {
    globalForSec.__flagguardRateMap = new Map();
  }
  const fullKey = `${bucket}:${key}`;
  const now = Date.now();
  const list = (globalForSec.__flagguardRateMap.get(fullKey) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxRequests) {
    globalForSec.__flagguardRateMap.set(fullKey, list);
    return false;
  }
  list.push(now);
  globalForSec.__flagguardRateMap.set(fullKey, list);
  return true;
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    // Block AWS/cloud metadata 169.254.0.0/16, 0.0.0.0/8, loopback 127.0.0.0/8, private 10/8, 172.16/12, 192.168/16
    if (a === 169 && b === 254) return true;
    if (a === 0 || a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::' || norm.startsWith('fe80:') || norm.startsWith('fc') || norm.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

const ALLOWED_INTERNAL_HOSTS = new Set(['flagsmith', 'demo-app', 'flagguard', 'flagguard.local']);

export async function assertSafeOutboundUrl(rawUrl: string, allowInternalDocker = false): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'metadata.google.internal' || host === 'metadata' || host === '169.254.169.254') {
    throw new Error('Metadata service hostnames are blocked');
  }

  if (allowInternalDocker && ALLOWED_INTERNAL_HOSTS.has(host)) {
    return parsed;
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error(`Blocked private or link-local IP address: ${host}`);
    }
    return parsed;
  }

  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (allowInternalDocker) return parsed;
    throw new Error('Loopback hostnames are blocked for outbound webhooks');
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isBlockedIp(entry.address)) {
        throw new Error(`Hostname ${host} resolves to blocked IP ${entry.address}`);
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('blocked IP')) throw err;
  }

  return parsed;
}
