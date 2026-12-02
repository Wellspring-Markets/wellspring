import {checkCollection} from '../../sdk/edition-project.mjs';
import {provider} from '../tokens/chain.js';
import {hypeSplit,updateHypeSplit} from './hype-split.js';
const {animate}=window.Motion;
import {startReview,openReceipt,receiptAction,resumePending,marketTerms,readMarket} from './checkout.js';
import {logoURL, readLaunchArtwork} from '../launch/logo.js';
import {makeScene} from './scene.js';
import deployment from '../app/network.json';
import {launchChecklist, socialLabels} from './launch-checklist.js';
import {mountGiftFields} from './gift-fields.js';
import icons from './icons.json';

const $ = (selector) => document.querySelector(selector);
const assets = [
  ['HYPE','Hyperliquid','Core'],['MONTRA','Montra','Core'],['KNTQ','Kinetiq','Core'],
  ['wSPYx','S&P 500 ETF','Indices'],['wQQQx','Nasdaq-100 ETF','Indices'],
  ['wNVDAx','NVIDIA','Stocks'],['EQTSLA','Tesla','Stocks'],['EQSPCX','SpaceX','Stocks'],['EQANT','Anthropic','Stocks'],
  ['NVDA3L','NVIDIA 3× long','Leveraged'],['ANT3L','Anthropic 3× long','Leveraged']
];
const state = {name:'',symbol:'',description:'',image:'',website:'',twitter:'',telegram:'',discord:'',
  logo:'',pair:'HYPE',supply:'1000000000',vault:true,window:0,buy:'',fee:null,share:null,holderPercent:25,kind:0,gift:{},editionCap:"100",editionCost:"100000",dedication:"50",floor:"80",collectionInput:'',collection:null};
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let imageBusy=false;
let scene, art=null, mediaVersion=0, mediaError='', feeQuestion=0;
let category='All', marketFade;
const buysByPair = new Map();
const seen = new Set();
const escape = (value) => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:5});
const tick = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10 3.5 3.5 7.5-8"/></svg>';
const completionMark = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m2.5 10.8 4.5 4.1L17.5 4.7"/></svg>';
const alertIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v7m0 3v1"/></svg>';

