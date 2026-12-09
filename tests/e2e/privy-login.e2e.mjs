// Automated Privy sign-in on the live app using a Privy TEST ACCOUNT (fixed email + code, no inbox needed).
// Enable once in the Privy dashboard: User management > Authentication > Advanced > Enable test accounts (https://docs.privy.io/recipes/using-test-accounts). Then:
//   TALLY_TEST_EMAIL=test-xxxx@privy.io TALLY_TEST_OTP=123456 WEB_URL=https://the-tally-app.vercel.app node tests/e2e/privy-login.e2e.mjs
// Checks: modal opens, email + code accepted, signed-in UI replaces the gate, an authenticated call to the Worker succeeds,
// the embedded Solana wallet address is shown. It never signs or sends a payment.
import { chromium } from 'playwright';
const base = process.env.WEB_URL ?? 'http://localhost:3000';
const email = process.env.TALLY_TEST_EMAIL, otp = process.env.TALLY_TEST_OTP;
if (!email || !otp) { console.log('SKIP: set TALLY_TEST_EMAIL and TALLY_TEST_OTP (Privy dashboard test account)'); process.exit(2); }
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const api = []; p.on('response', r => { if (/workers\.dev\/v1\//.test(r.url()) && r.request().headers()['authorization']) api.push(r.status()); });
const fail = async m => { await p.screenshot({ path: 'privy-login-fail.png' }).catch(() => {}); console.log('FAIL', m); await b.close(); process.exit(1); };
await p.goto(base + '/home', { waitUntil: 'domcontentloaded' });
await p.getByRole('button', { name: /sign in/i }).first().click();
const box = p.getByPlaceholder(/your@email\.com/i); await box.waitFor({ timeout: 20000 }).catch(() => fail('Privy modal did not open'));
await box.fill(email); await p.getByRole('button', { name: /submit/i }).click();
const code = p.locator('input[inputmode="numeric"], input[autocomplete="one-time-code"]').first();
await code.waitFor({ timeout: 20000 }).catch(() => fail('no code input (is the email a Privy test account?)'));
await code.click(); await p.keyboard.type(otp, { delay: 80 });
await p.getByText(/sign in to continue/i).waitFor({ state: 'detached', timeout: 60000 }).catch(() => fail('still on the sign-in gate after code'));
await p.waitForTimeout(5000);
if (!api.length) await fail('no authenticated Worker call observed');
if (api.some(s => s >= 400)) await fail('authenticated Worker call failed: ' + api.join(','));
await p.goto(base + '/account', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(4000);
const txt = await p.locator('main').innerText();
if (!/[1-9A-HJ-NP-Za-km-z]{32,44}/.test(txt)) await fail('no Solana wallet address on /account');
console.log('PASS signed in, authenticated Worker calls', api.join(','), ', wallet address shown'); await b.close();
