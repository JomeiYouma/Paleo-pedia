/**
 * Event dispatcher smoke test:
 *   1. dispatches a fake event (no email configured, so the email is a no-op)
 *   2. reads the event_logs table back and prints the last row
 *   3. deletes the test row so nothing is left behind
 */
import 'dotenv/config';
import { dispatchEvent } from '../services/eventDispatcher.js';
import { EventLogModel } from '../models/EventLog.js';
import { query } from '../lib/db.js';

const before = (await query('SELECT COUNT(*) AS n FROM event_logs')).rows[0].n;
console.log('Lignes event_logs avant :', before);

await dispatchEvent({
  type: 'cartel.published',
  actorId: null,
  actorEmail: 'smoke-test@example.com',
  targetId: 'smoke-test-id',
  summary: 'Smoke test — DELETE ME',
  payload: { test: true, ts: Date.now() },
});

const { items, total } = await EventLogModel.list({ q: 'Smoke test', limit: 5 });
console.log('Search q=Smoke test:', total, 'result(s)');
items.forEach(it => console.log('  ·', it.created_at, '|', it.type, '|', it.summary, '| payload =', JSON.stringify(it.payload)));

// Cleanup
await query('DELETE FROM event_logs WHERE summary LIKE ?', ['%Smoke test%']);
const after = (await query('SELECT COUNT(*) AS n FROM event_logs')).rows[0].n;
console.log('event_logs rows after cleanup:', after, '(should equal the count before)');

process.exit(0);