const choice = (key,value,title,description,active=false) => `<button class="decision" data-key="${key}" data-value="${value}" aria-pressed="${active}"><span><b>${title}</b><small>${description}</small></span><i>${active?tick:''}</i></button>`;
function motionIn(el,delta=7) {
  if(!reduced.matches && el)animate(el,{opacity:[.65,1],y:[delta,0]},{duration:.18,ease:[.2,.8,.2,1]});
}
function field(key,label,extra=''){
  return `<label class="field"><span>${label}</span><input data-field="${key}" value="${escape(state[key])}" ${extra}></label>`;
}
function identity(){
  const artIcon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6"/></svg>';
  return `<div class="identity-art"><div class="media" id="drop"><label class="upload">${state.image?'<img src="'+state.image+'" alt="">':artIcon}<input type="file" id="art" aria-label="Upload token image" accept="image/png,image/jpeg,image/webp,image/gif"></label><label class="upload-caption" for="art"><b>Token image</b><small><span class="upload-methods">Choose, drop or paste · </span>Up to 2 MB</small></label>${state.image||mediaError?'<button class="studio-action" data-action="remove-art">Remove</button>':''}</div>
  ${!state.image?field('logo','Image link <small>Optional</small>','type="url" placeholder="https:// or ipfs://"'):''}
  </div>
  ${mediaError?'<p id="art-error" role="alert" class="error">'+escape(mediaError)+'</p>':''}
  <div class="row">${field('name','Token name','maxlength="48" placeholder="Elysian Olive"')}${field('symbol','Symbol','maxlength="16" placeholder="OLIVE"')}</div>
  <label class="field"><span>Description <small>Optional</small></span><textarea data-field="description" rows="2" maxlength="600" placeholder="What is your token for?">${escape(state.description)}</textarea></label><fieldset class="identity-links"><legend>Website &amp; socials <small>Optional</small></legend>
    <div class="link-grid">${Object.entries(socialLabels).map(([key,label])=>field(key,label,'type="url" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://"')).join('')}</div>
  </fieldset>`;
}
function marketTiles(){
  return assets.filter(a=>category==='All'||a[2]===category).map(([symbol,name])=>
    `<button class="asset-tile" draggable="${symbol==='HYPE'}" data-asset="${symbol}" aria-label="${escape(name)} (${symbol})" aria-pressed="${state.pair===symbol}" ${symbol!=='HYPE'?'aria-disabled="true" data-soon aria-description="Coming soon"':''}><img src="${icons[symbol]}" alt=""><span><b>${symbol}</b><small>${escape(name)}</small></span><i aria-hidden="true">${tick}</i></button>`).join('');
}
function switchCategory(next){
  if(next===category)return;
  category=next;
  document.querySelectorAll('[data-category]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.category===next));
  const grid=$('.asset-grid');
  marketFade?.stop();
  function replace(){
    if(!grid.isConnected||category!==next)return;
    grid.innerHTML=marketTiles();
    grid.inert=false;
    if(reduced.matches){grid.style.opacity='1';return}
    marketFade=animate(grid,{opacity:[0,1]},{duration:.14,ease:'easeOut'});
  }
  if(reduced.matches){replace();return}
  grid.inert=true;
  marketFade=animate(grid,{opacity:0},{duration:.085,ease:'easeIn',onComplete:replace});
}
function market(){
  return `<fieldset class="providers"><legend>Provider</legend>
    <div class="provider-options">
      <label class="provider-option"><input type="radio" name="provider" value="Montra" checked><img src="${icons.MONTRA}" alt=""><span>Montra</span></label>
      ${[1,2].map(slot=>`<button type="button" class="provider-option" data-soon aria-disabled="true" aria-description="Coming soon" aria-label="Upcoming provider ${slot}">???</button>`).join('')}
    </div></fieldset>
  <div class="asset-head"><span class="lab">Trading pair</span><div class="filter" aria-label="Market category">${['Core','Indices','Stocks','Leveraged','All'].map(c=>`<button data-category="${c}" aria-pressed="${c===category}">${c}</button>`).join('')}</div></div>
  <div class="asset-grid" id="market-tiles">${marketTiles()}</div>
  <div class="fixed-term"><span>Total supply</span><strong>1 billion <small>tokens</small></strong></div>
  <p class="help">Set by the Wellspring factory. The supply starts in the locked Montra pool.</p>
  ${field('buy','Your first buy <small>Optional · <span id="buy-unit">'+state.pair+'</span></small>','inputmode="decimal" placeholder="0" autocomplete="off"')}
  <p class="help">Leave empty to launch without buying.</p>`;
}
function shareSlider(id){
  return `<input id="${id}" class="share-slider" type="range" min="1" max="100" step="1" value="${state.holderPercent}">`;
}
function syncShareSlider(input){
  const value=state.holderPercent;
  input.value=value;
  input.setAttribute('aria-valuetext',value+'%');
  input.style.setProperty('--fill',(value-1)/99*100+'%');
}
function fees(){
  if(feeQuestion===0)return `<div class="vault-included"><i>${completionMark}</i><span>Liquidity vault included</span></div>
    ${choice('share','yes','Share with holders','Use the 3% trading fee and set aside part of your creator income for weekly holder payouts.',state.share===true)}
    ${choice('share','no','Skip holder payouts','Choose between a 2% vault launch and a 3% launch with creator income.',state.share===false)}`;
  const crumb=`<div class="answer"><span>${state.share?'Weekly holder payouts':'No holder payouts'}</span><button class="studio-action" data-action="change-sharing">Edit payouts</button></div>`;
  if(!state.share)return crumb+
    choice('fee',2,'2% · Fund the vault',state.kind?'Remove the selected Chamber and use the 2% trading fee.':'Trading fees fund the liquidity vault, Wellspring treasury and Montra.',state.fee===2)+
    choice('fee',3,'3% · Earn creator fees','Also earn a creator share from trading fees.',state.fee===3);
  return crumb+`<div class="portion"><label for="portion">Share of creator income</label><output id="percent" for="portion">${state.holderPercent}%</output></div>
    ${shareSlider('portion')}
    <div class="scale"><span>1%</span><span>100%</span></div>
    <div class="payout-example" id="payout-example"></div>
    <p class="help">The trading fee is 3%. After launch, activate holder payouts and route creator withdrawals to the payout contract. Holders claim once you publish the weekly allocation.</p>`;
}
function renderChambers(){
  if(deployment.chamberVersion!==1)return;
  const kinds=deployment.chamberKinds || [];
  $('#chamber-options').innerHTML=
    '<div class="chamber-choices">'+(kinds.includes(1)?choice('kind',1,'Relics','Retire launch tokens for numbered artwork with HYPE rights.',state.kind===1):'')+
    (kinds.includes(2)?choice('kind',2,'Tithe','Give someone on X a share of your creator fees.',state.kind===2):'')+'</div>'+
    (state.kind?'<button type="button" class="studio-action chamber-remove" data-key="kind" data-value="0">Remove Chamber</button>':'');
  $('#chamber-settings').innerHTML=
    (state.kind===1?field('editionCap','Lifetime editions','inputmode="numeric" maxlength="32"')+field('editionCost','Tokens retired per edition','inputmode="decimal" maxlength="40"')+
      hypeSplit({id:'edition-dedication',title:'Fund Relics',left:'Relics',right:'Your remaining share',
        sliderLabel:'Chamber share of creator fees',min:0.01,
        description:'Choose how much of your creator fees goes to the Chamber after liquidity and staking are funded.'})+hypeSplit({id:'edition-split',title:'Split the Chamber’s share',left:'Redemption pool',right:'Edition holder rewards',
        sliderLabel:'Redemption share of Chamber funds',
        description:'Choose how Chamber funds are divided while editions are held. With no outstanding editions, all funding goes to redemption.'})+
      '<p class="help">Each mint creates a numbered NFT using your Token identity image. Every edition shares that artwork.</p>'+
      '<div class="edition-project"><label class="field"><span>Existing NFT project <small>Optional</small></span><input id="collection-address" placeholder="Collection contract on Elysium" autocomplete="off" spellcheck="false"></label><button type="button" class="studio-action" id="check-collection">Check collection</button><p class="help" id="collection-status" role="status"></p><p class="help">Add a creator-supplied reference to an ERC-721 or ERC-1155 collection. The address check confirms the reported token standard. Only the new Wellspring editions carry these HYPE rights.</p></div>':state.kind===2?'<div id="gift-fields"></div>':'');
  if(state.kind===1){
    for(const [id,key,left,right] of [['edition-dedication','dedication','the Chamber','you'],['edition-split','floor','redemption','edition holder rewards']]){
      const slider=document.getElementById(id);
      slider.value=state[key];
      updateHypeSplit(slider,left,right);
      slider.oninput=()=>{
        state[key]=slider.value;
        updateHypeSplit(slider,left,right);
        updateChecklist();
      };
    }
    mountCollection();
  }
  const giftFields=$('#gift-fields');
  if(giftFields)mountGiftFields(giftFields,{initial:state.gift,onChange:gift=>{
    if(giftFields.isConnected){state.gift=gift;updateChecklist()}
  }});
}
function mountCollection(){
  const input=$('#collection-address'),button=$('#check-collection'),status=$('#collection-status');
  let revision=0;
  input.value=state.collectionInput;
  function show(){
    button.disabled=!input.value.trim();
    status.textContent=state.collection?state.collection.name+' · '+state.collection.standard:input.value.trim()?'Check the collection before launch.':'';
  }
  input.oninput=()=>{
    revision++;state.collectionInput=input.value;state.collection=null;
    show();updateChecklist();
  };
  button.onclick=async()=>{
    const request=++revision;
    button.disabled=true;status.textContent='Checking Elysium…';
    try{
      const collection=await checkCollection(provider,input.value.trim());
      if(!input.isConnected || request!==revision)return;
      state.collection=collection;show();
    }catch(e){
      if(!input.isConnected || request!==revision)return;
      state.collection=null;button.disabled=false;status.textContent=e.code?'Could not read the collection. Check the address and retry.':e.message;
    }
    updateChecklist();
  };
  show();
}
function currentChecklist() {
  return launchChecklist(state, {seen, artworkUrl:logoURL(state.logo.trim()), imageBusy, mediaError});
}
function updateChecklist(){
  const checklist = currentChecklist();
  const {items, completeCount, readyToReview, progressText} = checklist;
  $('#progress-text').textContent=progressText;
  $('#progress-meter').style.setProperty('--progress',completeCount/items.length*100+'%');
  const action = receiptAction();
  $('#save').disabled=!action && !readyToReview;
  $('#save').textContent=action || 'Review launch';
  for(const item of items){
    let row=document.getElementById('check-'+item.key);
    if(!row){
      row=document.createElement('li');row.id='check-'+item.key;
      row.innerHTML='<i aria-hidden="true"></i><span><b></b><small></small></span><button class="studio-action" data-open="'+item.key+'"></button>';
      row.querySelector('b').textContent=item.title;$('#checks').append(row);
    }
    const status=item.status,button=row.querySelector('button');
    if(row.className!==status){row.className=status;row.querySelector('i').innerHTML=status==='pending'?'·':status==='ready'?completionMark:alertIcon}
    row.querySelector('small').textContent=item.value;
    button.textContent=status==='pending'?'Review':status==='ready'?'View':'Fix';
    button.setAttribute('aria-label',button.textContent+' '+item.title);
    button.setAttribute('aria-expanded',String(active===item.key));
  }
  return checklist;
}
function streamValues(){
  if(!state.fee)return [];
  return marketTerms(state.fee, false);
}
function updatePainting(){
  updateName();
  scene?.update(state,streamValues());
  updateChecklist();
}
function example(){
  if(!$('#percent'))return;
  $('#percent').textContent=state.holderPercent+'%';
  syncShareSlider($('#portion'));
  $('#payout-example').textContent=`For every 1 ${state.pair} of creator income routed, ${fmt(state.holderPercent/100)} goes to holders and ${fmt(1-state.holderPercent/100)} stays yours.`;
}
function updateName(){const ticker=state.symbol.trim().replace(/^\$+/,'');const caption=[state.name.trim(),ticker&&'$'+ticker].filter(Boolean).join(' / ')||'Untitled token';$('#model-label').textContent=caption;$('#model-label').title=caption;$('#model-sub').textContent=state.pair+' · '+(state.kind===1?'Relics':state.kind===2?'Tithe':'Liquidity vault')}
const instrument=$('.instrument'),kitEl=$('#paint-kit');
let active=null,returnTo=null;
const titles={name:'Token identity',symbol:'Token identity',links:'Token identity',pair:'Market',buy:'Market',vault:'Liquidity vault',route:'Trading fees',holders:'Holder payouts'};
const region=key=>['pair','buy'].includes(key)?'market':['vault','route','holders'].includes(key)?'fees':'identity';
function renderEditor(){
  marketFade?.stop();
  if(!active)return;
  const views={name:identity,symbol:identity,links:identity,pair:market,buy:market,
    vault:()=>'<p class="help">Every Wellspring launch includes a liquidity vault. It uses its trading fees to buy your token and add locked liquidity with '+escape(state.pair)+'.</p><button class="studio-action" data-open="route">Route trading fees</button>',route:fees,holders:fees};
  $('#kit-title').textContent=titles[active];
  $('#fields').scrollTop=0;
  $('#fields').innerHTML=views[active]()+'<p class="message error" id="notice" role="status"></p>';
  if(region(active)==='identity'||region(active)==='market')seen.add(region(active));
  if(active==='vault'||$('#fields .vault-included'))seen.add('vault');
  example();
  const checklist = updateChecklist();
  if(region(active)==='market')$('#notice').textContent=checklist.buyError;
  return checklist;
}
function openEditor(key,trigger){
  if(!titles[key])return;
  if(trigger&&!kitEl.contains(trigger))returnTo=trigger;
  else if(!active)returnTo=document.querySelector('.paint-tools [data-open="'+({identity:'name',market:'pair',fees:'route'}[region(key)])+'"]');
  active=key;
  if(key==='holders'||key==='route')feeQuestion=state.share===null||key==='holders'&&!state.share?0:1;
  instrument.dataset.region=region(key);kitEl.dataset.editor=key;kitEl.hidden=false;
  const {invalidLink} = renderEditor();
  document.querySelectorAll('.paint-tools button').forEach(b=>b.setAttribute('aria-expanded',String(region(b.dataset.open)===region(key))));
  const focus={name:'[data-field=name]',symbol:'[data-field=symbol]',links:invalidLink?'[data-field="'+invalidLink+'"]':'[data-field=website]',buy:'[data-field=buy]',pair:'.providers input:checked',route:'[data-key][aria-pressed=true], [data-key], #portion',holders:'#portion, [data-key=share]'}[key];
  const el=focus&&kitEl.querySelector(focus)||$('#kit-title');
  if(matchMedia('(max-width:650px)').matches&&trigger?.closest('.editor'))instrument.scrollIntoView({block:'start',behavior:'instant'});
  el.focus({preventScroll:true});el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant',container:'nearest'});motionIn(kitEl,3);
}
function closeEditor(){
  if(!active)return;
  active=null;kitEl.hidden=true;delete instrument.dataset.region;$('#fields').replaceChildren();
  document.querySelectorAll('.paint-tools button').forEach(b=>b.setAttribute('aria-expanded','false'));
  updateChecklist();returnTo?.focus({preventScroll:true});returnTo=null;
}
function save(){
  if(openReceipt()||resumePending())return;
  if(!currentChecklist().readyToReview)return;
  startReview({...state});
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-soon')){showSoon(b);return}
  if(b.dataset.open)return openEditor(b.dataset.open,b);
  if(b.id==='save')return save();
  if(b.id==='close-kit')return closeEditor();
  if(b.dataset.key==='kind'){
    state.kind=Number(b.dataset.value);
    if(state.kind)state.fee=3;
    closeEditor();renderChambers();updatePainting();
    const next=$('#chamber-options [aria-pressed="true"]') || $('#chamber-options button');next?.focus({preventScroll:true});return
  }
  if(b.dataset.key==='share'){
    const share=b.dataset.value==='yes';if(state.share!==share)state.fee=share||state.kind?3:null;
    state.share=share;feeQuestion=1;renderEditor();updatePainting();($('#portion')||$('[data-key=fee]')||$('[data-key=share]')||$('#kit-title')).focus({preventScroll:true});motionIn($('#fields'));return
  }
  if(b.dataset.key==='fee'){state.fee=+b.dataset.value;if(state.fee===2 && state.kind){state.kind=0;renderChambers()}renderEditor();updatePainting();const selected=$('[data-key="fee"][aria-pressed=true]');selected?.focus({preventScroll:true});motionIn(selected,2);return}
  if(b.dataset.category)return switchCategory(b.dataset.category);
  if(b.dataset.asset)return fitPair(b.dataset.asset);
  if(b.dataset.action==='change-sharing'){feeQuestion=0;renderEditor();($('#portion')||$('[data-key=fee]')||$('[data-key=share]')||$('#kit-title')).focus({preventScroll:true});motionIn($('#fields'));return}
  if(b.dataset.action==='remove-art'){mediaVersion++;imageBusy=false;state.image='';art=null;mediaError='';scene?.face(state.symbol);renderEditor()}
});
$('#fields').addEventListener('input',e=>{
  if(e.target.id==='portion'){state.holderPercent=Number(e.target.value);example();updatePainting();return}
  const k=e.target.dataset.field;if(!k)return;state[k]=e.target.value;$('#notice').textContent='';
  if(k==='logo' && !state.image && logoURL(state.logo.trim())){
    mediaError='';$('#art-error')?.remove();$('[data-action="remove-art"]')?.remove();
  }
  if(k==='symbol')scene?.face(state.symbol,art);if(k==='name'||k==='symbol'){updateName();scene?.update(state,streamValues())}
  const checklist = updateChecklist();
  if(k==='buy')$('#notice').textContent=checklist.buyError;
});
async function loadFile(file){
  if(!file)return;
  const version=++mediaVersion;
  imageBusy=true;mediaError='';updateChecklist();
  try{
    const artwork = await readLaunchArtwork(file);
    if(version!==mediaVersion)return;
    state.image=artwork.toPngDataUrl();state.logo='';art=artwork.image;scene?.face(state.symbol,art);
  }catch(e){if(version===mediaVersion)mediaError=e.message||'Choose another image.'}
  finally{if(version===mediaVersion){imageBusy=false;if(active&&region(active)==='identity')renderEditor();updateChecklist()}}
}
document.addEventListener('change',e=>{if(e.target.id==='art')loadFile(e.target.files[0])});document.addEventListener('paste',e=>{if((active==='name'||active==='symbol')&&e.clipboardData.files.length){e.preventDefault();loadFile(e.clipboardData.files[0])}});document.addEventListener('dragover',e=>{if(e.target.closest('#drop'))e.preventDefault()});document.addEventListener('drop',e=>{if(e.target.closest('#drop')){e.preventDefault();loadFile(e.dataTransfer.files[0])}});

