// Per-minute CPU/wall quantiles for one Worker from Cloudflare's invocation analytics (GraphQL workersInvocationsAdaptive).
//   CLOUDFLARE_API_TOKEN=... SCRIPT=tally-cpu-cand SINCE=2026-12-10T05:30:00Z [UNTIL=...] node scripts/cf-worker-cpu.mjs
// Quantiles are Cloudflare's own per-minute values over the invocations in that minute (microseconds -> ms here). It is NOT a
// per-request trace: with few requests in a minute the quantiles are coarse. Run one phase per minute window for clean attribution.
const token = process.env.CLOUDFLARE_API_TOKEN, script = process.env.SCRIPT, since = process.env.SINCE;
if (!token || !script || !since) { console.error('CLOUDFLARE_API_TOKEN, SCRIPT and SINCE are required'); process.exit(1); }
const until = process.env.UNTIL ?? new Date().toISOString();
const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const acc = (await (await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: h })).json()).result?.[0]?.id;
const query = 'query($a:String!,$s:Time!,$e:Time!,$n:String!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:1000,orderBy:[datetimeMinute_ASC],filter:{scriptName:$n,datetime_geq:$s,datetime_leq:$e}){sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP75 cpuTimeP99 cpuTimeP999 wallTimeP50 wallTimeP99} dimensions{datetimeMinute status}}}}}';
const r = await (await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: h, body: JSON.stringify({ query, variables: { a: acc, s: since, e: until, n: script } }) })).json();
if (r.errors) { console.error(JSON.stringify(r.errors)); process.exit(1); }
const ms = u => +(u / 1000).toFixed(2);
const rows = r.data.viewer.accounts[0].workersInvocationsAdaptive.map(x => ({ minute: x.dimensions.datetimeMinute, status: x.dimensions.status, requests: x.sum.requests, errors: x.sum.errors, subrequests: x.sum.subrequests,
  cpuP50Ms: ms(x.quantiles.cpuTimeP50), cpuP75Ms: ms(x.quantiles.cpuTimeP75), cpuP99Ms: ms(x.quantiles.cpuTimeP99), cpuP999Ms: ms(x.quantiles.cpuTimeP999), wallP50Ms: ms(x.quantiles.wallTimeP50), wallP99Ms: ms(x.quantiles.wallTimeP99) }));
console.log(JSON.stringify({ kind: 'cloudflare-invocation-cpu', script, since, until, rows }, null, 2));
