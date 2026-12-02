// Bundle to /app/catalog.js for lazy loading from the shared header.
import {provider,factory,vault,token,readBatch,call,deployments} from './chain.js';

import {logoReader} from './token-image.js';
export {tokenAvatar} from './token-image.js';

import {factoryCounts,vaultPage} from './factory-page.js';
import {featured,featuredAddress} from './featured.js';
export {marketURL} from './featured.js';
export {factoryCounts,vaultPage} from './factory-page.js';

export async function readCatalog() {
  try {
    const response = await fetch('/api/markets', {signal:AbortSignal.timeout(1800)});
    if (response.ok) {
      const {tokens}=await response.json();
      if (Array.isArray(tokens)) return tokens;
    }
  } catch {}
  const block = await provider.getBlockNumber();
  const counts = await factoryCounts(block);
  const tokens = [];
  for (let end = counts.reduce((sum,n)=>sum+n,0); end > 0; end -= 48) {
    const vaults = await vaultPage(counts,end,Math.max(0,end-48),block);
    const addresses = await readBatch(vaults.map(v=>call(v,vault,'token')),block);
    const meta = await readBatch(addresses.flatMap(a=>[call(a,token,'name',[],true),call(a,token,'symbol',[],true),call(a,logoReader,'logo',[],true)]),block);
    addresses.forEach((address,i)=>tokens.push({address,name:meta[i*3] || '',symbol:meta[i*3+1] || '',logo:meta[i*3+2]}));
  }
  return tokens.some(t=>t.address.toLowerCase()===featuredAddress) ? tokens : [featured,...tokens];
}
