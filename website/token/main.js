import {mountEdition} from '../edition/panel.js';
import {chamberSnapshot} from '../app/chamber-discovery.js';
import {resolveChamberFunding} from '../edition/funding.js';
import {logoReader,loadTokenImage} from '../tokens/token-image.js';
// Build with esbuild, bundling flow.svg using --loader:.svg=text.
import { Interface, ZeroAddress, formatEther, getAddress } from 'ethers';
import {call, readBatch, provider, deployments, deployment, factory, vault, token} from '../tokens/chain.js';
import {readSnapshot,saveSnapshot} from '../tokens/snapshot.js';
import {cycleProgress} from './cycle-progress.js';
import diagram from './flow.svg';
import {startTrade} from './trade.js';
import splitABI from '../../sdk/WellspringV2.json';
import {tokenTradeHistory} from './trade-history.js';
import {hypePrice,positionBalances,poolManager,priceSlot as poolPriceSlot} from '../tokens/pool.js';
import {launchPoint,allCycles,growthPoints} from './chart-data.js';
import {priceReady,marketSnapshot,resumePriceChart} from './price-chart.js';
import {startTradeFeed,tradeFeedUnavailable,setFeedWindow,retryFeedRates} from './recent-trades.js';
import {growthReady,growthSelection,chartError} from './charts.js';

import {clearDeposit, renderDeposit, requestedSequence, setDepositCycle, setDepositMarket} from './deposit-view.js';

import {mountGiftPanel} from './gift-panel.js';
import {walletContext} from '../app/wallet-context.js';
import {configureStaking,refreshStaking} from './staking-view.js';
import {configureHolderPayouts,refreshHolderPayouts} from '../app/holder-payouts.js';
import {budgetMarket,refreshBudget} from './budget-view.js';

const el = id => document.getElementById(id);
el('diagram').innerHTML = diagram;

