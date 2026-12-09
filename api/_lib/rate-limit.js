// In-memory rate limiting, with no outside service.
//
// The counters live in this function's memory. Vercel can run several copies
// at once, and each copy counts on its own, so the real ceiling can be a few
// times the limit. That still stops the abuse that actually happens: one
// script hammering one form.

const windows = new Map();
let lastSweep = 0;

function sweep(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, w] of windows) if (w.resetAt <= now) windows.delete(key);
}

/** Is this key already over its limit? Does not count anything. */
export function peek(key, { limit }) {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key);
  if (!w || w.resetAt <= now || w.count < limit) return { ok: true, retryAfter: 0 };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((w.resetAt - now) / 1000)) };
}

/** Count one request against this key, and say whether it was still within the limit. */
export function hit(key, { limit, windowMs }) {
  const now = Date.now();
  sweep(now);
  const w = windows.get(key);
  if (!w || w.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  w.count += 1;
  if (w.count <= limit) return { ok: true, retryAfter: 0 };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((w.resetAt - now) / 1000)) };
}

/** Forget a key, for example after a correct password. */
export function reset(key) {
  windows.delete(key);
}

/**
 * The visitor's internet address. Anything the visitor sends themselves lands
 * on the LEFT of X-Forwarded-For; Vercel adds the real address as the last
 * entry, so that is the one to trust.
 */
export function clientIp(req) {
  const list = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length > 0) return list[list.length - 1];
  return String(req.headers['x-real-ip'] || 'unknown');
}

/** "2 minutes", for a message a real person reads. */
export function waitText(seconds) {
  if (seconds <= 90) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const mins = Math.ceil(seconds / 60);
  return `${mins} minute${mins === 1 ? '' : 's'}`;
}

export const LIMITS = {
  /** Enquiries from one internet address. */
  inquiryPerIp10m: { limit: 3, windowMs: 10 * 60_000 },
  inquiryPerIpDay: { limit: 10, windowMs: 24 * 60 * 60_000 },
  /** Confirmation emails to one typed address, so nobody can flood someone else's inbox. */
  inquiryPerEmailDay: { limit: 3, windowMs: 24 * 60 * 60_000 },
  /** Wrong admin logins from one address, and from everyone together. */
  loginPerIp: { limit: 5, windowMs: 15 * 60_000 },
  loginAll: { limit: 20, windowMs: 15 * 60_000 },
};
