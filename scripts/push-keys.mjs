// Makes a VAPID key pair for notifications. Prints them; writes nothing and sends nothing.
//   npm run push:keys
// Local: put the three lines in .dev.vars (already ignored by git). Online: the public key and subject go in
// wrangler.jsonc "vars", the private key only through `npx wrangler secret put VAPID_PRIVATE_KEY`.
import { generateVapidKeys } from '../worker/src/push/vapid.ts';

const { publicKey, privateKey } = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com');
console.log('\nKeep VAPID_PRIVATE_KEY secret. Changing the keys later means every reader must turn notifications on again.');
