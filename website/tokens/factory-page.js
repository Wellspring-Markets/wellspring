import {factory, deployments, call, readBatch} from './chain.js';
export async function factoryCounts(blockTag) {
  return (await readBatch(deployments.map(d=>call(d.factory,factory,'vaultCount')),blockTag)).map(Number);
}

export async function registeredVaults(counts,end,start,blockTag) {
  const indices = Array.from({length:end-start},(_,i)=>end-i-1);
  const entries = indices.map(index=>{
    for (const [i,size] of counts.entries()) {
      if (index<size) return {origin:deployments[i],index};
      index-=size;
    }
    throw Error('Vault index exceeds the pinned factory counts');
  });
  const vaults=await readBatch(entries.map(({origin,index})=>call(origin.factory,factory,'vaultAt',[index])),blockTag);
  return entries.map(({origin},i)=>({origin,vault:vaults[i]}));
}

export async function vaultPage(counts,end,start,blockTag) {
  return (await registeredVaults(counts,end,start,blockTag)).map(entry=>entry.vault);
}
