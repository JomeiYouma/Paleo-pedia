/**
 * send_click_digest.js
 * MANUAL send of the shop click digest (testing, or an optional external
 * cron if the in-process scheduler is not wanted).
 *
 * Usage:
 *   node server/scripts/send_click_digest.js            # window = last 24 hours
 *   node server/scripts/send_click_digest.js --hours=48 # custom window
 *   node server/scripts/send_click_digest.js --to=me@ex.org  # override the recipient
 *
 * Unlike the scheduler, this script IGNORES the sending hour and the
 * duplicate guard (last_sent): it tries to send right away. It still
 * honours "nothing to send if there is no click". The default recipient is
 * the configured one (shop_click_digest_recipient); --to overrides it.
 */
import 'dotenv/config';
import { getDigestConfig, sendClickDigest } from '../services/clickDigest.js';

const args = process.argv.slice(2);
const getArg = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const hours = parseInt(getArg('hours') || '24', 10);
const overrideTo = getArg('to');

const cfg = await getDigestConfig();
const recipient = overrideTo || cfg.recipient;

if (!recipient) {
  console.error('❌ Aucun destinataire (ni --to=, ni shop_click_digest_recipient en base).');
  process.exit(1);
}

const until = new Date();
const since = new Date(until.getTime() - Math.max(1, hours) * 60 * 60 * 1000);

console.log(`Window: ${since.toISOString()} → ${until.toISOString()}`);
console.log(`Destinataire : ${recipient}`);

const result = await sendClickDigest({ since, until, recipient });

if (result.skipped) console.log('Skipped:', result.skipped);
else if (!result.sent) console.log('No click in the period — no email sent.');
else console.log(`✅ Email sent: ${result.clicks} click(s), ${result.ips} IP(s).`);

process.exit(0);
