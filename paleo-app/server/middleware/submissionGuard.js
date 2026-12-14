import { SettingModel } from '../models/Setting.js';
import { query } from '../lib/db.js';

/**
 * Guard middleware for cartel submissions.
 *
 * Checks:
 *  1. Whether anonymous submissions are allowed (allow_anonymous_submit setting)
 *  2. Whether the IP has exceeded the overall quota (max_submissions_per_ip_total)
 *  3. Whether the IP has exceeded the sliding-window quota (max_submissions_per_ip_window / submission_window_minutes)
 *
 * When the user is authenticated (req.user present), per-IP limits do not apply.
 */
export async function submissionGuard(req, res, next) {
  try {
    // Logged-in user → always allowed
    if (req.user) return next();

    // Honeypot: invisible trap field on the client. Filled in = almost certainly a bot.
    // The form has an <input name="website"> hidden with CSS; a human does not
    // see it, a scraper fills it in. A generic 400 is returned so no hint is
    // given about why it was rejected.
    if (req.body && typeof req.body.website === 'string' && req.body.website.trim() !== '') {
      return res.status(400).json({ error: 'Requête invalide.' });
    }

    const settings = await SettingModel.getCached();

    // Anonymous submissions disabled?
    if (settings.allow_anonymous_submit !== 'true') {
      return res.status(403).json({
        error: 'Les soumissions anonymes sont désactivées. Veuillez vous connecter.',
      });
    }

    // `req.ip` is resolved by Express through `trust proxy` (see server.js).
    // Avoids using the raw `x-forwarded-for` — a client can set its own header
    // and spoof the IP when the first value is taken.
    const ip = req.ip || 'unknown';

    const maxTotal  = parseInt(settings.max_submissions_per_ip_total,  10) || 10;
    const maxWindow = parseInt(settings.max_submissions_per_ip_window, 10) || 3;
    const windowMin = parseInt(settings.submission_window_minutes,     10) || 60;

    // Count the overall number of submissions for this IP
    const { rows: totalRows } = await query(
      'SELECT COUNT(*) AS cnt FROM cartels WHERE submitter_ip = ? AND created_by IS NULL',
      [ip]
    );
    const totalCount = Number(totalRows[0]?.cnt ?? 0);

    if (totalCount >= maxTotal) {
      return res.status(429).json({
        error: `Limite atteinte : maximum ${maxTotal} soumissions par adresse IP.`,
      });
    }

    // Count recent submissions (sliding window)
    const windowStart = new Date(Date.now() - windowMin * 60 * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');

    const { rows: windowRows } = await query(
      'SELECT COUNT(*) AS cnt FROM cartels WHERE submitter_ip = ? AND created_by IS NULL AND created_at >= ?',
      [ip, windowStart]
    );
    const windowCount = Number(windowRows[0]?.cnt ?? 0);

    if (windowCount >= maxWindow) {
      return res.status(429).json({
        error: `Trop de soumissions : maximum ${maxWindow} en ${windowMin} minutes par adresse IP.`,
      });
    }

    // Put the IP on the request so the controller can store it
    req.submitterIp = ip;
    next();
  } catch (err) {
    console.error('[submissionGuard]', err.message);
    // On a database error in the guard, let the request through (fail open)
    next();
  }
}
