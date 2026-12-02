import {formatUnits,ZeroAddress} from 'ethers';
import {marketHistoryAt} from '../sdk/market-history.mjs';
import {provider,deployments,vault,token,factory,call,readBatch} from '../website/tokens/chain.js';
import {factoryCounts} from '../website/tokens/factory-page.js';
import {readPage,directoryLaunchOrders,completeDirectory} from '../website/tokens/directory-data.js';
import {baselineBlock,loadMarkets} from '../website/tokens/market.js';
import {launchPoint,pricePoints,allCycles} from '../website/token/chart-data.js';
import {poolManager,priceSlot,hypePrice} from '../website/tokens/pool.js';

export async function directorySnapshot() {
  const block=await provider.getBlockNumber();
  const baseline=baselineBlock(block).catch(()=>null);
  const counts=await factoryCounts(block);
  const total=counts.reduce((a,b)=>a+b,0);
  const tokens=[];
  const rankPage=directoryLaunchOrders(counts,block);
  for (let end=total;end>0;end-=24) {
    const page=await readPage(end,Math.max(0,end-24),block,counts);
    await Promise.all([loadMarkets(page,block,baseline),rankPage(page)]);
    for(const item of page) {
      const {address,name,symbol,logo,supply,price,change,samples,cycles,held,volume,opening,order}=item;
      tokens.push({address,name,symbol,logo,supply,price,change,samples,
        cycles:String(cycles),held:held?.toString(),volume:volume?.toString(),opening:Boolean(opening),
        order});
    }
  }
  await completeDirectory(tokens);
  return {block,asOf:Date.now(),count:tokens.length,tokens};
}

// Reuse a verified checkpoint on warm function instances as well as in the browser.
const chartCache=new Map();
export async function chartSnapshot(address) {
  const header=await provider.getBlock('latest');
  const block=header.number;
  const matches=await readBatch(deployments.map(d=>call(d.factory,factory,'vaultOf',[address])),block);
  const index=matches.findIndex(v=>v && v!==ZeroAddress);
  if(index<0) return null;
  const vaultAddress=matches[index];
  const [manager,poolId,total,supply,symbol,name]=await readBatch([
    ...['manager','poolId','sequence'].map(k=>call(vaultAddress,vault,k)),
    ...['totalSupply','symbol','name'].map(k=>call(address,token,k))],block);
  const origin=deployments[index];
  const market={manager,poolId,vault:vaultAddress};
  const range=await marketHistoryAt({market,header,saved:chartCache.get(address),readBlock:number=>provider.getBlock(number)});
  const previous=range.parent;
  if (range.atHead) return previous;
  const launch=previous?null:await launchPoint(address,block,origin);
  const cycleLogs=previous && BigInt(previous.cycles.length)===total
    ? previous.cycles
    : allCycles(vaultAddress,total,origin.block,block).then(logs=>logs.map(({args,...log})=>log));
  const [cycles,[slot],{points}]=await Promise.all([cycleLogs,
    readBatch([call(manager,poolManager,'extsload',[priceSlot(poolId)])],block),
    range.trades(launch?.blockNumber,async (...args)=>{
      const added=await pricePoints(...args);
      return added.map(p=>({...p,volume:p.volume.toString()}));
    })]);
  const data={address,manager,poolId,vault:vaultAddress,name,symbol,block,hash:header.hash,time:header.timestamp,
    launchTime:previous?.launchTime??launch.time,supply:Number(formatUnits(supply,18)),
    price:hypePrice(BigInt(slot)&((1n<<160n)-1n)),cycles,points};
  chartCache.delete(address);
  if (points.length<=12000) chartCache.set(address,data);
  if (chartCache.size>12) chartCache.delete(chartCache.keys().next().value);
  return data;
}

const pending=new Map();
export default async function handler(req,res) {
  if (req.method!=='GET') return res.status(405).end();
  const address=new URL(req.url,'https://wellspring.sh').searchParams.get('address');
  if (address!==null && !/^0x[a-f0-9]{40}$/.test(address)) return res.status(400).end();
  const key=address??'directory';
  try {
    if (!pending.has(key)) pending.set(key,(address?chartSnapshot(address):directorySnapshot()).finally(()=>pending.delete(key)));
    const data=await pending.get(key);
    if (!data) return res.status(404).end();
    res.setHeader('Cache-Control','public, max-age=5');
    res.setHeader('Vercel-CDN-Cache-Control','public, s-maxage=30, stale-while-revalidate=600');
    return res.status(200).json(data);
  } catch {
    res.setHeader('Cache-Control','no-store');
    return res.status(503).json({error:'Market data temporarily unavailable'});
  }
}
