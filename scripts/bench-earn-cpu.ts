// Component-level CPU benchmark using pinned real Solana libraries, synthetic messages, no network.
// It does NOT benchmark Jupiter SDK setup, Worker runtime or on-chain execution.
import { AddressLookupTableAccount, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, type VersionedMessage } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';
import { decode, validateEarnMessage, LEND_PROGRAMS, type EarnIntentSpec } from '@tally/engine';
import assert from 'node:assert/strict';
import os from 'node:os';
const owner=Keypair.fromSeed(new Uint8Array(32).fill(7)).publicKey;
const mint=new PublicKey(MAINNET.earnUsdcFToken);
const ata=getAssociatedTokenAddressSync(mint,owner);
const keys=[{pubkey:owner,isSigner:true,isWritable:true},{pubkey:ata,isSigner:false,isWritable:true},{pubkey:mint,isSigner:false,isWritable:false},...Array.from({length:12},(_,i)=>({pubkey:new PublicKey(new Uint8Array(32).fill(i+20)),isSigner:false,isWritable:false}))];
const instructions=[createAssociatedTokenAccountIdempotentInstruction(owner,ata,owner,mint),new TransactionInstruction({programId:new PublicKey(LEND_PROGRAMS[0]!),keys,data:Buffer.from([17,23,42])})];
const msg=new TransactionMessage({payerKey:owner,recentBlockhash:new PublicKey(new Uint8Array(32).fill(5)).toBase58(),instructions}).compileToV0Message();
const spec:EarnIntentSpec={owner:owner.toBase58(),action:'deposit',asset:MAINNET.usdc.mint,fToken:mint.toBase58(),amountBase:1000000n};
function previousDecode(msg: VersionedMessage,tables:AddressLookupTableAccount[]) {
  const needed=msg.addressTableLookups.map(l=>l.accountKey.toBase58());
  const have=new Set(tables.map(t=>t.key.toBase58()));
  for(const n of needed) if(!have.has(n)) throw new Error('LOOKUP_TABLE_UNRESOLVED');
  const tm=TransactionMessage.decompile(msg,{addressLookupTableAccounts:tables});
  return {feePayer:tm.payerKey.toBase58(),blockhash:tm.recentBlockhash,requiredSigners:msg.staticAccountKeys.slice(0,msg.header.numRequiredSignatures).map(k=>k.toBase58()),lookupTables:needed,ixs:tm.instructions.map(i=>({programId:i.programId.toBase58(),data:i.data,keys:i.keys.map(k=>({pubkey:k.pubkey.toBase58(),isSigner:k.isSigner,isWritable:k.isWritable}))}))};
}
function previous(){
  const validation=validateEarnMessage(previousDecode(msg,[]),spec);
  const tx=new VersionedTransaction(msg);
  const simulationBytes=Buffer.from(tx.serialize()).toString('base64');
  return {validation,simulationBytes,messageB64:Buffer.from(msg.serialize()).toString('base64'),unsignedTxB64:Buffer.from(tx.serialize()).toString('base64')};
}
function candidate(){
  const validation=validateEarnMessage(decode(msg,[]),spec);
  const tx=new VersionedTransaction(msg);
  const unsignedTxB64=Buffer.from(tx.serialize()).toString('base64');
  return {validation,simulationBytes:unsignedTxB64,messageB64:Buffer.from(msg.serialize()).toString('base64'),unsignedTxB64};
}
assert.deepEqual(candidate(),previous());
const batch=Number(process.env.BATCH??100), rounds=Number(process.env.ROUNDS??30);
if(!Number.isSafeInteger(batch)||batch<1||batch>1000||!Number.isSafeInteger(rounds)||rounds<10||rounds>100) throw new Error('BATCH 1..1000, ROUNDS 10..100');
for(let i=0;i<200;i++){previous();candidate();}
const result={previous:[] as number[],candidate:[] as number[]};
let sink=0;
function measure(fn:typeof previous){const start=process.cpuUsage();for(let i=0;i<batch;i++)sink+=fn().unsignedTxB64.length;const d=process.cpuUsage(start);return (d.user+d.system)/1000/batch;}
for(let i=0;i<rounds;i++){
  if(i%2===0){result.previous.push(measure(previous));result.candidate.push(measure(candidate));}
  else{result.candidate.push(measure(candidate));result.previous.push(measure(previous));}
}
const quantile=(xs:number[],p:number)=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1]!;
const stat=(xs:number[])=>({medianMs:quantile(xs,.5),p95BatchAverageMs:quantile(xs,.95),rawBatchAverageMs:xs});
console.log(JSON.stringify({kind:'node-process-cpu-component-benchmark',note:'Batch-average process CPU, not per-invocation Worker quantiles; synthetic instructions and no network.',node:process.version,platform:process.platform,cpu:os.cpus()[0]?.model,batch,rounds,previous:stat(result.previous),candidate:stat(result.candidate),pairedMedianDeltaMs:quantile(result.previous.map((v,i)=>v-result.candidate[i]!),.5),sink},null,2));
