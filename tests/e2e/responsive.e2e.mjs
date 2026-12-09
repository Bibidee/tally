// Playwright smoke: no horizontal overflow, landmarks, an h1 and zero console errors at five widths, on public pages and the sample-data signed-in views.
// Works against local or production:  WEB_URL=https://the-tally-app.vercel.app node tests/e2e/responsive.e2e.mjs
import { chromium } from 'playwright';
const base = process.env.WEB_URL ?? 'http://localhost:3000'; const addr = process.env.E2E_ADDRESS ?? 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ';
const SANDBOX = process.env.E2E_SANDBOX === '1'; // restricted sandbox: third-party hosts are blocked and no local API runs, so those console errors are environmental
const b = await chromium.launch(); let bad = 0; let n = 0;
const paths = ['/', `/explore/${addr}`, '/pay/doesnotexist1', '/demo?v=home', '/demo?v=money', '/demo?v=pay', '/demo?v=review', '/demo?v=activity', '/demo?v=earn', '/demo?v=getpaid'];
for (const w of [320, 390, 768, 1024, 1440]) {
  const ctx = await b.newContext({ viewport: { width: w, height: 800 }, deviceScaleFactor: 1 }); const p = await ctx.newPage(); const errs = [];
  p.on('console', m => { if (m.type() === 'error' && !(/status of 404/.test(m.text()) && p.url().includes('/pay/doesnotexist') || /ERR_TUNNEL_CONNECTION_FAILED|Failed to fetch|Privy|privy|WalletConnect/i.test(m.text()) || (SANDBOX && /status of 403|ERR_CONNECTION_REFUSED/.test(m.text())))) errs.push(m.text().slice(0, 120)); }); // third-party hosts (Privy, WalletConnect) are blocked in restricted sandboxes
  p.on('pageerror', e => { if (!/Failed to fetch/.test(String(e))) errs.push(String(e).slice(0, 120)); });
  for (const path of paths) {
    errs.length = 0; await p.goto(base + path, { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(path.startsWith('/explore') ? 6000 : 1500);
    const r = await p.evaluate(() => ({ over: document.documentElement.scrollWidth > document.documentElement.clientWidth, main: !!document.querySelector('main#main'), nav: !!document.querySelector('nav'), lang: document.documentElement.lang, h1: !!document.querySelector('h1'),
      footer: !!document.querySelector('footer.site'), slim: !!document.querySelector('.slimnote') }));
    const landing = path === '/';
    const ok = !r.over && r.main && r.nav && r.lang === 'en' && (r.h1 || path.startsWith('/pay')) && errs.length === 0 && (landing ? r.footer && !r.slim : r.slim && !r.footer); n++; if (!ok) bad++;
    console.log(ok ? 'PASS' : 'FAIL', w, path.slice(0, 24).padEnd(24), JSON.stringify(r), errs.length ? 'ERR ' + errs.join(' | ') : '');
  }
  await ctx.close();
}
await b.close(); console.log(`${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