const cycleMeter = cycleProgress(() => { if (!loading) load(); });
const viewTabs = [...document.querySelectorAll('.view-tabs [role="tab"]')];
let editionPanel,editionBinding,editionToken,editionLifetime,giftBinding,giftLifetime,giftPanel;
let requestedView=new URLSearchParams(location.search).get('view') || location.hash.slice(1);
if(requestedView==='tithe')requestedView='gift';
function selectView(tab) {
  for (const item of viewTabs) {
    const active = item === tab;
    item.tabIndex = active ? 0 : -1;
    item.setAttribute('aria-selected', String(active));
    el(item.getAttribute('aria-controls')).hidden = !active;
  }
  if(tab.id==='editions-tab' && editionBinding){
    if(editionPanel)editionPanel.refresh();
    else editionPanel=mountEdition(el('editions-view'),editionToken,editionBinding,'series-',editionLifetime.signal);
  }
  if (tab.id === 'payouts-tab') refreshHolderPayouts();
  if (tab.id === 'staking-tab') refreshStaking();
  if (tab.id === 'chart-tab') resumePriceChart();
  cycleMeter.viewChanged();
  if (tab.id === 'vault-tab') { renderDeposit();refreshBudget(); }
}
for (const tab of viewTabs) {
  tab.onclick = () => {requestedView=null;selectView(tab)};
  tab.onkeydown = event => {
    const tabs=viewTabs.filter(t=>!t.hidden);
    const index=tabs.indexOf(tab);
    let next;
    if (event.key === 'Home') next = tabs[0];
    else if (event.key === 'End') next = tabs.at(-1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
    else return;
    event.preventDefault();
    requestedView=null;selectView(next);
    next.focus();
  };
}

const explorer = deployment.explorer || 'https://elysium.kinetiq.xyz';
const format = (n, digits = 6) => {
  const num = Number(formatEther(n));
  if (num && Math.abs(num) < 10 ** -digits) return num.toExponential(2);
  return num.toLocaleString(undefined, { maximumFractionDigits: digits });
};
const hype = n => format(n,8) + ' HYPE';
let ticker;
let loading = false;
let refreshRequested = false;

async function recentCycles(address, total, block) {
  if (!total) return [];
  const limit = Number(total < 5n ? total : 5n);
  const ids = Array.from({length:limit}, (_,i) => total - 1n - BigInt(i));
  const topics = vault.encodeFilterTopics('Cycle',[ids]);
  const logs = [];
  let end = block;
  let span = block - deployment.block + 1;
  while (end >= deployment.block && logs.length < limit) {
    const start = Math.max(deployment.block, end - span + 1);
    try {
      logs.push(...await provider.getLogs({address, topics, fromBlock:start, toBlock:end}));
    } catch (err) {
      if (span <= 1000 || !/range|too many|response size|limit.*block/i.test(err.error?.message || err.message)) throw err;
      span = Math.max(1000, Math.floor(span / 2));
      continue;
    }
    end = start - 1;
  }
  if (logs.length !== limit) throw Error('Cycle history incomplete');
  return logs.map(log => ({...log, args:vault.parseLog(log).args}))
    .sort((a,b)=>Number(b.args.sequence-a.args.sequence));
}

function settled(delta, label) {
  return format(delta < 0n ? -delta : delta, label === 'HYPE' ? 8 : 4) + ' ' + label +
    (delta > 0n ? ' received' : delta < 0n ? ' deposited' : '');
}

let preferredSequence = requestedSequence;
function selectCycle(cycle, openVault = false) {
  preferredSequence = cycle.args.sequence;
  if (openVault) {
    selectView(el('vault-tab'));
    el('vault-tab').focus();
  }
  const a = cycle.args;
  growthSelection(a.sequence);
  setDepositCycle(cycle, ticker);
  el('cycle-label').textContent = 'Cycle ' + (a.sequence+1n) + ' · Block ' + cycle.blockNumber.toLocaleString();
  el('claim').textContent = hype(a.claimed);
  const share = cost => (a.claimed ? Number(10000n*cost/a.claimed)/100 : 0).toLocaleString() + '%';
  el('reserve-share').textContent = share(a.refillCost) + ' to refill';
  el('pool-share').textContent = share(a.claimed - a.refillCost) + ' remaining';
  el('flow-desc').textContent = 'Of '+hype(a.claimed)+' claimed, '+hype(a.refillCost)+' bought reserve tokens and '+hype(a.buyCost)+' bought tokens for the pool.';
  el('refill').textContent = hype(a.refillCost) + ' → ' + format(a.reserveTokens,4) + ' ' + ticker;
  el('buy').textContent = hype(a.buyCost) + ' → ' + format(a.bought,4) + ' ' + ticker;
  el('deposit').textContent = settled(a.lpHypeDelta,'HYPE') + ' · ' + settled(a.lpTokenDelta,ticker);
  el('claim-caption').hidden = el('allocation').hidden = false;
  el('diagram').classList.toggle('moving',a.claimed > 0n);
  document.querySelector('[data-branch=reserve]').style.display = a.refillCost ? '' : 'none';
  document.querySelector('[data-branch=pool]').style.display = a.liquidityAdded ? '' : 'none';
  for (const btn of el('receipts').querySelectorAll('button')) btn.setAttribute('aria-pressed',String(btn.value===String(a.sequence)));
}

function showCycles(cycles) {
  el('receipts').replaceChildren();
  el('history-status').textContent = cycles.length ? '' : 'No completed cycles yet.';
  if (!cycles.length) { clearFlow('The flow will appear after the first fee claim.'); return; }
  for (const cycle of cycles.slice(0,5)) {
    const a = cycle.args;
    const row = document.createElement('div'); row.className = 'cycle-row';
    const button = document.createElement('button'); button.type = 'button'; button.value = String(a.sequence);
    button.textContent = 'Cycle ' + (a.sequence+1n); button.onclick = () => selectCycle(cycle);
    const text = document.createElement('p'); text.textContent = hype(a.claimed) + ' claimed · Block ' + cycle.blockNumber.toLocaleString();
    const receipt = document.createElement('a'); receipt.href = explorer + '/tx/' + cycle.transactionHash; receipt.className = 'explorer-link'; receipt.textContent = 'Explorer';
    row.append(button, text, receipt); el('receipts').append(row);
  }
  selectCycle(cycles.find(c => c.args.sequence === preferredSequence) || cycles[0]);
}

function clearFlow(message) {
  clearDeposit();
  el('cycle-label').textContent = message;
  el('claim').textContent = el('pool-share').textContent = el('reserve-share').textContent = '';
  el('flow-desc').textContent = message;
  el('claim-caption').hidden = el('allocation').hidden = true;
  el('diagram').classList.remove('moving');
}

const short = address=>address.slice(0,6)+'…'+address.slice(-4);
function metaLink(id,href,text) {
  const link=el(id);link.textContent=text;link.href=href;link.target='_blank';
  link.rel='noopener noreferrer';link.hidden=false;
}
function webURL(value) {
  try {const url=new URL(value);return url.protocol==='https:' && !url.username && !url.password ? url.href : null;}
  catch {return null;}
}
async function profile(origin,deployment) {
  const {creator}=factory.parseLog(origin).args;
  metaLink('creator',explorer+'/address/'+creator,'Creator '+short(creator));
  metaLink('launched',explorer+'/tx/'+origin.transactionHash,'Launched '+new Date(origin.time*1000).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}));
  // Relayed launches still have an authenticated creator in the event. Only decode direct calls.
  const tx=await provider.send('eth_getTransactionByHash',[origin.transactionHash]);
  if (tx?.to?.toLowerCase()!==deployment.factory.toLowerCase()) return;
  const abi=deployment.feePolicyVersion===2 ? new Interface(splitABI) : factory;
  const info=abi.parseTransaction({data:tx.input})?.args[0]?.profile;
  if (!info) return;
  el('description').textContent=info.description;el('description').hidden=!info.description;
  loadTokenImage(el('logo'),info.logo);
  el('socials').replaceChildren();
  for (const [field,label] of [['website','Website'],['twitter','X'],['telegram','Telegram'],['discord','Discord']]) {
    const href=webURL(info.socials[field]);
    if (!href) continue;
    const link=document.createElement('a');link.href=href;link.textContent=label;
    link.rel='noopener noreferrer';link.target='_blank';el('socials').append(link);
  }
}
const historyKey = new URLSearchParams(location.search).get('address')?.toLowerCase();
let polling = false;
const cacheNotice = el('history-sync');
const tradeHistory = tokenTradeHistory(historyKey, {
  render:renderHistory, notice:text=>{cacheNotice.textContent=text;}, retryRates:retryFeedRates,
  identify:saved=>showIdentity(historyKey,saved.name,saved.symbol)
});
function renderHistory(state) {
  el('dashboard').hidden = false;
  marketSnapshot(state.price,state.supply);
  priceReady(state.points,state.time,state.symbol,state.cycles,state.vault,selectCycle,setFeedWindow);
  startTradeFeed(state.points,state.vault);
  // The chart already contains every swap. Derive these figures from the same
  // trades instead of requesting overlapping swap logs for a second time.
  const cutoff=state.time-86400;
  const opening=state.launchTime>cutoff;
  let volume=0n, openingPrice=null;
  for (let i=state.points.length-1;i>=0 && state.points[i].time>cutoff;i--) {
    volume+=state.points[i].volume;
    openingPrice=state.points[i].before;
  }
  const reference=openingPrice ?? state.price;
  const change=state.price && reference ? (state.price/reference-1)*100 : null;
  el('volume').textContent=hype(volume);
  el('change-label').textContent=opening?'Since launch':'24h change';
  el('change').textContent=change==null?'Unavailable':change.toLocaleString(undefined,{maximumFractionDigits:2,signDisplay:'exceptZero'})+'%';
  el('change').className=change>0?'up':change<0?'down':'';
  const caption=el('market-change');
  caption.hidden=change==null;
  caption.className=el('change').className;
  caption.textContent=el('change').textContent+(opening?' since launch':' over 24h');
  caption.title='Change in the HYPE pair';
}

