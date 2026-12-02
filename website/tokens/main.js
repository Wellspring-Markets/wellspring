// Bundle from the repository root with:
// npx esbuild@0.25.12 website/tokens/main.js --bundle --format=esm --minify --outfile=website/tokens/app.js
import {readSnapshot,saveSnapshot,snapshotFresh} from './snapshot.js';
import {tokenAvatar} from './token-image.js';
import {preferredCurrency,rememberCurrency,marketCap,formatAmount as format,formatMoney} from './market-display.js';
import {currentUsd} from '../token/chart-usd.js';
import { formatUnits } from 'ethers';
import { baselineBlock, loadMarkets } from './market.js';
import {provider} from './chain.js';
import {readPage,directoryLaunchOrders,completeDirectory,newestMarketFirst} from './directory-data.js';
import {featuredAddress,marketURL} from './featured.js';
import {factoryCounts} from './factory-page.js';
const refresh = document.querySelector('#refresh');
const older = document.querySelector('#older');
const status = document.querySelector('#status');
const rows = document.querySelector('#tokens');
const pageSize = 12;
const sort = document.querySelector('#sort');
let markets = [], visible = pageSize, unit = 'HYPE', usd;
let busy = false;

function make(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

const number = new Intl.NumberFormat('en-US',{maximumSignificantDigits:4});
const percent = new Intl.NumberFormat('en-US',{maximumFractionDigits:2,signDisplay:'exceptZero'});
const native = wei => wei == null ? null : Number(formatUnits(wei,18));
const cap = item => marketCap(item.price,item.supply);
const scores = {cap,volume:item=>native(item.volume),change:item=>item.change};
function money(value) {
  return formatMoney(value == null ? null : unit==='USD' ? value*usd : value,unit);
}

function trend(item) {
  const cell=make('td',null,'trend');
  const samples=item.samples;
  if (!Array.isArray(samples) || !samples.some(Number.isFinite)) {
    cell.textContent='—';cell.title='Price history unavailable';return cell;
  }
  const points=samples.filter(Number.isFinite);
  const min=Math.min(...points), max=Math.max(...points);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 104 30');
  svg.setAttribute('role','img');
  const period=item.opening?'since launch':'in the last 24 hours';
  const label=item.volume!=null && BigInt(item.volume)===0n ? 'No trades '+period :
    'Price '+period+(item.change!=null?', '+percent.format(item.change)+'%':'');
  svg.setAttribute('aria-label',label);
  const path=document.createElementNS(svg.namespaceURI,'polyline');
  path.setAttribute('points',samples.flatMap((value,i)=>Number.isFinite(value)?
    [(2+i*100/Math.max(1,samples.length-1)).toFixed(2)+','+(max>min?27-24*(value-min)/(max-min):15).toFixed(2)]:[]).join(' '));
  svg.append(path);cell.append(svg);cell.title=label;
  return cell;
}
function cell(label,value,style) {
  const td=make('td',value,style);
  td.dataset.label=label;
  return td;
}
function tokenRow(item,index) {
  const {address,name,symbol,logo,cycles,held}=item;
  const row=make('tr');
  row.className=item.change>0?'up':item.change<0?'down':'flat';
  const identity=make('td',null,'identity');
  const link=make('a',null,'token');
  link.href=marketURL(address);
  const copy=make('div',null,'token-copy');
  copy.style.viewTransitionName='token-'+address.toLowerCase();
  copy.append(make('strong',name || address.slice(0,8)+'…'),make('small',address.toLowerCase()===featuredAddress ? symbol+' · Montra ↗' : symbol || 'Token'));
  link.append(tokenAvatar({name,symbol,logo}),copy);identity.append(link);
  const pair=make('td',null,'pair');pair.append(make('i'),document.createTextNode('HYPE'));
  const valuation=cell('Market cap',null,'cap');
  const value=cap(item);
  valuation.append(make('strong',money(value),'market-cap'));
  const change=make('small',item.change!=null?percent.format(item.change)+'%':'—','change');
  if(item.opening) change.append(make('span',' since launch'));
  change.title = item.opening ? 'HYPE price change since launch' : 'HYPE price change over 24 hours';
  valuation.append(change);
  if(value!=null) valuation.title=number.format(value)+' HYPE market cap';
  const volume=native(item.volume),reserve=native(held);
  const vol=cell('24h volume',money(volume),'volume');
  if (volume != null) {
    vol.title = number.format(volume) + ' HYPE traded in 24 hours';
    if (unit === 'USD') vol.title += ', valued at the current HYPE/USD rate';
  }
  const stock=cell('Reserve held',reserve!=null?format(reserve):'—','reserve');
  if(reserve!=null) stock.title=number.format(reserve)+' '+(symbol || 'tokens');
  row.append(make('td',String(index+1),'rank'),identity,pair,trend(item),valuation,vol,stock,cell('Vault cycles',cycles==null?'—':String(cycles),'cycles'));
  row.addEventListener('click',e=>{if(!e.target.closest('a') && !window.getSelection()?.toString()) link.click();});
  return row;
}
function render() {
  const score=scores[sort.value];
  const compare=score ? (a,b)=>(score(b)??-Infinity)-(score(a)??-Infinity) || newestMarketFirst(a,b) : newestMarketFirst;
  const sorted=[...markets].sort(compare);
  rows.replaceChildren(...sorted.slice(0,visible).map(tokenRow));
  document.querySelector('#results').hidden=!markets.length;
  older.hidden=visible>=markets.length;
  for(const button of document.querySelectorAll('[data-unit]')) {
    button.setAttribute('aria-pressed',String(button.dataset.unit===unit));
    button.disabled=button.dataset.unit==='USD' && !usd;
  }
}
function snapshotItems(items) {
  return items.map(({address,name,symbol,logo,cycles,held,supply,price,change,volume,opening,samples,order,quoteAsOf})=>({
    address,name,symbol,logo,cycles:cycles?.toString(),held:held?.toString()??null,supply,price,change,
    volume:volume?.toString()??null,opening:Boolean(opening),samples,order,quoteAsOf
  }));
}
function keepFeaturedQuote(items,asOf) {
  const external=items.find(item=>item.address.toLowerCase()===featuredAddress && item.cycles==null);
  if (!external) return;
  const previous=markets.find(item=>item.address.toLowerCase()===featuredAddress && item.cycles==null);
  const fields=['price','supply','volume','change','opening','samples'];
  // A quote carried through an outage keeps its original age across refreshes and reloads.
  if (external.quoteAsOf!=null && !snapshotFresh(external.quoteAsOf)) {
    for (const field of fields) delete external[field];
    delete external.quoteAsOf;
  }
  if (external.price!=null || external.supply!=null || external.volume!=null || external.change!=null) {
    external.quoteAsOf ??= asOf;
  } else if (previous && snapshotFresh(previous.quoteAsOf)) {
    for (const field of fields) external[field]=previous[field];
    external.quoteAsOf=previous.quoteAsOf;
  }
}
let displayedBlock = 0;
function restore(cached) {
  if (!cached || !Array.isArray(cached.tokens) || cached.block < displayedBlock) return;
  try {
    const next=cached.tokens.map((item,i)=>{
      if(!/^0x[0-9a-f]{40}$/i.test(item.address)) throw Error();
      return {...item,order:item.order??cached.count-i};
    });
    keepFeaturedQuote(next,cached.asOf);
    markets=next; displayedBlock=cached.block;
    document.querySelector('#count').textContent=cached.count.toLocaleString()+' markets';
    render();
    const when=cached.asOf ? ' · '+new Date(cached.asOf).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
    document.querySelector('#snapshot').textContent='Elysium block '+cached.block.toLocaleString()+when;
    return true;
  } catch {}
}
async function load() {
  if(busy) return;
  busy=refresh.disabled=true;
  status.textContent=markets.length?'Updating markets…':'Loading markets…';
  currentUsd().then(rate=>{
    usd=rate;unit=preferredCurrency();render();
  }).catch(()=>{document.querySelector('[data-unit="USD"]').title='USD exchange rate unavailable';});
  try {
    try {
      const response=await fetch('/api/markets',{signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw Error();
      const data=await response.json();
      if (!Array.isArray(data.tokens) || !Number.isSafeInteger(data.block)) throw Error();
      if (restore(data)) saveSnapshot('directory',{...data,tokens:snapshotItems(markets)});
      status.textContent='';
      return;
    } catch { /* Direct chain reads also work during a service interruption. */ }
    const block=await provider.getBlockNumber();
    const counts=await factoryCounts(block);
    const count=counts.reduce((n,x)=>n+x,0);
    if (!markets.length) document.querySelector('#count').textContent=count.toLocaleString()+' markets';
    const baseline=baselineBlock(block).catch(()=>null);
    const rankPage=directoryLaunchOrders(counts,block);
    const fresh=[];
    for(let end=count;end>0;end-=pageSize) {
      const batch=await readPage(end,Math.max(0,end-pageSize),block,counts);
      fresh.push(...batch);
      if(!markets.length || markets===fresh) {markets=fresh;render();}
      await Promise.all([loadMarkets(batch,block,baseline),rankPage(batch)]);
    }
    await completeDirectory(fresh);
    keepFeaturedQuote(fresh,Date.now());
    markets=fresh;
    displayedBlock=block;
    document.querySelector('#count').textContent=markets.length.toLocaleString()+' markets';
    render();
    document.querySelector('#snapshot').textContent='Elysium block '+block.toLocaleString();
    status.textContent='';
    saveSnapshot('directory',{block,count:markets.length,tokens:snapshotItems(markets.slice().sort((a,b)=>(cap(b)??0)-(cap(a)??0)).slice(0,Math.max(pageSize,Math.min(visible,48))))});
  } catch {
    status.textContent='Couldn’t update markets from Elysium. Use Refresh to retry.';
  } finally {busy=refresh.disabled=false;}
}
sort.addEventListener('change',render);
older.onclick=()=>{visible+=pageSize;render();};
refresh.onclick=load;
for(const button of document.querySelectorAll('[data-unit]')) button.onclick=()=>{
  unit=button.dataset.unit;rememberCurrency(unit);render();
};
restore(readSnapshot('directory'));
if (!markets.length) {
  fetch('/market-snapshots/directory.json').then(r=>r.ok?r.json():null).then(seed=>{if(!markets.length) restore(seed);}).catch(()=>{});
}
load();
