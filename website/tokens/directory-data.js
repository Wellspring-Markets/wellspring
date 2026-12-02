import { formatUnits, Interface } from 'ethers';
import {deployments,factory,vault,token,readBatch,call} from './chain.js';
import {registeredVaults} from './factory-page.js';
import {readLogs} from './pool.js';
import {featuredAddress,featuredMarket} from './featured.js';

const logoReader=new Interface(['function logo() view returns (string)']);

export async function readPage(end, start, blockTag, pageCounts) {
  if (start === end) return [];
  const entries = await registeredVaults(pageCounts,end,start,blockTag);
  const states = await readBatch(entries.flatMap(({vault:address})=>[
    call(address,vault,'token'), call(address,vault,'reserve'), call(address,vault,'sequence'),
    call(address,vault,'manager',[],true), call(address,vault,'poolId',[],true)
  ]),blockTag);
  const metadata = await readBatch(entries.flatMap((_,i)=>{
    const [address,reserve] = states.slice(i*5,i*5+2);
    return [call(address,token,'name',[],true), call(address,token,'symbol',[],true),
      call(address,token,'balanceOf',[reserve],true),call(address,logoReader,'logo',[],true),
      call(address,token,'totalSupply',[],true)];
  }),blockTag);
  return entries.map(({vault,origin},i)=>{
    const [address,,cycles,manager,poolId] = states.slice(i*5,i*5+5);
    const [name,symbol,held,logo,totalSupply] = metadata.slice(i*5,i*5+5);
    const supply = totalSupply == null ? null : Number(formatUnits(totalSupply,18));
    return {vault,origin,order:origin.block,address,cycles,manager,poolId,name:name||address,symbol:symbol||'Token',held,logo,supply};
  });
}

// One launch-event scan per populated factory and pinned directory refresh.
// A crowded or range-limited RPC may split the scan, up to this request budget.
const launchRequestLimit = 15;

export function directoryLaunchOrders(counts,block) {
  const launches = new Map();
  for (const [index,origin] of deployments.entries()) {
    if (!counts[index]) continue;
    const records = readLogs(origin.factory,factory.encodeFilterTopics('Launched',[]),origin.block,block,launchRequestLimit)
      .then(logs=>{
        const ranks = new Map();
        for (const log of logs) {
          const address = factory.parseLog(log).args.token.toLowerCase();
          // Ambiguous history has the same fallback as missing history.
          ranks.set(address,ranks.has(address) ? null : Number(log.blockNumber));
        }
        return ranks;
      }).catch(()=>null);
    launches.set(origin.factory,records);
  }
  return async items=>{
    for (const item of items) {
      const ranks = await launches.get(item.origin.factory);
      item.order = ranks?.get(item.address.toLowerCase()) ?? item.origin.block;
    }
  };
}

export function newestMarketFirst(a,b) {
  const rank = b.order-a.order;
  if (rank) return rank;
  const left=a.address.toLowerCase(), right=b.address.toLowerCase();
  return left<right ? -1 : left>right ? 1 : 0;
}

export async function completeDirectory(items) {
  if (!items.some(item=>item.address.toLowerCase()===featuredAddress)) items.push(await featuredMarket());
  return items.sort(newestMarketFirst);
}
