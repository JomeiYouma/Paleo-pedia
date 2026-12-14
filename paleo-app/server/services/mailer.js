/**
 * mailer.js
 * nodemailer wrapper + shared SMTP transport.
 * Configuration through .env:
 *   MAIL_SMTP_HOST, MAIL_SMTP_PORT (default 587), MAIL_SMTP_SECURE (true|false),
 *   MAIL_SMTP_USER, MAIL_SMTP_PASS,
 *   MAIL_FROM (e.g. '"Paléo" <hello@atelier21.org>')
 *
 * When the SMTP configuration is incomplete, sendMail() is a no-op (console warning).
 * This keeps the app from crashing in dev when no SMTP server is configured.
 */

import nodemailer from 'nodemailer';

let transporterCache = null;
let warnedMissing = false;

function getTransporter() {
  if (transporterCache !== null) return transporterCache;

  const host = process.env.MAIL_SMTP_HOST;
  const user = process.env.MAIL_SMTP_USER;
  const pass = process.env.MAIL_SMTP_PASS;

  if (!host || !user || !pass) {
    if (!warnedMissing) {
      console.warn('[mailer] SMTP not configured (MAIL_SMTP_HOST/USER/PASS missing). Emails will not be sent.');
      warnedMissing = true;
    }
    transporterCache = false;  // false = no transport, but do not warn again
    return false;
  }

  const port   = parseInt(process.env.MAIL_SMTP_PORT || '587', 10);
  const secure = String(process.env.MAIL_SMTP_SECURE || (port === 465)).toLowerCase() === 'true';

  transporterCache = nodemailer.createTransport({
    host, port, secure,
    auth: { user, pass },
  });
  return transporterCache;
}

/**
 * Sends an email. Async fire-and-forget: never rejects (errors caught internally).
 * @param {object} args
 * @param {string} args.to
 * @param {string} args.subject
 * @param {string} args.text
 * @param {string} [args.html]
 * @param {string|{name:string,address:string}} [args.replyTo] - reply-to address
 * @param {boolean} [args.markAsSpam] - adds X-Spam-Flag: YES (handy for sorting rules)
 */
export async function sendMail({ to, subject, text, html, replyTo, markAsSpam = false }) {
  const transporter = getTransporter();
  if (!transporter) {
    // Deliberately loud: a send that was requested but cannot happen must leave
    // a trace. The startup warning goes unnoticed and a notification lost in
    // silence can stay lost for months.
    console.error(`[mailer] Send skipped, SMTP not configured: "${subject}" → ${to}`);
    return { skipped: true };
  }
  if (!to) return { skipped: true };

  try {
    const headers = {};
    if (markAsSpam) {
      headers['X-Spam-Flag'] = 'YES';
      headers['X-Spam-Marked-By'] = 'paleo-event-dispatcher';
    }
    const info = await transporter.sendMail({
      from: process.env.MAIL_FROM || process.env.MAIL_SMTP_USER,
      to,
      replyTo: replyTo || undefined,
      subject,
      text,
      html: html || undefined,
      headers,
    });
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    console.error('[mailer] Send failed:', err.message);
    return { error: err.message };
  }
}

/** For tests: resets the cache (forces the env vars to be read again). */
export function _resetTransporter() { transporterCache = null; warnedMissing = false; }
