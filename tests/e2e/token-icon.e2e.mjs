// Layout regression for the shared token icon and the affordability list: circular at every size, no distortion, no horizontal overflow
// at mobile, tablet and desktop widths. Renders the real globals.css with the same markup the app produces. No network needed.
import { chromium } from 'playwright'; import { readFileSync } from 'node:fs'; import { fileURLToPath } from 'node:url'; import path from 'node:path';
const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web/app/globals.css'), 'utf8');
// a deliberately NON-square image (200x60) to prove object-fit prevents distortion
const wide = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#1B3FA0"/><circle cx="100" cy="30" r="24" fill="#FFB020"/></svg>');
const icon = (size, inner, cls = 'avatar tok') => `<span class="${cls}" style="--s:${size}px">${inner}</span>`;
const longLine = 'pay at most 12,345,678.901234 BONKLONGSYMBOLWITHOUTSPACES (CoinGecko reference USD 1,234,567.89, overhead USD 12.34) '.repeat(2);
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body><main style="padding:16px">
  <div id="row" style="display:flex;gap:8px;align-items:center">${[24, 28, 30, 46].map(s => icon(s, `<img src="${wide}" width="${s}" height="${s}" alt="">`)).join('')}${[24, 28, 46].map(s => icon(s, 'EU', 'avatar h2')).join('')}</div>
  <div style="display:flex;width:120px;gap:8px">${icon(46, 'AB', 'avatar h1')}<span style="flex:1 1 0;min-width:0">squeezed neighbour text that must not shrink the icon</span></div>
  <div class="card"><ul class="small afford">${[1, 2, 3].map(() => `<li>${icon(28, 'JU', 'avatar h3')}<span class="afford-body"><strong>JUPITERLONGSYMBOL</strong>: ${longLine}<span class="muted">After paying you would have USD 1,000.00 against USD 2,000.00 of bills due in 30 days (would not cover them)</span> <button class="linklike">Use JUPITERLONGSYMBOL</button></span></li>`).join('')}</ul>
  <fieldset class="afford-opts" style="border:0;padding:0;margin:0;min-width:0"><label style="display:flex;gap:.6rem;align-items:center"><input type="radio" name="a"> ${icon(28, 'JU', 'avatar h3')} <span><strong>JUPITERLONGSYMBOL</strong> · balance 123456789.123456 (≈ USD 1,234,567.89 accessible)</span></label></fieldset></div></main>`;
const browser = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error('FAIL', m); };
for (const [name, w, h] of [['mobile', 360, 740], ['tablet', 768, 1024], ['desktop', 1280, 800]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } }); await page.setContent(html);
  const r = await page.evaluate(() => {
    const icons = [...document.querySelectorAll('.avatar')].map(e => { const b = e.getBoundingClientRect(), cs = getComputedStyle(e); const im = e.querySelector('img'); const ib = im?.getBoundingClientRect();
      return { w: b.width, h: b.height, radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, shrink: cs.flexShrink, fit: im ? getComputedStyle(im).objectFit : null, imgRatio: ib ? ib.width / ib.height : null }; });
    return { icons, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth };
  });
  for (const i of r.icons) { if (Math.abs(i.w - i.h) > 0.5) fail(`${name}: not square ${i.w}x${i.h}`); if (!/^(50%|[0-9.]+px)$/.test(i.radius) || (i.radius.endsWith('px') && parseFloat(i.radius) < i.w / 2 - 0.5)) fail(`${name}: not circular (${i.radius} on ${i.w}px)`);
    if (i.shadow !== 'none') fail(`${name}: heavy shadow ${i.shadow}`); if (i.shrink !== '0') fail(`${name}: flex-shrink ${i.shrink}`); if (i.fit !== null && i.fit !== 'cover') fail(`${name}: object-fit ${i.fit}`); if (i.imgRatio !== null && Math.abs(i.imgRatio - 1) > 0.01) fail(`${name}: image distorted ${i.imgRatio}`); }
  if (r.icons.some(i => i.w < 24)) fail(`${name}: icon squeezed below 24px`);
  if (r.scrollW > r.clientW) fail(`${name}: horizontal overflow ${r.scrollW} > ${r.clientW}`);
  console.log(name, 'ok', `${r.icons.length} icons, scroll ${r.scrollW}/${r.clientW}`); await page.close();
}
await browser.close(); if (failed) { console.error(`${failed} layout check(s) failed`); process.exit(1); } console.log('token icon layout: all checks passed');
