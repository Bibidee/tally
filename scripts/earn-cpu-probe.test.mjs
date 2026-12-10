import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig, runProbe } from './earn-cpu-probe.mjs';
const env = { ALLOW_INTENT_WRITES: '1', API: 'http://127.0.0.1:8787', ORIGIN: 'http://localhost:3000', OWNER: '11111111111111111111111111111111', PHASE: 'deposit', SAMPLES: '2' };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'cf-ray': 'test-ray' } });
for (const phase of ['deposit','partial','full']) test(`${phase}: only unsigned preparation, redacted result`, async () => {
  const requests = [];
  const r = await runProbe(readConfig({...env, PHASE: phase}), async (url, opts) => {
    requests.push({url, opts});
    return response({simulation:{ok:true}, unsignedTransaction:'NEVER_PRINT_THIS', intentId:'PRIVATE_INTENT'});
  }, async () => {});
  assert.equal(requests.length,2);
  for (const {url,opts} of requests) {
    assert.equal(url, env.API+'/v1/earn/intents'); assert.equal(opts.method,'POST'); assert.equal(opts.redirect,'error');
    assert.deepEqual(JSON.parse(opts.body), {action:phase==='deposit'?'deposit':'withdraw', owner:env.OWNER, amountBase:'1000000', ...(phase==='full'?{full:true}:{})});
    assert.equal(opts.headers.authorization,undefined);
  }
  assert.equal(r.allSuccessful,true); assert.equal(r.rows[0].rayId,'test-ray');
  assert.ok(!JSON.stringify(r).includes('NEVER_PRINT_THIS')); assert.ok(!JSON.stringify(r).includes(env.OWNER));
  assert.ok(!JSON.stringify(r).includes('PRIVATE_INTENT'));
});
test('no position is not a successful withdrawal; stops on first rejection', async () => {
  let n=0;
  const result=await runProbe(readConfig({...env,PHASE:'full'}),async()=>{n++; return response({error:{code:'NO_POSITION'}},422);},async()=>{});
  assert.equal(n,1); assert.equal(result.allSuccessful,false); assert.equal(result.rows[0].errorCode,'NO_POSITION');
});
test('HTTP success without successful simulation is a failed sample', async () => {
  const r=await runProbe(readConfig(env),async()=>response({simulation:{ok:false}}),async()=>{});
  assert.equal(r.rows.length,1); assert.equal(r.allSuccessful,false);
});
test('transport errors stop without retries and without logging sensitive error text', async()=>{
  let n=0;
  const r=await runProbe(readConfig(env),async()=>{n++;throw new Error('SECRET');},async()=>{});
  assert.equal(n,1); assert.equal(r.allSuccessful,false); assert.equal(r.rows[0].errorCode,'TRANSPORT_ERROR'); assert.ok(!JSON.stringify(r).includes('SECRET'));
});
test('requires explicit authorization and bounds configuration',()=>{
  for(const edit of [{ALLOW_INTENT_WRITES:'0'},{API:'https://example.com/submit'},{API:'http://example.com'},{API:'https://a:b@example.com'},{PHASE:'submit'},{SAMPLES:'11'},{DELAY_MS:'0'},{AMOUNT_BASE:'18446744073709551616'},{AMOUNT_BASE:'0'},{ORIGIN:'https://example.com/path'}]) assert.throws(()=>readConfig({...env,...edit}));
});