async function pollTrades() {
  if (loading || polling || document.hidden || !tradeHistory.live) return;
  polling=true;
  try {
    const header=await provider.getBlock('latest');
    if (await tradeHistory.poll(header)) refreshRequested=true;
  } catch {tradeHistory.failed('Trade updates delayed. Retrying…');}
  finally {
    polling=false;
    if (refreshRequested) {refreshRequested=false;load();}
  }
}

function showIdentity(address,name,symbol,logo) {
    if (logo) loadTokenImage(el('logo'),logo);
    el('logo-initial').textContent=Array.from(symbol || name || '·')[0].toUpperCase();
    ticker = symbol || 'tokens';
    el('name').textContent = name || address;
    el('symbol').textContent = (symbol || 'Token')+' / HYPE · Elysium';
    el('pair').textContent=(symbol || 'Token')+' / HYPE';
    metaLink('address',explorer+'/address/'+address,'Contract '+short(address));
    document.title = (name || address) + ' · Wellspring';
}

function chamberTab(id, available) {
  const tab=el(id+'-tab');
  if(!available && tab.getAttribute('aria-selected')==='true'){
    requestedView=id;
    selectView(el('chart-tab'));
  }
  tab.hidden=!available;
  if(available && requestedView===id){requestedView=null;selectView(tab);}
}

