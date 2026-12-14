/**
 * uploadGuard — per-IP rate limit for anonymous image uploads.
 *
 * Authenticated users are not limited (cartel creation is itself gated by
 * permissions). Anonymous visitors are limited to
 * MAX_ANON_UPLOADS_PER_WINDOW uploads over a sliding window of WINDOW_MS.
 *
 * In-memory implementation: Map { ip → { count, windowStart } }. A server
 * restart resets it. Enough for single-instance hosting — a multi-instance
 * setup would need a shared store (Redis).
 */

const WINDOW_MS = 60 * 60 * 1000; // 1 heure
const MAX_ANON_UPLOADS_PER_WINDOW = 20;

const uploadsByIp = new Map();

// Lazy cleanup: every 100 requests, expired entries are purged
let tickSinceCleanup = 0;
function maybeCleanup(now) {
  if (++tickSinceCleanup < 100) return;
  tickSinceCleanup = 0;
  for (const [ip, entry] of uploadsByIp) {
    if (now - entry.windowStart > WINDOW_MS) uploadsByIp.delete(ip);
  }
}

export function uploadGuard(req, res, next) {
  // Authenticated users bypass the limit
  if (req.user) return next();

  const ip = req.ip || 'unknown';
  const now = Date.now();
  maybeCleanup(now);

  const entry = uploadsByIp.get(ip);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    uploadsByIp.set(ip, { count: 1, windowStart: now });
    return next();
  }

  entry.count++;
  if (entry.count > MAX_ANON_UPLOADS_PER_WINDOW) {
    return res.status(429).json({
      error: `Limite atteinte : maximum ${MAX_ANON_UPLOADS_PER_WINDOW} images par heure par adresse IP.`,
    });
  }
  next();
}
