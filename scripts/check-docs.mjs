// Documentation consistency check (offline, no network). Fails if:
//  - a relative Markdown link or <img src> does not resolve,
//  - a backticked repository path (apps/, packages/, docs/, evidence/, scripts/, tests/, migrations/, .github/) does not exist,
//  - a known-stale claim reappears in README or docs/ (PROGRESS.md is a dated history and is checked for paths only),
//  - the current verified counts disappear from the README.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
const root = resolve(new URL('..', import.meta.url).pathname);
const files = ['README.md', 'PROGRESS.md', ...readdirSync(join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`)];
let bad = 0; const fail = (f, m) => { bad++; console.error(`${f}: ${m}`); };
for (const f of files) {
  const text = readFileSync(join(root, f), 'utf8'); const dir = dirname(join(root, f));
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) { const t = m[1].split('#')[0]; if (!t || /^(https?:|mailto:)/.test(t)) continue; if (!existsSync(resolve(dir, t))) fail(f, `broken link ${m[1]}`); }
  for (const m of text.matchAll(/<img[^>]*src="([^"]+)"/g)) if (!/^https?:/.test(m[1]) && !existsSync(resolve(dir, m[1]))) fail(f, `broken image ${m[1]}`);
  for (const m of text.matchAll(/`((?:apps|packages|docs|evidence|scripts|tests|migrations|\.github)\/[^`\s]+)`/g)) {
    const p = m[1].replace(/[.,;:]+$/, ''); if (/[*<>{}$]|\.\.\.|\.dev\.vars/.test(p)) continue; if (!existsSync(join(root, p)) && !existsSync(resolve(dir, p))) fail(f, `missing path ${p}`);
  }
}
const STALE = [/No such transaction exists/i, /Not done by this build/i, /\b329 passing/, /Offline \(329/, /\b(10) tests must pass/, /not broadcast\*\* by this build/, /Level D \(mainnet settlement\) remains absent/, /\ball four\b/i, /15 tables/, /OWNER_ACTIONS/, /rotate-secrets/, /pasted (in|into) chat/i, /\.tally\/secrets/, /0001 init and 0002 invoice reservation applied/];
for (const f of files) { const t = readFileSync(join(root, f), 'utf8'); for (const re of STALE) if (re.test(t)) fail(f, `stale claim /${re.source}/`); }
const readme = readFileSync(join(root, 'README.md'), 'utf8');
for (const must of ['373', '11 passing', '7 passing', '50/50', '13/13', '12/12', 'six finalized']) if (!readme.includes(must)) fail('README.md', `missing current figure "${must}"`);
console.log(bad ? `${bad} documentation problem(s)` : `documentation check passed (${files.length} files)`); process.exit(bad ? 1 : 0);
