/**
 * clickDigest.js
 * DAILY digest of clicks on the Stripe payment links.
 *
 * "Anti-spam" alternative to the per-event email (shop_item.checkout_click):
 * instead of one email per click, a superadmin can turn on a single daily
 * email listing, per IP address, the number of clicks and the products involved.
 * The email is ONLY sent if there was at least one click in the period.
 *
 * Configuration stored in the `settings` table (not an event type):
 *   - shop_click_digest_enabled    : '1' | '0'
 *   - shop_click_digest_recipient  : recipient email
 *   - shop_click_digest_last_sent  : ISO timestamp of the last send (internal)
 *
 * Trigger: in-process scheduler (startClickDigestScheduler), duplicate guard
 * in the database (last_sent) → survives restarts, never sends twice.
 * No external cron needed. A script (scripts/send_click_digest.js) allows an
 * optional manual/cron send.
 */

import { EventLogModel } from '../models/EventLog.js';
import { SettingModel }  from '../models/Setting.js';
import { sendMail }      from './mailer.js';

export const CLICK_EVENT_TYPE = 'shop_item.checkout_click';

const KEY_ENABLED   = 'shop_click_digest_enabled';
const KEY_RECIPIENT = 'shop_click_digest_recipient';
const KEY_LAST_SENT = 'shop_click_digest_last_sent';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Daily sending hour (0–23), configurable with CLICK_DIGEST_HOUR (default 8). */
function sendHour() {
  const h = parseInt(process.env.CLICK_DIGEST_HOUR ?? '8', 10);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : 8;
}

/** Reads the digest configuration from `settings`. */
export async function getDigestConfig() {
  const [enabled, recipient, lastSent] = await Promise.all([
    SettingModel.get(KEY_ENABLED),
    SettingModel.get(KEY_RECIPIENT),
    SettingModel.get(KEY_LAST_SENT),
  ]);
  return {
    enabled:   enabled === '1' || enabled === 'true',
    recipient: recipient || '',
    lastSent:  lastSent || null,
  };
}

/**
 * Updates the configuration. When switching from inactive to active, `last_sent`
 * is initialised to now so the FIRST digest goes out the next day (no
 * surprise catch-up of the last 24 h on activation).
 * @param {object} patch - { enabled?:boolean, recipient?:string }
 */
export async function setDigestConfig(patch = {}, now = new Date()) {
  const current = await getDigestConfig();
  const pairs = {};
  if ('recipient' in patch) pairs[KEY_RECIPIENT] = String(patch.recipient || '').slice(0, 255);
  if ('enabled' in patch) {
    pairs[KEY_ENABLED] = patch.enabled ? '1' : '0';
    if (patch.enabled && !current.enabled && !current.lastSent) {
      pairs[KEY_LAST_SENT] = now.toISOString();
    }
  }
  if (Object.keys(pairs).length) await SettingModel.setMany(pairs);
  return getDigestConfig();
}

/**
 * Aggregates a period's clicks into an email body, grouped by IP.
 * @returns {{ clicks:number, ips:number, text:string }|null} null when there is no click.
 */
export async function buildDigest({ since, until }) {
  // Low expected volume: fetch the window and aggregate in JS (the IP lives
  // in the JSON payload, not in an indexable column).
  const { items, total } = await EventLogModel.list({
    types: [CLICK_EVENT_TYPE],
    since: since.toISOString(),
    limit: 500,
  });
  // Upper bound: EventLogModel filters `created_at >= since`; the top is
  // bounded too so a click arriving AFTER the trigger is not counted.
  const rows = items.filter((it) => new Date(it.created_at) <= until);
  if (!rows.length) return null;

  const byIp = new Map(); // ip → { count, products: Map(label→n) }
  for (const it of rows) {
    const ip = (it.payload && it.payload.ip) || 'IP inconnue';
    if (!byIp.has(ip)) byIp.set(ip, { count: 0, products: new Map() });
    const g = byIp.get(ip);
    g.count += 1;
    const label = it.summary || (it.payload && it.payload.title) || '(article)';
    g.products.set(label, (g.products.get(label) || 0) + 1);
  }

  const ipsSorted = [...byIp.entries()].sort((a, b) => b[1].count - a[1].count);
  const lines = [];
  lines.push(`Période : du ${fmt(since)} au ${fmt(until)}`);
  lines.push('');
  lines.push(`${rows.length} clic(s) au total, ${byIp.size} adresse(s) IP.`);
  if (total > rows.length) lines.push(`(liste tronquée aux 500 événements les plus récents)`);
  lines.push('');
  for (const [ip, g] of ipsSorted) {
    lines.push(`• ${ip} — ${g.count} clic(s)`);
    const prods = [...g.products.entries()].sort((a, b) => b[1] - a[1]);
    for (const [label, n] of prods) lines.push(`    - ${label} ×${n}`);
  }
  lines.push('');
  lines.push('— Notification automatique Paléo-Énergétique');

  return { clicks: rows.length, ips: byIp.size, text: lines.join('\n') };
}

/**
 * Builds AND sends the digest if there are clicks in the period.
 * Sends nothing (and does not throw) when there is no click.
 * @returns {object} summary of what happened
 */
export async function sendClickDigest({ since, until, recipient }) {
  if (!recipient) return { skipped: 'no-recipient' };
  const digest = await buildDigest({ since, until });
  if (!digest) return { sent: false, clicks: 0 };

  // Same categorised prefix convention as event emails, so inbox sorting
  // rules work uniformly.
  const subject = `[Paléo · Boutique] Récap quotidien — ${digest.clicks} clic(s), ${digest.ips} IP`;
  await sendMail({ to: recipient, subject, text: digest.text });
  return { sent: true, clicks: digest.clicks, ips: digest.ips };
}

/**
 * Sends the digest if it is time and it has not been sent today.
 * Idempotent over the day thanks to `last_sent`. Called by the scheduler.
 */
export async function runClickDigestIfDue(now = new Date()) {
  const cfg = await getDigestConfig();
  if (!cfg.enabled || !cfg.recipient) return { skipped: 'disabled' };

  const threshold = new Date(now);
  threshold.setHours(sendHour(), 0, 0, 0);
  if (now < threshold) return { skipped: 'before-hour' };

  const lastSent = cfg.lastSent ? new Date(cfg.lastSent) : null;
  if (lastSent && lastSent >= threshold) return { skipped: 'already-today' };

  // Window: since the last run, otherwise a rolling 24 h on the first run.
  const since = lastSent || new Date(now.getTime() - DAY_MS);
  const result = await sendClickDigest({ since, until: now, recipient: cfg.recipient });
  // Mark the day as done even with 0 clicks (no second send on the same day).
  await SettingModel.set(KEY_LAST_SENT, now.toISOString());
  return result;
}

let _timer = null;

/**
 * Starts the in-process scheduler. Checks every 30 min whether today's digest
 * is due (including a catch-up ~1 min after boot, useful when the app
 * restarted after the sending hour). Non-blocking, swallows its errors.
 */
export function startClickDigestScheduler() {
  if (_timer) return; // idempotent (avoids a double timer if called twice)
  const tick = () => {
    runClickDigestIfDue().catch((e) => console.error('[clickDigest] tick :', e.message));
  };
  setTimeout(tick, 60_000);            // post-boot catch-up
  _timer = setInterval(tick, 30 * 60_000);
  if (typeof _timer.unref === 'function') _timer.unref(); // does not block a clean shutdown
}

function fmt(d) {
  // Readable French format without a dependency: "09/07/2026 08:00".
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
