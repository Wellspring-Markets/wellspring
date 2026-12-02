import {UserMessage, displayMessage} from '/app/user-message.js';
import {walletContext} from '../app/wallet-context.js';
// Bundle from the repository root with:
// npx esbuild@0.25.12 website/launch/main.js --bundle --external:/app/session.js --format=esm --minify --outfile=website/launch/app.js
import { formatEther, hexlify, parseEther, randomBytes } from 'ethers';
import {prepareWebsiteLaunch} from './transaction.js';
import {provider as reader} from '../tokens/chain.js';
import {readPolicy,feeShares,percent,hype} from './policy.js';
import {prepareLaunchReview} from './quote.js';
import {pendingLaunch, broadcastLaunch, followLaunch, launchNotice} from './pending.js';
import {matchesLaunchReview} from './review.js';
import {animateDisclosures} from './disclosures.js';
import {firstBuyPreview} from './first-buy.js';
import {logoPicker} from './logo.js';
import {signedAddress,sessionProof,sessionEvents} from '/app/session.js';
import deployment from '../app/network.json';

const form = document.querySelector('#launch-form');
const fields = document.querySelector('#fields');
const review = document.querySelector('#review');
const submit = document.querySelector('#submit');
const edit = document.querySelector('#edit');
const status = document.querySelector('#status');
const rows = document.querySelector('#review-rows');
const value = key => form.elements.namedItem(key).value.trim();
const el=id=>document.getElementById(id);
let marketPolicy, draft, reviewed;
let feeId;
const slider=el('fee-slider');
const feePanel=slider.closest('.fee-panel');
const firstBuySection=document.querySelector('#market .opening');
const buying=()=>Boolean(value('firstBuy')) && !/^(?:0+(?:\.0*)?|\.0+)$/.test(value('firstBuy'));
const refreshBuy = firstBuyPreview(reader, form, signedAddress);
function updateBuyEstimate(){
  refreshBuy(review.hidden, marketPolicy, policy(), feeId==='legacy'?0:feeId==='creator'?2:1);
}
const policy=()=>marketPolicy?.policies.get(feeId);
function exampleHype(rate){
  return (rate/10000).toLocaleString('en-US',{maximumFractionDigits:8})+' HYPE';
}
let poolFeesActive=false;
const feeBar=el('fee-bar');
const legend=el('shares');
function renderFeeChart(selected){
  const shares=feeShares(selected,poolFeesActive);
  const total=Number(selected.config.totalFeePips);
  shares.forEach(([name,rate],index)=>{
    if (!legend.children[index]) {
      const row=document.createElement('div');
      const label=document.createElement('dt');
      label.textContent=name;
      row.append(label,document.createElement('dd'));
      legend.append(row);
      feeBar.append(document.createElement('span'));
    }
    legend.children[index].lastElementChild.textContent=exampleHype(rate);
    feeBar.children[index].style.width=(total ? 100*rate/total : 0)+'%';
  });
}
el('fee-phase').addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button || !policy()) return;
  poolFeesActive=button.value==='active';
  for (const option of el('fee-phase').children) option.setAttribute('aria-pressed',String(option===button));
  renderFeeChart(policy());
});
function updateMarket(){
  const selected=policy();
  el('fee-breakdown').hidden=!selected;
  if(selected){
    const rate=percent(selected.config.totalFeePips);
    el('preview-fee').textContent=rate;
    el('fee-rate').textContent=exampleHype(Number(selected.config.totalFeePips));
    el('fee-basis').hidden=false;
    renderFeeChart(selected);
  }
  if(selected)el('policy-status').textContent=selected.preview?'V2 preview. You can review this split now. Launches open when the mainnet factory is active.':
    selected.premium && deployment.stakingVersion===1?'After launch, use My launches to split creator fees between staking rewards and liquidity.':
    selected.premium && deployment.budgetVersion===1?'After launch, use My launches to set how much of your creator fees goes into liquidity.':
    selected.weights[2]?'Your launch wallet can claim the creator share in My launches.':'Your launch wallet receives no creator fees at this rate.';
  const active=buying();
  el('buy-protection').hidden=!active;
  el('preview-buy').textContent=active?(value('firstBuy')||'0')+' HYPE':'None';
  try{el('preview-total').textContent=marketPolicy?hype(marketPolicy.fee+(active?parseEther(value('firstBuy')||'0'):0n)):'Pending fee';}
  catch{el('preview-total').textContent='Check buy amount';}
}
function chooseFee(){
  if (!marketPolicy) return;
  feeId=Array.from(marketPolicy.policies.keys())[slider.valueAsNumber];
  const selected=policy();
  slider.setAttribute('aria-valuetext',percent(selected.config.totalFeePips));
  el('policy-picker').classList.add('has-choice');
  for(const stop of el('fee-stops').children) stop.setAttribute('aria-pressed',String(stop.value===feeId));
  if(!pending && !launched)status.textContent='';
  updateMarket();
  updateBuyEstimate();
}
slider.addEventListener('input',chooseFee);
// Activating the thumb at its initial position does not fire an input event.
slider.addEventListener('click',chooseFee);
slider.addEventListener('keydown',event=>{
  if (event.key===' ' || event.key==='Enter') {event.preventDefault();chooseFee();}
});
slider.addEventListener('keyup',event=>{
  if (['Home','End','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key) && !feeId) chooseFee();
});
async function getPolicy(provider){
  const loaded=await readPolicy(provider);
  marketPolicy=loaded;
  const options=Array.from(loaded.policies);
  const stops=el('fee-stops');
  stops.replaceChildren();
  options.forEach(([id,p],index)=>{
    const stop=document.createElement('button');
    stop.type='button';stop.value=id;stop.setAttribute('aria-pressed','false');
    const rate=document.createElement('strong');
    rate.textContent=percent(p.config.totalFeePips)+(p.preview?' (preview)':'');
    stop.append(rate);
    stop.onclick=()=>{slider.value=index;chooseFee();};
    stops.append(stop);
  });
  const preferred=options.find(([id])=>id===feeId) ||
    options.find(([id,p])=>id==='creator' && !p.preview) ||
    options.find(([,p])=>!p.preview) || options[0];
  slider.max=options.length-1;
  slider.value=options.indexOf(preferred);
  el('policy-picker').hidden=false;
  slider.disabled=options.length===1;
  slider.hidden=options.length===1;
  chooseFee();
}
let busy = false;
let pending = pendingLaunch();
let activeAccount=signedAddress();
let launched = false;
sessionEvents.addEventListener('change', () => {
  if(activeAccount!==signedAddress()){
    activeAccount=signedAddress();
    reviewed=undefined;
    const wasReceipt=Boolean(pending || launched);
    pending=pendingLaunch();launched=false;
    if(pending)showPending();
    else if(wasReceipt)resetReview();
  }
  setButton();
  updateBuyEstimate();
});

function updatePreview() {
  document.querySelector('#preview-name').textContent = value('tokenName') || 'Your token';
  document.querySelector('#preview-symbol').textContent = value('ticker');
  const description = document.querySelector('#preview-description');
  description.textContent = value('description');
  description.hidden = !description.textContent;
  updateMarket();
}

const artwork = logoPicker(form);
animateDisclosures(form);
form.addEventListener('input',event=>{
  if (['firstBuy','ticker'].includes(event.target.name)) updateBuyEstimate();
  if(review.hidden && !busy)status.textContent='';
  updatePreview();
});
updatePreview();

function line(label, content, list=rows) {
  const row = document.createElement('div');
  const term = document.createElement('dt');
  const definition = document.createElement('dd');
  term.textContent = label;
  definition.textContent = content;
  row.append(term, definition);
  list.append(row);
}

function setButton() {
  const previewOnly=!review.hidden && policy()?.preview && !pending;
  submit.disabled = busy || previewOnly;
  edit.disabled = busy;
  submit.hidden = launched;
  submit.textContent=busy?'Checking…':previewOnly?'Awaiting V2 activation':pending?'Check transaction':reviewed?'Confirm in wallet →':
    review.hidden?'Review launch →':signedAddress()?'Check launch →':'Sign in to launch →';
}
function showReview(visible){
  if (visible) el('review-fee-details').append(feePanel);
  else firstBuySection.before(feePanel);
  fields.hidden = fields.disabled = visible;
  review.hidden = !visible;
  edit.hidden = !visible || Boolean(pending);
  updateBuyEstimate();
  status.textContent='';
  setButton();
  (visible ? el('review-title') : form.elements.tokenName).focus();
}
function resetReview(){
  reviewed=draft=undefined;rows.replaceChildren();
  review.querySelectorAll('a.market-link').forEach(link=>link.remove());
  el('review-title').textContent='Review launch';el('review-gas-note').hidden=false;
  el('review-fee-details').hidden=false;
  showReview(false);
}
edit.onclick=resetReview;

function summarize(request){
  rows.replaceChildren();line('Token',request.name+' · '+request.symbol);
  const {profile}=request;
  if (profile.description) line('Description', profile.description);
  if (artwork.image()) line('Logo', form.elements.logoFile.files[0].name);
  else if (profile.logo) line('Logo', profile.logo);
  if (request.metadataURI) line('Artwork metadata', request.metadataURI);
  for (const [key,label] of Object.entries({website:'Website', twitter:'X', telegram:'Telegram', discord:'Discord'})) {
    if (profile.socials[key]) line(label,profile.socials[key]);
  }
  line('Market','1 billion tokens · HYPE on Elysium');
  const selected=policy();
  const totalFee=percent(selected.config.totalFeePips);
  el('review-fee-rate').textContent=totalFee+' trading fee'+(selected.preview?' · V2 preview':'');
  if(marketPolicy.treasury)line('Treasury address',marketPolicy.treasury);
  line('Launch fee',hype(marketPolicy.fee));line('Opening buy',request.firstBuy?hype(request.firstBuy):'None');
  if(request.firstBuy && !request.minFirstBuy)line('Minimum received','99% of the simulated buy');
  if(request.minFirstBuy)line('Minimum received',formatEther(request.minFirstBuy)+' '+request.symbol);
  line('Total before gas',hype(marketPolicy.fee+request.firstBuy));
}
function readRequest() {
  if (!value('tokenName') || !value('ticker')) throw new UserMessage('Enter a token name and ticker.');
  let firstBuy;
  try {
    firstBuy = buying()?parseEther(value('firstBuy') || '0'):0n;
  } catch { throw new UserMessage('Use decimal amounts with up to 18 decimal places.'); }
  if(buying() && firstBuy<=0n)throw new UserMessage('Enter a positive opening buy in HYPE.');
  return {
    name:value('tokenName'), symbol:value('ticker'), metadataURI:'',
    profile:{ logo:artwork.link(), description:value('description'), socials:{ twitter:value('twitter'), website:value('website'), telegram:value('telegram'), discord:value('discord'), extra:'' } },
    salt:hexlify(randomBytes(32)), firstBuy, minFirstBuy:0n, creatorPremiumBps:policy().premium
  };
}

function showPending(){
  showReview(true);rows.replaceChildren();review.querySelectorAll('a.market-link').forEach(link=>link.remove());
  el('review-title').textContent='Check transaction';el('review-fee-details').hidden=true;
  status.textContent=launchNotice(pending,'A launch was submitted from this tab. Check its confirmation on Elysium.');
}
function checkReceipt(record,provider,waitMs){
  return followLaunch(record,provider,result=>{
    if(result.state==='other' || result.state==='reverted'){
      pending=null;resetReview();
      if(result.state==='reverted')status.textContent='The transaction reverted. Your token was not launched. Review the details to try again.';
      return;
    }
    if(result.state!=='confirmed'){
      status.textContent=launchNotice(pendingLaunch() || record,result.state==='pending'?'Submitted on Elysium. Check again for confirmation.':'Confirmation unavailable. Check again.');
      return;
    }
    const {event,binding}=result;
    pending=null;launched=true;edit.hidden=true;rows.replaceChildren();
    el('review-title').textContent=event?'Token launched':'Transaction confirmed';
    if(event){line('Token',event.args.token);line('Vault',event.args.vault);}
    if(binding)line('Chamber',binding.chamber);
    for(const [label,href] of result.links){
      const link=document.createElement('a');link.className='market-link';link.textContent=label+' →';link.href=href;review.append(link);
    }
    line('Transaction',record.hash);
    el('review-fee-details').hidden=el('review-gas-note').hidden=true;
    status.textContent=result.setupNotice;setButton();
  },waitMs);
}

async function reviewLaunch(request, provider, account) {
  const quote = await prepareLaunchReview(provider, deployment.factory, request, account);
  const {estimate, gas, minimum, tx} = quote;
  marketPolicy.fee=tx.value-request.firstBuy;
  updateMarket();
  reviewed=quote;
  summarize({...request, minFirstBuy:minimum});
  line('Signing wallet',account);
  if(marketPolicy.treasury?.toLowerCase()===account.toLowerCase())line('Treasury wallet','Your wallet also receives the treasury share.');
  if(estimate)line('Estimated tokens',Number(formatEther(estimate)).toLocaleString(undefined,{maximumSignificantDigits:8})+' '+request.symbol);
  line('Estimated gas',gas.toLocaleString() + ' units');
  status.textContent = '';
  document.querySelector('#review-title').focus();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || launched) return;
  if(pending){void checkReceipt(pending,reader);return;}
  busy = true;
  setButton();
  try {
    if(!pending && review.hidden){
      artwork.check();
      if(!marketPolicy) await loadPolicy();
      if(!policy()){
        slider.focus();
        throw new UserMessage('Choose a trading fee before reviewing your launch.');
      }
      draft=readRequest();
      summarize(draft);
      showReview(true);
      return;
    }
    if(!pending && policy()?.preview)throw new UserMessage('This fee policy is awaiting V2 mainnet activation.');
    fields.disabled = true;
    status.textContent = 'Waiting for your wallet…';
    const {provider, account} = await walletContext();
    if(pendingLaunch(account)){pending=pendingLaunch(account);showPending();return;}

    if (artwork.image() && (!draft.artworkTime || Date.now() - draft.artworkTime > 45*60*1000)) {
      status.textContent = 'Uploading your logo…';
      const {name,symbol,profile} = draft;
      const response = await fetch('/api/launch-artwork', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session:sessionProof(),png:artwork.image(),profile:{name,symbol,description:profile.description,...profile.socials}})
      });
      if (!response.ok) throw new UserMessage(response.status===429 ? 'The image service is busy. Try again later or use an image link.' : 'Could not upload your logo. Retry or go back and use an image link.');
      const uploaded = await response.json();
      if (!uploaded.logo || !uploaded.metadataURI) throw new UserMessage('The image service did not return a logo. Try again.');
      draft = {...draft,profile:{...profile,logo:uploaded.logo},metadataURI:uploaded.metadataURI,artworkTime:Date.now()};
    }
    status.textContent = 'Checking the launch on Elysium…';
    if (!reviewed) { await reviewLaunch(draft, provider, account); return; }
    const tx = await prepareWebsiteLaunch(provider, deployment.factory, {...draft,minFirstBuy:reviewed.minimum});
    if (!matchesLaunchReview(reviewed, account, tx)) {
      reviewed = undefined;
      await reviewLaunch(draft, provider, account);
      status.textContent = 'The wallet or launch terms changed. Review the updated transaction.';
      return;
    }
    try {
      await provider.call({...tx,from:account});
    } catch (error) {
      reviewed = undefined;
      throw error;
    }
    status.textContent = 'Confirm the launch in your wallet.';
    const signer = await provider.getSigner(account);
    if (!reviewed || signedAddress()?.toLowerCase() !== account.toLowerCase()) throw new UserMessage('Sign in with the reviewed account before launching.');
    const submitted=await broadcastLaunch(signer,tx,account,0);
    if(signedAddress()===account){
      pending=submitted;showPending();void checkReceipt(submitted,reader,45000);
    }
  } catch (err) {
    status.textContent = err.code === 4001 || err.code === 'ACTION_REJECTED' ? 'Wallet request declined. You can try again.' :
      pending ? launchNotice(pending,'Confirmation unavailable. Check again.') :
      displayMessage(err, 'Could not prepare the launch. Check your wallet and try again.');
  } finally {
    busy = false;
    fields.disabled = Boolean(!review.hidden || pending || launched);
    setButton();
  }
});
let loadingPolicy;
function loadPolicy(){
  return loadingPolicy ??= getPolicy(reader).finally(()=>{ loadingPolicy=undefined; });
}
loadPolicy().catch(()=>{
  el('fee-rate').textContent=el('preview-fee').textContent='Unavailable';
  el('policy-status').textContent='Couldn’t read Elysium fees. Review launch will retry.';
});
if(pending)showPending();
setButton();
