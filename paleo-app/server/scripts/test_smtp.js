/** Checks the SMTP configuration (MAIL_* in .env) and sends a test email.
 *  Usage: node server/scripts/test_smtp.js recipient@example.org
 *  Goes through the real mailer.js: what works here will work in the app. */
import 'dotenv/config';
import nodemailer from 'nodemailer';
import { sendMail } from '../services/mailer.js';

const to = process.argv[2];
if (!to) {
  console.error('Usage : node server/scripts/test_smtp.js destinataire@exemple.org');
  process.exit(1);
}

const host = process.env.MAIL_SMTP_HOST;
const user = process.env.MAIL_SMTP_USER;
const pass = process.env.MAIL_SMTP_PASS;
const port = parseInt(process.env.MAIL_SMTP_PORT || '587', 10);
const secure = String(process.env.MAIL_SMTP_SECURE || (port === 465)).toLowerCase() === 'true';

console.log('— Configuration read from .env —');
console.log('  MAIL_SMTP_HOST :', host || '(empty)');
console.log('  MAIL_SMTP_PORT :', port, secure ? '(SSL/TLS)' : '(STARTTLS)');
console.log('  MAIL_SMTP_USER :', user || '(empty)');
console.log('  MAIL_SMTP_PASS :', pass ? `(${pass.length} characters)` : '(empty)');
console.log('  MAIL_FROM      :', process.env.MAIL_FROM || `(empty → falls back to ${user || 'MAIL_SMTP_USER'})`);

if (!host || !user || !pass) {
  console.error('\n✗ Incomplete config: sendMail() would be a silent no-op in the app.');
  process.exit(1);
}

// 1) Connection + authentication, without sending anything.
try {
  await nodemailer.createTransport({ host, port, secure, auth: { user, pass } }).verify();
  console.log('\n✓ Connection and authentication OK');
} catch (err) {
  console.error('\n✗ Connection failed:', err.message);
  console.error('  · "Invalid login"      → wrong username or password');
  console.error('  · "ECONNREFUSED"       → wrong host/port, or outgoing port blocked');
  console.error('  · "self signed cert"   → set MAIL_SMTP_SECURE=true with port 465');
  process.exit(1);
}

// 2) Real send through the app's mailer.
const result = await sendMail({
  to,
  subject: '[Paléo] Test SMTP',
  text: 'Si tu lis ceci, la configuration SMTP fonctionne.\n\n— Script test_smtp.js',
});

if (result.sent) {
  console.log('✓ Email accepted by the server, messageId:', result.messageId);
  console.log(`\nCheck the ${to} inbox (and the spam folder).`);
} else if (result.error) {
  console.error('✗ Send refused:', result.error);
  console.error('  A refusal after a successful auth often comes from a MAIL_FROM');
  console.error('  that does not match the authenticated mailbox.');
  process.exit(1);
} else {
  console.error('✗ Send skipped — empty recipient?');
  process.exit(1);
}
