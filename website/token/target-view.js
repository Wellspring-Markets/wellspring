import {formatEther,getAddress,hexlify,parseEther,toUtf8Bytes} from 'ethers';
import {ready,sessionEvents,signedAddress,signIn} from '/app/session.js';
import {targetMessage,validTarget} from '../../sdk/liquidity-target.mjs';
import {targetHistory} from './target-history.js';

const el=id=>document.getElementById(id);
const number=n=>Number(n).toLocaleString(undefined,{maximumSignificantDigits:7});
const utc=time=>new Date(time*1000).toISOString().slice(0,19).replace('T',' ')+' UTC';
function duration(seconds) {
  if (seconds<60) return seconds+'s';
  const minutes=Math.floor(seconds/60);
  if (minutes<60) return minutes+'m';
  const hours=Math.floor(minutes/60);
  return hours<24?hours+'h '+minutes%60+'m':Math.floor(hours/24)+'d '+hours%24+'h';
}
const sample={sellWei:parseEther('10').toString(),impactBps:200,revision:0};
let market,readHistory,published,preview=false,busy=false,again=false,saving=false,editRevision,loaded=false;
const visible=()=>market && !el('vault-view').hidden && !document.hidden;
const url=()=>'/api/liquidity-target?token='+market.token;
function buttons() {
  const account=signedAddress();
  el('target-editor').hidden=!loaded || (account && account!==market?.creator);
  el('target-editor').textContent=account?(published?'Edit target':'Set target'):'Sign in as creator';
  el('target-preview').hidden=!!published || preview || !loaded;
  el('target-permalink').hidden=!published;
  if (!account || account!==market?.creator) el('target-form').hidden=true;
}
function clearResult() {
  el('target-result').textContent=el('target-history').textContent='';
  el('target-facts').hidden=true;
}
function draw(snapshot) {
  const {quote,since,first}=snapshot.tracker;
  const result=el('target-result');
  if (!quote) {result.textContent='Waiting for a block after publication.';return;}
  result.dataset.met=String(quote.met);
  result.textContent=quote.met?'Target met':'Below target';
  el('target-output').textContent=quote.reason?'—':number(formatEther(quote.out))+' HYPE';
  el('target-impact').textContent=quote.reason==='depth'?'Sell exceeds pool depth':quote.reason==='size'?'Below one token base unit':'≈ '+number(quote.impactPercent)+'%';
  el('target-streak').textContent=quote.met?duration(snapshot.time-since):'—';
  const history=first==null?'':('First met '+utc(first)+'. ');
  const current=quote.met && since!==first?'Current streak since '+utc(since)+'. ':'';
  el('target-history').textContent=history+current+'Checked at block '+snapshot.number.toLocaleString()+' · '+utc(snapshot.time)+'. Block-end estimates before fees and gas.';
  el('target-facts').hidden=false;
}
export function targetViewChanged() {
  if (!visible()) return;
  if (busy) {again=true;return;}
  update();
}
async function update() {
  busy=true;
  try {
    const response=await fetch(url(),{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error();
    const {target}=await response.json();
    if (target && (!validTarget(target) || target.token!==market.token || target.creator!==market.creator)) throw Error();
    published=target;loaded=true;
    if (target) preview=false;
    buttons();
    const active=published||(preview?{...sample,publishedAt:market.launchTime}:null);
    if (!active) {
      clearResult();el('target-summary').textContent='The creator hasn’t set a target yet.';return;
    }
    el('target-summary').textContent=(published?'Creator target':'Example since launch')+' · Sell '+number(formatEther(active.sellWei))+' HYPE worth of tokens with under '+active.impactBps/100+'% price impact.';
    const key=JSON.stringify(active);
    if (el('target-result').dataset.key!==key) {
      clearResult();el('target-result').textContent='Checking pool history…';el('target-result').dataset.key=key;
    }
    try {draw(await readHistory(active));}
    catch {clearResult();el('target-result').textContent='Pool history unavailable. Retrying…';}
  } catch {
    loaded=false;published=null;buttons();clearResult();
    el('target-summary').textContent='Couldn’t read the public target. Retrying…';
  } finally {busy=false;if(again){again=false;targetViewChanged();}}
}
export function setTargetMarket(value) {
  if (market?.token===value.token) return;
  market=value; readHistory=targetHistory(value);
  const link=new URL(location.href);link.searchParams.delete('cycle');link.searchParams.set('view','vault');link.hash='liquidity-target';
  el('target-permalink').href=link.href;
  buttons();targetViewChanged();
  if (location.hash==='#liquidity-target' && visible()) {
    requestAnimationFrame(()=>el('liquidity-target').scrollIntoView({block:'start'}));
  }
}
el('target-preview').onclick=()=>{preview=true;targetViewChanged();};
el('target-editor').onclick=async()=>{
  try {
    const {account}=await signIn();
    if (account!==market.creator) {el('target-message').textContent='Use the wallet that created this token.';return;}
    editRevision=published?.revision??0;
    el('target-size').value=formatEther(published?.sellWei??sample.sellWei);
    el('target-limit').value=(published?.impactBps??sample.impactBps)/100;
    el('target-message').textContent='';el('target-form').hidden=false;el('target-size').focus();
  } catch {el('target-message').textContent='Connect your creator wallet to set a target.';}
};
el('target-cancel').onclick=()=>{el('target-form').hidden=true;};
el('target-form').onsubmit=async event=>{
  event.preventDefault();if(saving) return;
  const message=el('target-message');
  let t;
  try {
    const size=el('target-size').value.trim(),limit=el('target-limit').value;
    if (!/^\d+(?:\.\d{1,18})?$/.test(size) || !/^\d+(?:\.\d{1,2})?$/.test(limit)) throw Error();
    t={token:market.token,sellWei:parseEther(size).toString(),impactBps:Math.round(Number(limit)*100),
      launchHash:market.launchHash,revision:editRevision,issued:Math.floor(Date.now()/1000)};
    if (!validTarget(t)) throw Error();
  } catch {message.textContent='Enter a positive HYPE amount and a percentage between 0.01 and 99.99.';return;}
  saving=true;el('target-save').disabled=true;
  try {
    const {wallet,account}=await signIn();
    if(getAddress(account)!==market.creator) throw Error('Use the wallet that created this token.');
    message.textContent='Confirm the target in your wallet.';
    t.signature=await wallet.request({method:'personal_sign',params:[hexlify(toUtf8Bytes(targetMessage(location.origin,t))),account]});
    const response=await fetch(url(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(t),signal:AbortSignal.timeout(20000)});
    const body=await response.json();
    if(!response.ok) {if(response.status===409)el('target-form').hidden=true;throw Error(body.error);}
    el('target-form').hidden=true;preview=false;message.textContent='Target published.';
  } catch(error) {message.textContent=error.code===4001?'Signature cancelled.':error.message||'Couldn’t publish the target.';}
  finally {saving=false;el('target-save').disabled=false;targetViewChanged();}
};
ready.then(buttons);sessionEvents.addEventListener('change',buttons);
document.addEventListener('visibilitychange',targetViewChanged);
setInterval(targetViewChanged,30000);