function fitPair(pair){
  if(pair!=='HYPE'||state.pair===pair)return;
  buysByPair.set(state.pair,state.buy);state.pair=pair;state.buy=buysByPair.get(pair)??'';
  const buy=$('[data-field=buy]');
  if(buy){buy.value=state.buy;$('#buy-unit').textContent=pair;updateBuyNotice()}
  document.querySelectorAll('[data-asset]').forEach(t=>t.setAttribute('aria-pressed',t.dataset.asset===pair));
  updateName();example();updatePainting();
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&active&&!e.defaultPrevented)closeEditor();
  if(e.key==='Enter'&&e.target.matches('[data-field]:not(textarea)')){e.preventDefault();closeEditor()}
});
$('#shade').addEventListener('click',closeEditor);
const dragType='application/x-wellspring-pair';
document.addEventListener('dragstart',e=>{
  const tile=e.target.closest('[data-asset], [data-fit]');if(!tile||tile.hasAttribute('data-soon')){e.preventDefault();return;}
  e.dataTransfer.setData(dragType,tile.dataset.asset||tile.dataset.fit);e.dataTransfer.effectAllowed='copy';
});
instrument.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes(dragType)){e.preventDefault();e.dataTransfer.dropEffect='copy';instrument.classList.add('receiving')}});
instrument.addEventListener('dragleave',e=>{if(!instrument.contains(e.relatedTarget))instrument.classList.remove('receiving')});
document.addEventListener('dragend',()=>instrument.classList.remove('receiving'));
instrument.addEventListener('drop',e=>{
  if(!e.dataTransfer.types.includes(dragType))return;
  e.preventDefault();instrument.classList.remove('receiving');const pair=e.dataTransfer.getData(dragType);if(pair==='HYPE'){fitPair(pair);closeEditor()}
});
$('#checkout').addEventListener('launchchange',updateChecklist);
updateName();updateChecklist();
scene=makeScene($('#scene'),{openKit:key=>openEditor(key),paused:reduced.matches});
reduced.addEventListener('change',()=>scene.pause(reduced.matches));
scene.face(state.symbol,art);updatePainting();

