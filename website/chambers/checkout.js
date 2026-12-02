import {formatEther, hexlify, parseEther, randomBytes} from 'ethers';
import {prepareWebsiteLaunch} from '../launch/transaction.js';
import {walletContext} from '../app/wallet-context.js';
import {sessionProof, signedAddress, sessionEvents} from '/app/session.js';
import {UserMessage, displayMessage} from '/app/user-message.js';
import {provider as reader} from '../tokens/chain.js';
import {readPolicy, feeShares, hype} from '../launch/policy.js';
import {prepareLaunchReview} from '../launch/quote.js';
import {matchesLaunchReview} from '../launch/review.js';
import {collectionLink} from '../../sdk/edition-project.mjs';
import {launchChamber} from './edition-terms.js';
import {pendingLaunch, broadcastLaunch, followLaunch, launchNotice} from '../launch/pending.js';
import {logoURL} from '../launch/logo.js';
import deployment from '../app/network.json';

const dialog=document.querySelector('#checkout');
const terms=document.querySelector('#terms');
const status=document.querySelector('#wallet-status');
const submit=document.querySelector('#authorize');
const close=document.querySelector('#return-studio');
const links=document.querySelector('#receipt-links');
const artworkRefreshMs = 45 * 60 * 1000;
let artworkUploadedAt = 0;
let market, draft, request, reviewed, busy=false, complete=false;

