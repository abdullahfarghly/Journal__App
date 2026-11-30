// Proof of one notification on your own device, from your machine:
//   1. npm run push:keys, put the 3 lines in .dev.vars, then npm start
//   2. open http://localhost:8787 in Chrome, «تخصيص» → «فكّرني كل يوم», allow notifications
//   3. in another window: npm run push:test
// Sends one test notification to the subscriptions in the LOCAL database only (= the browsers you subscribed).
// "accepted (201)" means the push service took it; seeing it on the screen is the proof that it arrived.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { sendPush } from '../worker/src/push/send.ts';
import { checkVapid } from '../worker/src/push/vapid.ts';

const vars = Object.fromEntries(
  readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Z_]+)\s*=\s*"?([^"]*)"?\s*$/))
    .filter(Boolean)
    .map(m => [m[1], m[2]]),
);
const vapid = { publicKey: vars.VAPID_PUBLIC_KEY, privateKey: vars.VAPID_PRIVATE_KEY, subject: vars.VAPID_SUBJECT };
if (!checkVapid(vapid)) throw new Error('.dev.vars needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (npm run push:keys).');

const q = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', 'SELECT id, endpoint, p256dh, auth FROM subscriptions WHERE active = 1'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
if (q.status !== 0) throw new Error(q.stderr || 'could not read the local database');
const rows = JSON.parse(q.stdout)[0]?.results ?? [];
if (!rows.length) {
  console.log('No subscription in the local database yet. Press «فكّرني كل يوم» in the app first.');
  process.exit(1);
}
const payload = JSON.stringify({ v: 1, title: 'جورنال الصبح', body: 'إشعار تجربة: لو شايفه، الإشعارات شغالة على جهازك.', url: '/', tag: 'mj-test' });
for (const row of rows) {
  const host = new URL(row.endpoint).hostname; // printed instead of the endpoint, which stays secret
  try {
    const r = await sendPush((u, i) => fetch(u, i), row, { payload, ttl: 600, topic: 'mjtest' }, vapid, new Date());
    console.log(`${row.id.slice(0, 6)}… via ${host}: HTTP ${r.status} ${r.status >= 200 && r.status < 300 ? 'accepted by the push service' : 'refused'}`);
  } catch (e) {
    console.log(`${row.id.slice(0, 6)}… via ${host}: failed (${e.message})`);
  }
}