// load() serializes page snapshots and awaits both lookups before admitting the
// next refresh. A lookup that fails clears that panel's actions until retry.
async function refreshChambers(address,vault,launch,block) {
  const snapshot=chamberSnapshot(provider,deployments,address,block);
  async function relics(){
    let binding;
    let failed=false;
    try { binding=await snapshot.newest(); } catch { failed=true; }
    if(binding?.kind!==1)binding=null;
    if(binding?.chamber!==editionBinding?.chamber || binding?.registry!==editionBinding?.registry){
      editionLifetime?.abort();editionPanel=null;
      el('editions-view').replaceChildren();
      editionBinding=binding;editionToken=address;
      editionLifetime=binding?new AbortController():null;
      if(binding && el('editions-tab').getAttribute('aria-selected')==='true')selectView(el('editions-tab'));
    }
    chamberTab('editions',Boolean(binding));
    if(failed && requestedView==='editions')el('status').textContent='Relics unavailable. Refresh to retry.';
  }
  async function tithe(){
    let binding, funding, origin;
    try {
      binding=await snapshot.tithe();
      if(binding)[funding,origin]=await Promise.all([resolveChamberFunding(provider,binding,address,block),launch]);
    } catch {
      binding=null;
      if(requestedView==='gift' || el('gift-tab').getAttribute('aria-selected')==='true')
        el('status').textContent='Tithe unavailable. Refresh to retry.';
    }
    if(binding?.chamber!==giftBinding?.chamber || binding?.registry!==giftBinding?.registry ||
        binding?.event.funder!==giftBinding?.event.funder || binding?.event.dedicationBps!==giftBinding?.event.dedicationBps ||
        binding?.event.voluntary!==giftBinding?.event.voluntary){
      giftLifetime?.abort();el('gift-view').replaceChildren();giftBinding=null;giftPanel=null;
      if(binding){
        giftLifetime=new AbortController();
        giftPanel=mountGiftPanel(el('gift-view'),{provider,chamber:binding.chamber,vault,launchBlock:origin.blockNumber,
          dedicationBps:funding.dedicationBps,voluntary:funding.voluntary,funder:funding.sourceAddress,
          walletContext,explorer,signal:giftLifetime.signal});
        await giftPanel.ready;
        giftBinding=binding;
      }
    }else if(binding)await giftPanel.refresh();
    chamberTab('gift',Boolean(giftBinding));
  }
  await Promise.all([relics(),tithe()]);
  el('editions-view').inert=el('gift-view').inert=false;
}