const tip=document.createElement('div');tip.className='coming-tip';tip.textContent='Coming soon';tip.hidden=true;$('.chambers-workspace').append(tip);
let tipTimer;
function showSoon(tile){
  const r=tile.getBoundingClientRect();
  clearTimeout(tipTimer);tip.hidden=false;tip.style.left=Math.max(52,Math.min(innerWidth-52,r.left+r.width/2))+'px';tip.style.top=Math.max(28,r.top-4)+'px';
  tipTimer=setTimeout(()=>{tip.hidden=true},2200);
}
for(const event of ['pointerover','focusin'])document.addEventListener(event,e=>{const t=e.target.closest('[data-soon]');if(t)showSoon(t);else tip.hidden=true});
document.addEventListener('scroll',()=>{tip.hidden=true},true);
if(deployment.chamberVersion===1){
  const section=$('#custom-chambers');
  section.hidden=false;
  section.after($('.actionbar'));
  renderChambers();
  section.addEventListener('input',event=>{
    const key=event.target.dataset.field;
    if(key){state[key]=event.target.value;updateChecklist()}
  });
}
readMarket().then(updatePainting).catch(()=>{ $('#save-status').textContent='Live fees will be checked at review.'; });
const requestedChamber=new URLSearchParams(location.search).get('chamber');
if(!resumePending() && deployment.chamberVersion===1){
  const kind={edition:1,gift:2,tithe:2}[requestedChamber];
  if(requestedChamber==='choose' || deployment.chamberKinds?.includes(kind)){
    if(kind){state.kind=kind;state.fee=3;renderChambers();updatePainting()}
    $('#custom-title').focus({preventScroll:true});$('#custom-chambers').scrollIntoView({block:'start'});
  }
}
