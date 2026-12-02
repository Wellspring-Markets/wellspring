import {displayMessage} from '/app/user-message.js';
import {signedAddress, signIn, signOut, sessionEvents, ready} from './session.js';

import {headerContents} from './header.mjs';

const header = document.querySelector('.app-bar');
if (!header.querySelector('nav')) header.innerHTML = headerContents(header.dataset.section);

const tools = document.querySelector('.app-tools');
tools.innerHTML = `
  <div class="app-search">
    <button type="button" class="search-toggle" aria-label="Search tokens" aria-expanded="false" aria-controls="token-search"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 4.8 4.8"/></svg></button>
    <label class="search-pill">
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 4.8 4.8"/></svg>
      <input id="token-search" type="search" role="combobox" aria-label="Search tokens by ticker, name or contract address" aria-controls="token-matches" aria-expanded="false" aria-autocomplete="list" placeholder="Search tokens" autocomplete="off" spellcheck="false">
      <kbd aria-hidden="true">/</kbd>
    </label>
    <div class="app-pop search-pop" hidden><p class="search-status" role="status"></p><div id="token-matches" role="listbox" aria-label="Matching tokens"></div></div>
  </div>
  <div class="app-auth">
    <button class="sign-in" type="button">Sign in</button>
    <div class="app-pop auth-pop" hidden><p role="status"></p><button type="button" hidden>Sign out</button></div>
  </div>`;

const nav = header.querySelector('.site-links');
let pointed = null;
function paintHover() {
  nav.classList.toggle('has-highlight', Boolean(pointed));
  if (pointed) {
    nav.style.setProperty('--tab-x', pointed.offsetLeft + 'px');
    nav.style.setProperty('--tab-width', pointed.offsetWidth + 'px');
  }
}
nav.addEventListener('pointerover', event => {
  if (event.pointerType === 'touch') return;
  pointed = event.target.closest('a');
  paintHover();
});
nav.addEventListener('pointerleave', () => { pointed = null; paintHover(); });
new ResizeObserver(paintHover).observe(nav);
if (header.dataset.section === 'home') {
  const about = nav.querySelector('a[href="/#how-it-works"]');
  function syncSection() {
    if (location.hash === '#how-it-works') about.setAttribute('aria-current', 'location');
    else about.removeAttribute('aria-current');
  }
  addEventListener('hashchange', syncSection);
  syncSection();
}

const one = selector => tools.querySelector(selector);
const search = one('#token-search'), list = one('#token-matches');
const searchPop = one('.search-pop'), status = one('.search-status');
const auth = one('.sign-in'), authPop = one('.auth-pop'), signOutButton = one('.auth-pop button');
const toggle = one('.search-toggle');
function focusSearch() {
  toggle.setAttribute('aria-expanded','true');
  search.focus();
}
toggle.addEventListener('click', () => {
  if (toggle.getAttribute('aria-expanded') === 'true') closeSearch();
  else focusSearch();
});
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function enter(elements, distance=8) {
  if (!window.Motion || reduced.matches) return;
  Array.from(elements).forEach((el,i)=>window.Motion.animate(el,
    {opacity:[0.3,1],y:[distance,0]}, {duration:.26,delay:Math.min(i,4)*.028,ease:[.2,.8,.2,1]}));
}
function reveal(pop) {
  if (!pop.hidden) return;
  pop.hidden = false;
  enter([pop],-5);
}
function closeSearch() {
  toggle.setAttribute('aria-expanded','false');
  searchPop.hidden = true;
  search.setAttribute('aria-expanded','false');
  search.removeAttribute('aria-activedescendant');
  selected = -1;
}
const short = address => address.slice(0,6)+'…'+address.slice(-4);
function syncWallet() {
  const address = signedAddress();
  auth.textContent = address ? short(address) : 'Sign in';
  auth.setAttribute('aria-label',address ? 'Wallet options for '+address : 'Sign in with your wallet');
  auth.classList.toggle('connected',Boolean(address));
  authPop.hidden = true;
}
sessionEvents.addEventListener('change',syncWallet);
ready.then(syncWallet);
window.addEventListener('pageshow',syncWallet);
auth.onclick = async () => {
  closeSearch();
  if (!authPop.hidden) { authPop.hidden = true; return; }
  signOutButton.hidden = !signedAddress();
  if (signedAddress()) {
    one('.auth-pop p').textContent = signedAddress();
    reveal(authPop);
    return;
  }
  auth.disabled = true;
  auth.textContent = 'Signing in…';
  try { await signIn(); }
  catch (err) {
    one('.auth-pop p').textContent = err.code===4001 || err.code==='ACTION_REJECTED'
      ? 'Sign-in cancelled. You can still browse tokens.' : displayMessage(err, 'Could not sign in. Check your wallet and try again.');
    reveal(authPop);
  } finally {
    auth.disabled = false;
    if (!signedAddress()) auth.textContent = 'Sign in';
  }
};
signOutButton.onclick = () => { signOut(); auth.focus(); };

