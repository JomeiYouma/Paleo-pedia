/**
 * eventDispatcher.js
 * Single entry point for logging application events.
 *
 *   - INSERT into event_logs (always)
 *   - If event_email_config[type].enabled, send an email (asynchronous, non-blocking)
 *
 * Meant to be called fire-and-forget from controllers:
 *
 *   dispatchEvent({ type, req, targetId, summary, payload }).catch(() => {});
 *
 * The dispatcher swallows its own errors (logs to the console but never
 * rethrows), so it never fails the business action it instruments.
 */

import { EventLogModel }         from '../models/EventLog.js';
import { EventEmailConfigModel } from '../models/EventEmailConfig.js';
import { sendMail }              from './mailer.js';
import { renderEventEmail }      from './emailTemplates.js';

/**
 * @param {object} args
 * @param {string} args.type        - event type id (cartel.created, etc.)
 * @param {object} [args.req]       - express req (actor taken from req.user)
 * @param {string} [args.actorId]
 * @param {string} [args.actorEmail]
 * @param {string} [args.targetId]
 * @param {string} [args.subsiteId]
 * @param {string} [args.summary]   - short text (cartel title, user email…)
 * @param {object} [args.payload]   - JSON details (old/new values, etc.)
 */
export async function dispatchEvent({ type, req, actorId, actorEmail, targetId, subsiteId, summary = '', payload = null } = {}) {
  if (!type) return;

  // Take the actor from req.user when given
  let aId = actorId ?? null;
  let aEmail = actorEmail ?? null;
  if (req?.user) {
    aId = aId ?? req.user.id ?? null;
    aEmail = aEmail ?? req.user.email ?? null;
  }

  // 1) Always log to the database
  try {
    await EventLogModel.insert({
      type,
      actorId: aId,
      actorEmail: aEmail,
      subsiteId: subsiteId ?? null,
      targetId: targetId ?? null,
      summary,
      payload,
    });
  } catch (err) {
    console.error(`[eventDispatcher] log INSERT failed (${type}) :`, err.message);
    return; // If the INSERT fails, do not attempt the email (likely a database problem)
  }

  // 2) Email — non-blocking, errors caught internally
  try {
    const cfg = await EventEmailConfigModel.get(type);
    if (!cfg || !cfg.enabled || !cfg.recipient) return;

    // Dedicated email if this type has one (forms, submissions), otherwise
    // the generic audit format.
    const tpl = renderEventEmail({ type, summary, payload, actorEmail: aEmail, targetId, subsiteId });

    const prefix  = subjectPrefix(cfg.subject_prefix, tpl?.category);
    const subject = `${prefix} ${tpl ? tpl.subject : humanLabel(type) + (summary ? ' — ' + summary : '')}`;
    const text    = tpl ? tpl.text : genericBody({ type, summary, aEmail, targetId, subsiteId, payload });

    // fire-and-forget: not awaited so the HTTP response is not blocked
    sendMail({
      to: cfg.recipient,
      subject,
      text,
      replyTo: tpl?.replyTo || undefined,
      markAsSpam: !!cfg.mark_as_spam,
    }).catch(err => console.error('[eventDispatcher] mail :', err.message));
  } catch (err) {
    console.error(`[eventDispatcher] email lookup failed (${type}) :`, err.message);
  }
}

const DEFAULT_PREFIX = '[Paléo]';

/**
 * Subject prefix. A prefix customised by the admin (Configuration emails)
 * always wins; when left at the default, the template's category is added
 * → "[Paléo · Contact]", to sort at a glance in the inbox.
 * Exported so scripts/preview_emails.js shows the real subject.
 */
export function subjectPrefix(configured, category) {
  const p = String(configured || '').trim();
  if (p && p !== DEFAULT_PREFIX) return p;
  return category ? `[Paléo · ${category}]` : DEFAULT_PREFIX;
}

/** Generic format: exhaustive for auditing, no claim to readability. */
function genericBody({ type, summary, aEmail, targetId, subsiteId, payload }) {
  return [
    `Événement : ${type}`,
    summary   ? `Résumé : ${summary}` : null,
    aEmail    ? `Acteur : ${aEmail}` : null,
    targetId  ? `Cible : ${targetId}` : null,
    subsiteId ? `Sous-site : ${subsiteId}` : null,
    payload ? '\nDétails :\n' + JSON.stringify(payload, null, 2) : null,
    '',
    `— Notification automatique Paléo-Énergétique`,
  ].filter(Boolean).join('\n');
}

/** Turns "cartel.published" into "Cartel published" for the email subject. */
function humanLabel(type) {
  const [scope, action] = String(type).split('.');
  if (!action) return type;
  return scope.charAt(0).toUpperCase() + scope.slice(1) + ' / ' + action.replace(/_/g, ' ');
}