async function load() {
  if (loading || polling) {refreshRequested=true;return;}
  loading = true;
  el('editions-view').inert=el('gift-view').inert=true;
  el('refresh').disabled = true;
  try {
    const input = new URLSearchParams(location.search).get('address');
    let address;
    try { address = getAddress(input); } catch { el('status').textContent = 'Invalid token address. Choose a token from the listings.'; return; }
    el('refresh').hidden = false;
    el('status').textContent = 'Reading the Wellspring vault…';
    const header = await provider.getBlock('latest');
    const block = header.number;
    const matches=await readBatch(deployments.map(d=>call(d.factory,factory,'vaultOf',[address])),block);
    const index=matches.findIndex(v=>v && v!==ZeroAddress);
    if (index<0) {
      tradeHistory.clear();
      el('dashboard').hidden = el('trade').hidden = true;
      el('status').textContent = 'This token is not listed by the Wellspring factory.'; return;
    }
    const v=matches[index], originFactory=deployments[index];
    const [name,symbol,reserve,target,liq,total,manager,poolId,logo,hook] = await readBatch([
      call(address,token,'name',[],true),call(address,token,'symbol',[],true),
      ...['reserve','TARGET','lockedLiquidity','sequence','manager','poolId'].map(method=>call(v,vault,method)),
      call(address,logoReader,'logo',[],true),
      ...(originFactory.feePolicyVersion === 2 ? [] : [call(v,vault,'hook')])
    ],block);
    showIdentity(address,name,symbol,logo);
    saveSnapshot('token', {address,name,symbol,logo});
    const slot = poolPriceSlot(poolId);
    const [held,priceSlot,supply] = await readBatch([call(address,token,'balanceOf',[reserve]),call(manager,poolManager,'extsload',[slot],true),call(address,token,'totalSupply',[],true)],block);
    const sqrtPrice=priceSlot && (BigInt(priceSlot) & ((1n << 160n)-1n));
    marketSnapshot(sqrtPrice ? hypePrice(sqrtPrice) : null,supply==null ? null : Number(formatEther(supply)));
    el('supply').textContent=supply==null?'Unavailable':Number(formatEther(supply)).toLocaleString(undefined,{notation:'compact',maximumFractionDigits:2});
    el('trade').href = 'https://montramarkets.xyz/token/' + address.toLowerCase();
    el('trade').hidden = false;
    el('held').textContent = format(held,2) + ' ' + ticker;
    const percent = Number(held*10000n/target)/100;
    el('progress').value = Math.min(100,percent);
    el('target').textContent = percent.toLocaleString() + '% of ' + format(target,0) + ' target';
    el('count').textContent = total.toLocaleString();
    el('units').textContent = liq.toLocaleString() + ' liquidity units';
    el('position').textContent = 'Position balances unavailable';
    el('paired').textContent = '';
    if (!liq || (priceSlot && BigInt(priceSlot))) {
      const [native, tokens] = liq ? positionBalances(liq,priceSlot) : [0n,0n];
      el('position').textContent = '≈ ' + hype(native);
      el('paired').textContent = '+ ' + format(tokens,4) + ' ' + ticker + ' · estimated principal';
    }
    el('snapshot').textContent = 'Elysium block ' + block.toLocaleString();
    el('vault-link').href = explorer + '/address/' + v;
    el('dashboard').hidden = false;
    cycleMeter.setMarket({address:v, split:originFactory.feePolicyVersion === 2, hook, poolId, sequence:total});
    if(originFactory.stakingVersion===1) configureStaking(address,v,symbol || 'tokens',()=>selectView(el('staking-tab')));
    startTrade({address,vaultAddress:v,poolId,manager,symbol:symbol || 'tokens'},load);
    el('status').textContent = '';
    const launch = launchPoint(address,block,originFactory);
    const market={manager,poolId,vault:v};
    setDepositMarket(market);
    const trades=await tradeHistory.at(market,header);
    const cycles=trades.cycles?.length===Number(total) ? Promise.resolve(trades.cycles) :
      allCycles(v,total,originFactory.block,block);
    await Promise.all([
      refreshChambers(address,v,launch,block),
      launch.then(origin=>{
        configureHolderPayouts({factory:originFactory.factory,token:address,vault:v,
          creator:factory.parseLog(origin).args.creator,launchBlock:origin.blockNumber},selectView);
        budgetMarket(v,originFactory.budgetVersion===1);
        return profile(origin,originFactory);
      }).catch(()=>{}),
      cycles.then(all=>showCycles(all.slice().reverse())).catch(async ()=>{
        try { showCycles(await recentCycles(v,total,block)); }
        catch {
          el('receipts').replaceChildren(); clearFlow('Cycle data unavailable.');
          el('history-status').textContent = 'Couldn’t read recent receipts. Refresh to try again.';
        }
      }),
      Promise.all([launch,cycles]).then(async ([origin,all])=>{
        const points=await growthPoints({address,reserve,held,locked:liq,launch:origin,block,endTime:header.timestamp,cycles:all});
        growthReady(points,ticker,selectCycle);
      }).catch(()=>chartError('growth')),
      trades.refresh(launch,cycles,{symbol:symbol || 'tokens',price:sqrtPrice ? hypePrice(sqrtPrice) : null,
        supply:supply==null ? null : Number(formatEther(supply))}).catch(()=>{
        if (!tradeHistory.failed('Showing saved trades. Couldn’t update from Elysium.')) {tradeFeedUnavailable();chartError('price');}
      })
    ]);
  } catch {
    el('status').textContent = 'Couldn’t refresh the vault from Elysium. Try again.';
    tradeHistory.failed('Showing saved trades. Retrying automatically.');
  }
  finally {
    loading=false;el('refresh').disabled=false;
    if (refreshRequested) {refreshRequested=false;load();}
  }
}
if (requestedSequence !== null || new URLSearchParams(location.search).get('view')==='vault') selectView(el('vault-tab'));
const requested = new URLSearchParams(location.search).get('address');
if (/^0x[0-9a-f]{40}$/i.test(requested)) {
  const matches = item => String(item?.address).toLowerCase() === requested.toLowerCase();
  let cached = readSnapshot('token');
  if (!matches(cached)) {
    const directory = readSnapshot('directory');
    cached = Array.isArray(directory?.tokens) && directory.tokens.find(matches);
  }
  if (cached && [cached.name,cached.symbol,cached.logo].every(field => field == null || typeof field === 'string')) {
    showIdentity(cached.address,cached.name,cached.symbol,cached.logo);
  }
}
el('refresh').onclick = load;
if (/^0x[0-9a-f]{40}$/.test(historyKey)) tradeHistory.restore();
setInterval(()=>{if (tradeHistory.cached && !document.hidden && !loading) load(); else pollTrades();},20000);
document.addEventListener('visibilitychange',()=>{if (!document.hidden && tradeHistory.cached && !loading) load(); else pollTrades();});
load();
