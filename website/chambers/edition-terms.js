import {parseEther} from 'ethers';
import {editionTerms} from '../../sdk/chamber.mjs';

export function editionSettings(state) {
  if (!/^\d+$/.test(state.editionCap) || !/^\d+(\.\d{1,18})?$/.test(state.editionCost)) return null;
  if (![state.dedication,state.floor].every(v=>/^\d+(\.\d{1,2})?$/.test(v))) return null;
  const cap=BigInt(state.editionCap),cost=parseEther(state.editionCost);
  const dedicationBps=Math.round(Number(state.dedication)*100),floorBps=Math.round(Number(state.floor)*100);
  if (!cap || !cost || cap*cost>parseEther('1000000000') || !dedicationBps || dedicationBps>10000 || floorBps>10000) return null;
  return {cap,cost,dedicationBps,floorBps};
}
export function launchChamber(state,artwork) {
  if (state.kind===2) return state.gift;
  if (state.kind!==1) return undefined;
  const {cap,cost,dedicationBps,floorBps}=editionSettings(state);
  return {kind:1,dedicationBps,terms:editionTerms(cap,cost,floorBps,artwork)};
}
