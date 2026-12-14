/** Preview of the business emails (emailTemplates.js), without touching the database.
 *  Handy to tune the wording without triggering real events.
 *
 *  Usage: node server/scripts/preview_emails.js               → prints
 *         node server/scripts/preview_emails.js --send <mail> → also sends */
import 'dotenv/config';
import { renderEventEmail, TEMPLATED_TYPES } from '../services/emailTemplates.js';
import { subjectPrefix } from '../services/eventDispatcher.js';
import { sendMail } from '../services/mailer.js';

const sendTo = process.argv.includes('--send') ? process.argv[process.argv.indexOf('--send') + 1] : null;

// Representative data: same payload shapes as the controllers.
const cases = [
  {
    type: 'contact_message.created',
    summary: 'Marie Dupont — Panne sur la frise',
    payload: {
      name: 'Marie Dupont', email: 'marie.dupont@exemple.fr',
      subject: 'Panne sur la frise',
      message: 'Bonjour,\n\nLa frise ne charge plus depuis hier sur mon téléphone.\n\nMarie',
    },
  },
  {
    type: 'mission_application.created',
    summary: 'Jean Martin → Chantier participatif',
    payload: {
      name: 'Jean Martin', email: 'jean.martin@exemple.fr',
      mission_id: 'abc', mission_name: 'Chantier participatif',
      knowledge: "Je suis le projet depuis l'expo de 2024.",
    },
  },
  {
    type: 'cartel.submission_pending',
    summary: 'La pile de Bagdad',
    targetId: 'eb558ab8-e954-4838-83ca-eab3b96d2ac2',
    payload: { status: 'pending_review', anonymous: true },
  },
];

console.log('Types with a dedicated email:', TEMPLATED_TYPES.join(', '), '\n');

for (const c of cases) {
  const tpl = renderEventEmail(c);
  if (!tpl) { console.log(`✗ ${c.type}: no template rendered!\n`); continue; }
  const subject = `${subjectPrefix('[Paléo]', tpl.category)} ${tpl.subject}`;
  console.log('='.repeat(72));
  console.log('Subject  :', subject);
  console.log('Reply-To :', tpl.replyTo ? `${tpl.replyTo.name} <${tpl.replyTo.address}>` : '(none)');
  console.log('-'.repeat(72));
  console.log(tpl.text);
  if (sendTo) {
    const r = await sendMail({ to: sendTo, subject, text: tpl.text, replyTo: tpl.replyTo || undefined });
    console.log(r.sent ? `→ sent to ${sendTo}` : `→ NOT sent: ${r.error || 'skipped'}`);
  }
  console.log('');
}
