#!/usr/bin/env bash
# Reads per-minute Worker CPU/wall quantiles for tally-api from Cloudflare analytics. Needs CLOUDFLARE_API_TOKEN with Account Analytics: Read.
set -euo pipefail; MIN=${1:-20}
ACC=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" https://api.cloudflare.com/client/v4/accounts | python3 -c "import sys,json;print(json.load(sys.stdin)['result'][0]['id'])")
S=$(date -u -d "$MIN minutes ago" +%Y-%m-%dT%H:%M:%SZ); E=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' https://api.cloudflare.com/client/v4/graphql --data "{\"query\":\"query(\$a:String!,\$s:Time!,\$e:Time!){viewer{accounts(filter:{accountTag:\$a}){workersInvocationsAdaptive(limit:100,orderBy:[datetimeMinute_ASC],filter:{scriptName:\\\"tally-api\\\",datetime_geq:\$s,datetime_leq:\$e}){sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99 cpuTimeP999 wallTimeP50 wallTimeP99} dimensions{datetimeMinute status}}}}}\",\"variables\":{\"a\":\"$ACC\",\"s\":\"$S\",\"e\":\"$E\"}}" | python3 -c "
import sys,json
d=json.load(sys.stdin)
if d.get('errors'): print(d['errors']); sys.exit(1)
for r in d['data']['viewer']['accounts'][0]['workersInvocationsAdaptive']:
    q=r['quantiles'];print(r['dimensions']['datetimeMinute'][11:16],r['dimensions']['status'],'req',r['sum']['requests'],'subreq',r['sum']['subrequests'],'cpu p50 %.1fms p99 %.1fms p999 %.1fms'%(q['cpuTimeP50']/1000,q['cpuTimeP99']/1000,q['cpuTimeP999']/1000),'wall p50 %.0fms p99 %.0fms'%(q['wallTimeP50']/1000,q['wallTimeP99']/1000))"
