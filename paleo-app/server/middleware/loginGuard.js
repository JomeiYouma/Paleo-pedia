/**
 * loginGuard.js
 * Brute-force limiter for /api/auth/login.
 *
 * Same idea as submissionGuard / uploadGuard: in-memory counter per IP,
 * sliding window. Enough for a single instance. Counters are reset when the
 * server restarts — acceptable for this purpose.
 *
 * EVERY attempt per IP is counted (success and failure): a normal login
 * takes 1 to 3, so a generous limit does not bother legitimate users while
 * blocking credential stuffing.
 */
import { dispatchEvent } from '../services/eventDispatcher.js';

// Local helper: fire-and-forget logging (never blocking).
const dispatch = (args) => { dispatchEvent(args).catch(() => {}); };

const WINDOW_MS    = Number(process.env.LOGIN_WINDOW_MS)   || 15 * 60 * 1000; // 15 min
const MAX_ATTEMPTS = Number(process.env.LOGIN_MAX_ATTEMPTS) || 15;

const attempts = new Map(); // ip -> { count, resetAt }

export function loginRateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();

  // Lazy purge so the Map does not grow without bound.
  if (attempts.size > 10000) {
    for (const [k, v] of attempts) { if (now > v.resetAt) attempts.delete(k); }
  }

  let rec = attempts.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { count: 0, resetAt: now + WINDOW_MS };
    attempts.set(ip, rec);
  }
  rec.count += 1;

  if (rec.count > MAX_ATTEMPTS) {
    // Log only once, when the threshold is crossed — not on every following
    // request in the same window, otherwise an attack would flood the log.
    if (rec.count === MAX_ATTEMPTS + 1) {
      dispatch({ type: 'auth.locked_out', req, actorEmail: req.body?.email ?? null, summary: `IP ${ip}`, payload: { ip, email: req.body?.email ?? null, attempts: rec.count } });
    }
    const mins = Math.max(1, Math.ceil((rec.resetAt - now) / 60000));
    return res.status(429).json({
      error: `Trop de tentatives de connexion. Réessayez dans ${mins} minute(s).`,
    });
  }
  next();
}
