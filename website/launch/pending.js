import {Interface} from 'ethers';
import {launchAbi, network} from '../../sdk/index.mjs';
import {chamberReceipt} from '../../sdk/chamber.mjs';
import {transactionActions} from '../app/chamber-action.js';
import {signedAddress,sessionEvents} from '/app/session.js';
import deployment from '../app/network.json';

const factory=deployment.factory;
const legacyKey='wellspring.pending-launch.'+factory;
const preferenceKey=legacyKey+'.holder-intent';
const iface=new Interface(launchAbi);
const legacyOwners=new Map();
const clearedLegacy=new Set();
const same=(a,b)=>Boolean(a && b && a.toLowerCase()===b.toLowerCase());
const tracker=account=>transactionActions(network.chainId,factory,account,'launch',{unknownNonce:true});
let revision=0;
sessionEvents.addEventListener('change',()=>{revision++});

function legacyValue(key){
  try{return sessionStorage.getItem(key)}catch{return null}
}
export function pendingLaunch(account=signedAddress()){
  if(!account)return null;
  const saved=tracker(account).pending();
  if(saved)return saved;
  const hash=legacyValue(legacyKey);
  if(clearedLegacy.has(hash) || !/^0x[0-9a-f]{64}$/i.test(hash))return null;
  const sender=legacyOwners.get(hash);
  if(sender && !same(account,sender))return null;
  return {hash,sender,legacy:true};
}
export function launchNotice(record,message){
  const prefix=record.legacy && !record.sender?'An earlier launch in this tab needs a sender check. ':'';
  const warning=!record.legacy && !tracker(record.sender).savedInTab()?' Save the hash before reloading. Browser storage is unavailable.':'';
  return prefix+message+' Transaction '+record.hash+'.'+warning;
}

export async function broadcastLaunch(signer,tx,account,holderBps){
  const hash=await signer.sendUncheckedTransaction({...tx,chainId:network.chainId});
  // The wallet has already broadcast. Record the raw hash before any network read.
  return tracker(account).record({hash,nonce:null},'Launch',{holderBps});
}

function legacyHolderBps(hash,account){
  try{
    const pref=JSON.parse(legacyValue(preferenceKey));
    return pref?.hash===hash && same(pref.account,account)?pref.bps:0;
  }catch{return 0}
}

function clear(record,account){
  if(!record.legacy)return tracker(account).clear(record);
  if(legacyValue(legacyKey)!==record.hash)return false;
  try{sessionStorage.removeItem(legacyKey)}catch{clearedLegacy.add(record.hash)}
  if(legacyValue(preferenceKey)){
    try{if(JSON.parse(legacyValue(preferenceKey))?.hash===record.hash)sessionStorage.removeItem(preferenceKey)}catch{}
  }
  legacyOwners.delete(record.hash);
  return true;
}

// Resolve a legacy hash from chain evidence before treating it as anyone's launch.
// Discard a response if the page switched accounts or started tracking a new hash.
async function checkLaunch(record,provider){
  const account=signedAddress(),version=revision;
  const current=()=>revision===version && same(signedAddress(),account) && pendingLaunch(account)?.hash===record.hash;
  if(!current())return {state:'stale'};
  try{
    const receipt=await provider.getTransactionReceipt(record.hash);
    if(!current())return {state:'stale'};
    if(record.legacy && !record.sender){
      const tx=receipt ?? await provider.getTransaction(record.hash);
      if(!current())return {state:'stale'};
      if(!tx)return {state:'pending'};
      if(!same(tx.hash,record.hash) || !same(tx.to,factory) || !tx.from)throw Error('Unknown launch sender');
      legacyOwners.set(record.hash,tx.from);
      if(!same(tx.from,account))return {state:'other'};
    }
    if(!receipt)return {state:'pending'};
    if(!same(receipt.hash,record.hash) || !same(receipt.from,account) || !same(receipt.to,factory))throw Error('Unexpected launch receipt');
    if(receipt.status===0)return {state:clear(record,account)?'reverted':'stale'};
    if(receipt.status!==1)throw Error('Unknown receipt status');
    const event=receipt.logs.filter(log=>same(log.address,factory)).map(log=>iface.parseLog(log)).find(log=>log?.name==='Launched');
    const token=event?.args.token.toLowerCase();
    const binding=token && deployment.chamberVersion===1?await chamberReceipt(provider,factory,receipt,token):null;
    if(!current())return {state:'stale'};
    const bps=record.legacy?legacyHolderBps(record.hash,account):record.data?.holderBps;
    const holderSetup=Number.isInteger(bps) && bps>0 && bps<=10000 && same(event?.args.creator,account);
    let setupNotice='';
    if(holderSetup){
      try{localStorage.setItem('wellspring.holder-intent.'+token,String(bps))}
      catch{setupNotice='Browser storage is unavailable. Enter '+bps/100+'% when setting up holder payouts.'}
    }
    const links=[];
    if(binding?.kind===1n)links.push(['Open Relics','/token/?address='+token+'&view=editions']);
    if(binding?.kind===2n)links.push(['Open Tithe','/token/?address='+token+'&view=tithe']);
    if(token)links.push(['View token','/token/?address='+token]);
    if(holderSetup)links.push(['Set up holder payouts','/my-launches/?payouts='+token]);
    if(!clear(record,account))return {state:'stale'};
    return {state:'confirmed',event,binding,links,setupNotice};
  }catch{return {state:current()?'unavailable':'stale'}}
}

// Keep the original short confirmation window after submission. Manual checks
// perform one lookup; neither operation has access to a signer.
export async function followLaunch(record,provider,render,waitMs=0){
  const version=revision;
  const result=await checkLaunch(record,provider);
  if(result.state==='stale' || version!==revision)return;
  render(result);
  if(result.state==='pending' && waitMs){
    await provider.waitForTransaction(record.hash,1,waitMs).catch(()=>null);
    if(version===revision)await followLaunch(record,provider,render);
  }
}
