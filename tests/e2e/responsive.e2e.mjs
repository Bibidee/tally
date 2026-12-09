// Playwright smoke: no horizontal overflow, landmarks and an h1 on public pages at the five target widths.
// Needs web on :3000 (and API on :8787 for the explore page). Run: npm run test:e2e
import { chromium } from 'playwright';
const base = process.env.WEB_URL ?? 'http://localhost:3000'; const addr = process.env.E2E_ADDRESS ?? 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ';
const b = await chromium.launch(); let bad = 0;
for (const w of [320, 390, 768, 1024, 1440]) {
  const p = await (await b.newContext({ viewport: { width: w, height: 800 } })).newPage();
  for (const path of ['/', `/explore/${addr}`, '/pay/doesnotexist1']) {
    await p.goto(base + path, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(path.startsWith('/explore') ? 6000 : 1500);
    const r = await p.evaluate(() => ({ over: document.documentElement.scrollWidth > document.documentElement.clientWidth, main: !!document.querySelector('main#main'), nav: !!document.querySelector('nav'), lang: document.documentElement.lang, h1: !!document.querySelector('h1') }));
    const ok = !r.over && r.main && r.nav && r.lang === 'en' && (r.h1 || path.startsWith('/pay')); if (!ok) bad++;
    console.log(ok ? 'PASS' : 'FAIL', w, path.slice(0, 20), JSON.stringify(r));
  }
}
await b.close(); process.exit(bad ? 1 : 0);
