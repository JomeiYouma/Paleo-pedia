/**
 * emailTemplates.js
 * Business emails for the few event types a team actually reads: public
 * forms and visitor submissions. The other types keep the dispatcher's
 * generic format — fine for auditing, but unreadable in an inbox.
 *
 * A template receives the event context and returns:
 *   category : word injected into the subject prefix → "[Paléo · Contact]"
 *   subject  : the part of the subject AFTER the prefix
 *   text     : the email body
 *   replyTo  : optional — { name, address }: "Reply" writes to the visitor
 *
 * Adding a type = adding an entry here, nothing else to wire.
 */

const SIGNATURE = '— Notification automatique Paléo-Énergétique';

/**
 * Deep link into the app, only when PUBLIC_BASE_URL is set.
 * Without a link the page is named in plain words: better than a wrong URL.
 */
function appLink(path) {
  const base = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  return base ? base + path : null;
}

/** Joins the lines into an email body. `null` = line skipped, '' = blank line. */
const body = (lines) => lines.filter((l) => l !== null && l !== undefined).join('\n');

const templates = {

  'contact_message.created': ({ payload = {} }) => {
    const { name = '(anonyme)', email = '', subject = '', message = '' } = payload;
    const objet = subject || '(sans sujet)';
    return {
      category: 'Contact',
      subject: `${name} : « ${objet} »`,
      replyTo: email ? { name, address: email } : null,
      text: body([
        `${name} <${email}> a écrit via le formulaire de contact.`,
        '',
        `Objet : ${objet}`,
        '',
        message,
        '',
        '---',
        email ? 'Réponds directement à ce mail : la réponse part vers son adresse.' : null,
        SIGNATURE,
      ]),
    };
  },

  'mission_application.created': ({ payload = {} }) => {
    const { name = '(anonyme)', email = '', mission_name, knowledge } = payload;
    const mission = mission_name || 'mission non précisée';
    return {
      category: 'Candidature',
      subject: `${name} → ${mission}`,
      replyTo: email ? { name, address: email } : null,
      text: body([
        `${name} <${email}> candidate à « ${mission} ».`,
        '',
        'Connaissance du projet :',
        knowledge || '(non renseignée)',
        '',
        '---',
        email ? 'Réponds directement à ce mail : la réponse part vers son adresse.' : null,
        SIGNATURE,
      ]),
    };
  },

  // "Classic" submission: visitor not logged in, on the main site.
  // Not to be confused with cartel.subsite_submitted (subsite → main).
  'cartel.submission_pending': ({ summary, targetId }) => {
    const titre = summary || '(sans titre)';
    const lien = appLink('/app/manage/pending');
    return {
      category: 'Cartel à modérer',
      subject: `« ${titre} »`,
      text: body([
        'Un visiteur a proposé un cartel sur le site principal.',
        '',
        `Titre : ${titre}`,
        '',
        'Il attend une modération dans Gérer les cartels → onglet « ⏳ En attente ».',
        lien ? '' : null,
        lien,
        '',
        `Référence : ${targetId || '—'}`,
        SIGNATURE,
      ]),
    };
  },
};

/**
 * Renders an event's email, or null when no template exists for this type
 * (the caller then falls back to the generic format).
 * A template that throws must never lose the notification.
 */
export function renderEventEmail(ctx = {}) {
  const build = templates[ctx.type];
  if (!build) return null;
  try {
    return build(ctx);
  } catch (err) {
    console.error(`[emailTemplates] render failed (${ctx.type}):`, err.message);
    return null;
  }
}

/** Types that have a dedicated email — exported for docs and tests. */
export const TEMPLATED_TYPES = Object.keys(templates);