export async function readMarket(provider=reader){
  market=await readPolicy(provider);
  return market;
}
function tier(rate){return market?.policies.get(rate===2?'standard':'creator')}
export function marketTerms(rate,mature){
  const policy=tier(rate);
  if(!policy||policy.preview)return [];
  const names={'Token vault':'Vault','Montra fee':'Montra','Creator fees':'Creator income'};
  return feeShares(policy,mature).filter(([,amount])=>amount>0).map(([name,amount])=>[names[name]||name,amount/10000]);
}
function row(label,value){
  const wrap=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
  dt.textContent=label;dd.textContent=value;wrap.append(dt,dd);terms.append(wrap);
}
function action(label,href){
  const a=document.createElement('a');a.textContent=label;a.href=href;a.className='studio-action';links.append(a);
}
function show(){
  complete=false;reviewed=null;terms.replaceChildren();links.replaceChildren();status.textContent='';
  document.querySelector('#checkout-title').textContent='Review launch';
  submit.hidden=false;submit.disabled=false;submit.textContent='Check with wallet';
  if(!dialog.open)dialog.showModal();
}
function summary(){
  dialog.classList.toggle('gift-review',draft.kind===2);
  terms.replaceChildren();row('Token',draft.name.trim()+' / $'+draft.symbol.trim().replace(/^\$+/,''));row('Market','Montra · HYPE on Elysium');row('Supply','1 billion tokens');
  row('Trading fee',draft.fee+'%');row('First buy',hype(request.firstBuy));row('Liquidity vault','Included');
  if(draft.kind===1){
    row('Lifetime editions',draft.editionCap);row('Retired per mint',draft.editionCost+' '+request.symbol);
    row('Fixed dedication',draft.dedication+'% of creator income after liquidity and staking allocations');
    const redemptionBps=Math.round(Number(draft.floor)*100);
    row('Chamber funds',redemptionBps/100+'% for redemption · '+(10000-redemptionBps)/100+'% for edition holder rewards');
    if(draft.collection)row('Collection linked by creator',draft.collection.name+' · '+draft.collection.address+'. Only the new Wellspring editions carry this Chamber’s HYPE rights.');
    row('Before minting','With zero outstanding editions, all Chamber HYPE goes to redemption.');
    row('Redemption','All lifetime slots start backed. Each redemption permanently consumes a slot. Unminted or inaccessible editions can keep a share of the pool reserved indefinitely.');
    row('Rounding and closure','Whole wei left over from dividing rewards go to redemption. After the last redemption, new income stays with the creator. Earned rewards remain claimable.');
    row('Edition artwork','Launch artwork');const img=document.createElement('img');img.src=draft.image || logoURL(request.profile.logo);img.alt='Edition artwork';img.width=80;terms.lastElementChild.lastElementChild.append(img);
  }
  if(draft.kind===2)for(const [label,value] of draft.gift.rows)row(label,value);
  if(draft.share)row('Activate after launch',draft.holderPercent+'% of the routed creator remainder to holders');
}
export function startReview(state){
  if(resumePending())return;
  if(state.pair!=='HYPE'||![2,3].includes(state.fee)||state.share&&state.fee!==3)return;
  draft=state;
  artworkUploadedAt = 0;
  request={name:state.name.trim(),symbol:state.symbol.trim(),metadataURI:'',salt:hexlify(randomBytes(32)),firstBuy:parseEther(state.buy.trim()||'0'),minFirstBuy:0n,creatorPremiumBps:state.fee===3?100:0,
    profile:{logo:state.image?'':state.logo.trim(),description:state.description.trim(),socials:Object.fromEntries(['website','twitter','telegram','discord','extra'].map(key=>[key,(state[key]||'').trim()]))}};
  if(state.kind===1 && state.collection)request.profile.socials.extra=collectionLink(state.collection.address);
  show();summary();status.textContent='Check the current launch fee, first buy and gas with your wallet.';
}
let showingReceipt=false;
export function receiptAction(){return complete?'Launch receipt':pendingLaunch()?'Check confirmation':null}
export function resumePending(){
  const record=pendingLaunch();if(!record)return false;
  show();showingReceipt=true;
  document.querySelector('#save').disabled=false;document.querySelector('#save').textContent='Check confirmation';
  row('Transaction',record.hash);submit.textContent='Check confirmation';
  status.textContent=launchNotice(record,'Launch submitted on Elysium.');
  return true;
}
function checkReceipt(record,provider,waitMs){
  return followLaunch(record,provider,result=>{
    if(result.state==='other'){
      showingReceipt=false;dialog.close();dialog.dispatchEvent(new Event('launchchange'));
      return;
    }
    if(result.state==='reverted'){
      showingReceipt=false;reviewed=null;status.textContent='Launch reverted. Close review to edit and try again.';submit.hidden=true;
      dialog.dispatchEvent(new Event('launchchange'));return;
    }
    if(result.state!=='confirmed'){
      status.textContent=launchNotice(pendingLaunch() || record,result.state==='pending'?'Submitted. Check again for confirmation.':'Confirmation unavailable. Check again.');
      return;
    }
    const {event,binding}=result;
    dialog.classList.toggle('gift-review',binding?.kind===2n);
    complete=true;submit.hidden=true;terms.replaceChildren();row('Transaction',record.hash);
    document.querySelector('#checkout-title').textContent=event?'Token launched':'Transaction confirmed';
    status.textContent=result.setupNotice;
    if(event){row('Token',event.args.token);row('Vault',event.args.vault);}
    if(binding)row('Chamber',binding.chamber);
    for(const [label,href] of result.links)action(label,href);
    dialog.dispatchEvent(new Event('launchchange'));
  },waitMs);
}
let visibleAccount=signedAddress();
sessionEvents.addEventListener('change',()=>{
  const next=signedAddress();
  if(next===visibleAccount)return;
  visibleAccount=next;reviewed=null;
  if(showingReceipt){
    dialog.close();showingReceipt=complete=false;terms.replaceChildren();links.replaceChildren();status.textContent='';
  }
  if(!resumePending() && dialog.open && draft){show();summary();}
  dialog.dispatchEvent(new Event('launchchange'));
});
async function upload(account){
  if (!draft.image || (request.metadataURI && Date.now() - artworkUploadedAt < artworkRefreshMs)) return;
  status.textContent = 'Uploading your logo…';
  const response=await fetch('/api/launch-artwork',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:sessionProof(),png:draft.image.split(",")[1],profile:{name:request.name,symbol:request.symbol,description:request.profile.description,...request.profile.socials}})});
  if(response.status===429 || response.status===503){
    const seconds = Number(response.headers.get('Retry-After'));
    const when = seconds > 0 ? ' in ' + seconds + (seconds === 1 ? ' second' : ' seconds') : ' shortly';
    throw new UserMessage('Montra’s upload service is busy. Your artwork is still here. Try again' + when + '.');
  }
  if(!response.ok)throw new UserMessage('Could not upload the artwork. Your artwork is still here. Try again or use an image link.');
  const image=await response.json();
  if(!image.logo||!image.metadataURI||signedAddress()!==account)throw new UserMessage('Check your account and retry the upload.');
  request={...request,metadataURI:image.metadataURI,profile:{...request.profile,logo:image.logo}};
  artworkUploadedAt = Date.now();
}
async function review(provider,account){
  const quote = await prepareLaunchReview(provider, deployment.factory, request, account);
  const {estimate, gas, minimum, tx} = quote;
  summary();row('Signing wallet',account);row('Launch fee',hype(tx.value-request.firstBuy));row('Total before gas',hype(tx.value));row('Estimated gas',gas.toLocaleString()+' units');
  if(estimate){row('Estimated tokens',formatEther(estimate));row('Minimum received',formatEther(minimum));}
  reviewed=quote;status.textContent='Review these terms before confirming in your wallet.';submit.textContent='Confirm in wallet';
}
submit.onclick=async()=>{
  if(busy||complete)return;
  const record=pendingLaunch();if(record){void checkReceipt(record,reader);return}
  busy=true;submit.disabled=close.disabled=true;
  try{
    const {provider,account}=await walletContext();
    if(resumePending())return;
    await readMarket(provider);
    if(!tier(draft.fee)||tier(draft.fee).preview)throw new UserMessage('This fee tier is currently unavailable.');
    await upload(account);
    if(draft.kind===2 && Number(draft.gift.identity.expires)<=(await provider.getBlock('latest')).timestamp)throw new UserMessage('Recipient lookup expired. Close review and verify the X account again.');
    request.chamber=launchChamber(draft,request.profile.logo);
    if(!reviewed){await review(provider,account);return}
    const tx=await prepareWebsiteLaunch(provider,deployment.factory,{...request,minFirstBuy:reviewed.minimum});
    if(!matchesLaunchReview(reviewed,account,tx)){
      await review(provider,account);
      status.textContent='The wallet or launch terms changed. Review the updated transaction.';
      return;
    }
    await provider.call({...tx,from:account});
    const signer=await provider.getSigner(account);
    if(signedAddress()!==account)throw new UserMessage('Your wallet changed. Check the launch again.');
    const submitted=await broadcastLaunch(signer,tx,account,draft.share?draft.holderPercent*100:0);
    if(signedAddress()===account){resumePending();void checkReceipt(submitted,reader,16000);}
  }catch(err){
    if(!pendingLaunch()){reviewed=null;submit.textContent='Check with wallet'}
    status.textContent=err.code==='ACTION_REJECTED'||err.code===4001?'Wallet request declined. You can try again.':displayMessage(err,'Could not verify the launch. Check the connection and retry.');
  }finally{busy=false;submit.disabled=close.disabled=false}
};
close.onclick=()=>dialog.close();
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
export function openReceipt(){if(!complete)return false;dialog.showModal();return true}