let catalog, loadedAt = 0, pending, selected = -1;
async function loadTokens() {
  if (Date.now()-loadedAt<60000 && catalog) return;
  pending ||= import('./catalog.js').then(async ({readCatalog,tokenAvatar,marketURL})=>{
    catalog = {rows:await readCatalog(),tokenAvatar,marketURL};
    loadedAt = Date.now();
  }).finally(()=>{ pending = null; });
  await pending;
}
function renderMatches() {
  const query = search.value.trim().toLowerCase().replace(/^\$/,'');
  const rank = row => {
    const fields = [row.symbol,row.name,row.address].map(v=>v.toLowerCase());
    if (fields.includes(query)) return 0;
    if (fields.some(v=>v.startsWith(query))) return 1;
    return fields.some(v=>v.includes(query)) ? 2 : 3;
  };
  const matches = catalog.rows.map(row=>({row,rank:rank(row)})).filter(item=>item.rank<3)
    .sort((a,b)=>a.rank-b.rank).slice(0,8);
  selected = -1;
  search.removeAttribute('aria-activedescendant');
  list.replaceChildren();
  status.textContent = matches.length ? (query?'Matches':'Recent launches') : (query?'No matching tokens':'No launched tokens yet');
  for (const {row} of matches) {
    const link=document.createElement('a');
    link.href=catalog.marketURL(row.address);
    link.id='token-match-'+list.children.length;
    link.setAttribute('role','option');link.setAttribute('aria-selected','false');link.tabIndex=-1;
    const copy=document.createElement('span'), name=document.createElement('strong'), meta=document.createElement('small');
    name.textContent=row.name || short(row.address);
    meta.textContent=[row.symbol,short(row.address)].filter(Boolean).join(' · ');
    copy.append(name,meta);link.append(catalog.tokenAvatar(row),copy);list.append(link);
  }
}
async function openSearch() {
  toggle.setAttribute('aria-expanded','true');
  authPop.hidden=true;
  reveal(searchPop);
  search.setAttribute('aria-expanded','true');
  const previous = catalog;
  if (!catalog) { status.textContent='Reading Wellspring launches…'; list.replaceChildren(); }
  else renderMatches();
  try { await loadTokens(); if (!searchPop.hidden && catalog !== previous) renderMatches(); }
  catch { if (!searchPop.hidden) status.textContent=catalog?'Showing previously loaded tokens.':'Couldn’t load tokens. Type to retry.'; }
}
search.addEventListener('focus',openSearch);
search.addEventListener('click',()=>{if(searchPop.hidden)openSearch()});
search.addEventListener('input',openSearch);
search.addEventListener('keydown',event=>{
  if (event.key==='Escape') {event.preventDefault();closeSearch();if (toggle.offsetWidth) toggle.focus();return;}
  const rows=Array.from(list.children);
  if (searchPop.hidden || !rows.length) return;
  if (event.key==='Enter') {event.preventDefault();rows[Math.max(0,selected)].click();return;}
  if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  selected=event.key==='ArrowDown'?(selected+1)%rows.length:(selected<=0?rows.length-1:selected-1);
  rows.forEach((el,i)=>el.setAttribute('aria-selected',String(i===selected)));
  search.setAttribute('aria-activedescendant',rows[selected].id);
  rows[selected].scrollIntoView({block:'nearest'});
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && !authPop.hidden){authPop.hidden=true;auth.focus();}
  if(event.key==='/' && !event.metaKey && !event.ctrlKey && !event.altKey &&
      !event.target.closest('input,textarea,select,[contenteditable]')){event.preventDefault();focusSearch();}
});
for (const type of ['pointerdown','focusin']) document.addEventListener(type,event=>{
  if (!event.target.closest('.app-search')) closeSearch();
  if (!event.target.closest('.app-auth')) authPop.hidden=true;
});

enter(document.querySelectorAll('.mast-copy > *, .page-title > *, .market-banner .identity, .creator-head, .directory-head'));
for(const id of ['identity','market','review','dashboard','results']){
  const panel=document.getElementById(id);
  if(panel) new MutationObserver(()=>{
    if(!panel.hidden) enter(panel.matches('#dashboard')?panel.children:[panel],10);
  }).observe(panel,{attributes:true,attributeFilter:['hidden']});
}

// Keep the token identity visually continuous from a listing into its detail page.
const detailName = document.querySelector('.identity #name');
const address = new URLSearchParams(location.search).get('address');
if (detailName && /^0x[0-9a-f]{40}$/i.test(address)) {
  detailName.style.viewTransitionName = 'token-' + address.toLowerCase();
}
