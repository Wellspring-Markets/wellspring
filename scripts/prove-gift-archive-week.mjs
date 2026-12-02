import {independentArchives} from './gift-archive-provider.mjs';
// Historical transport rehearsal: the first calendar week of Elysium mainnet,
// before Wellspring was deployed. This replay does not exercise funded settlement.
import assert from 'node:assert/strict';
import {Contract,Interface,ZeroAddress,id} from 'ethers';
import {setTimeout as delay} from 'node:timers/promises';
import {network} from '../sdk/index.mjs';
import {auditHistory} from './gift-history.mjs';
import {rpcHeaders} from './gift-headers.mjs';
import {checkedManifest} from './gift-publication.mjs';
import {holderTree} from '../sdk/holder-distribution.mjs';

const week=Date.parse('2026-10-19T00:00:00Z')/1000,end=week+604800;
const token='0x567920Ef10B4e44cb2B56D2Fb7BB827865F4D739';
const topic=id('Transfer(address,address,uint256)');
const decoder=new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const primaryURL=process.env.ELYSIUM_RPC_URL || network.rpc;
const archiveURL=process.env.GIFT_RECEIPTS_RPC_URL;
const [primary,archive]=independentArchives(primaryURL,archiveURL,99901);
const summary={first:1,last:8099};
const funded=10n**18n;
// This historical reference retains checksum-address ordering and excludes only the zero address.
async function historicalReference(provider,history,pages) {
  const weights=new Map(),balances=new Map();
  for await(const rows of pages)for(const log of rows){
    const t=Number(log.blockTimestamp ?? (await provider.getBlock(log.blockHash)).timestamp);
    assert(t>=week && t<end);
    history.observe(log,t);
    const {from,to,value}=decoder.parseLog(log).args;
    for(const [a,delta] of [[from,-value],[to,value]])if(a!==ZeroAddress){
      const b=(balances.get(a)||0n)+delta;assert(b>=0n);
      balances.set(a,b);
      weights.set(a,(weights.get(a)||0n)+delta*BigInt(end-t));
    }
  }
  const c=new Contract(token,['function totalSupply() view returns(uint256)'],provider);
  const supply=await c.totalSupply({blockTag:summary.last});
  assert.equal([...balances.values()].reduce((a,b)=>a+b,0n),supply);
  return {...holderTree(weights,funded,99901n,token,week),history:history.finish(summary)};
}
try{
  for(const p of [primary,archive]){
    assert.equal((await p.getNetwork()).chainId,99901n);
    assert((await p.getBlock('safe')).timestamp>end);
    const [before,first,last,after]=await Promise.all([0,1,summary.last,summary.last+1].map(n=>p.getBlock(n)));
    assert(before.timestamp<week && first.timestamp>=week && first.timestamp<end);
    assert(last.timestamp<end && after.timestamp>=end);
    if(summary.closeHash)assert.equal(last.hash,summary.closeHash);
    summary.closeHash=last.hash;
  }
  // Use the same authenticated header and receipt path as the publisher.
  const headers=rpcHeaders(primary);
  async function* paced(lo,hi){
    let seen=0;
    for await(const blocks of headers(lo,hi)){
      yield blocks;
      seen+=blocks.length;
      if(seen%1200===0 || seen===hi-lo+1)console.error('Authenticated '+seen+' headers');
      await delay(280);
    }
  }
  const witness=auditHistory(archive,paced);
  async function* indexed(){
    for(let lo=1;lo<=summary.last;lo+=250){
      const rows=await primary.getLogs({address:token,topics:[topic],fromBlock:lo,toBlock:Math.min(summary.last,lo+249)});
      assert(rows.length<1000);
      const times=new Map();
      for(const hash of new Set(rows.map(l=>l.blockHash)))times.set(hash,(await primary.getBlock(hash)).timestamp);
      yield rows.map(l=>({...l,blockTimestamp:times.get(l.blockHash)}));
    }
  }
  const trees=await Promise.all([historicalReference(primary,auditHistory(null),indexed()),
    historicalReference(archive,witness,witness.receiptPages(token,[topic],1,summary.last))]);
  const result=checkedManifest(trees,funded);
  assert(result.claims.length>0 && result.history.transfers>0);
  console.log(JSON.stringify({chainId:99901,week,end,seconds:end-week,token,...summary,headerCount:summary.last,
    holders:result.claims.length,transfers:result.history.transfers,transferSha256:result.history.transferSha256,
    rehearsalAllocationWei:String(funded),root:result.root,totalTokenSeconds:result.totalTokenSeconds},null,2));
} catch {
  console.error('Archive verification failed. Check archive access, configuration and historical state.');
  process.exitCode=1;
}finally{primary.destroy();archive.destroy();}
