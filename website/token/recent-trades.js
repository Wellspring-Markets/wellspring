import {formatEther} from 'ethers';
import {showTradeCandle,clearCandleTrades} from './price-chart.js';
import {isVaultBuy} from './candles.js';
import {loadRates,rateAt} from './chart-usd.js';

const rows=document.getElementById('feed-rows');
const region=document.getElementById('feed-scroll');
const status=document.getElementById('feed-status');
const limit=20;
const amount=new Intl.NumberFormat('en-US',{maximumSignificantDigits:6});
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const day=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
let feed, activeFilter='all', candleWindow=null, visibleLimit=limit;
const back=document.getElementById('feed-back');
const more=document.getElementById('feed-more');
const windowLabel=document.getElementById('feed-window');
const summary=document.getElementById('candle-summary');
const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2});
const formatUsd=value=>value>0 && value<0.01?'<$0.01':dollars.format(value);
let missingRates=[];
const filters=document.getElementById('feed-filters');
const matches={
  all:()=>true,
  buy:swap=>swap.isBuy,
  sell:swap=>!swap.isBuy,
  vault:isVaultBuy
};
const emptyText={all:'No trades yet.',buy:'No buys yet.',sell:'No sells yet.',vault:'No vault buys yet.'};

function firstAtOrAfter(swaps,time) {
  let low=0, high=swaps.length;
  while (low<high) {
    const mid=Math.floor((low+high)/2);
    if (swaps[mid].time<time) low=mid+1;
    else high=mid;
  }
  return low;
}

function recentMatches(swaps,vault) {
  const latest=[];
  const count=candleWindow?visibleLimit+1:limit;
  for (let i=swaps.length-1;i>=0 && latest.length<count;i--) {
    if (matches[activeFilter](swaps[i],vault)) latest.push(swaps[i]);
  }
  return latest;
}

// Each total retains exact on-chain HYPE. USD uses the rate at each swap,
// including candles that span more than one historical exchange rate.
function renderSummary(swaps,vault) {
  const groups=['Buy volume','Sell volume','Vault buying'].map(label=>({label,wei:0n,byTime:new Map()}));
  function add(group,swap) {
    group.wei+=swap.volume;
    group.byTime.set(swap.time,(group.byTime.get(swap.time)??0n)+swap.volume);
  }
  for (const swap of swaps) {
    add(groups[swap.isBuy?0:1],swap);
    if (isVaultBuy(swap,vault)) add(groups[2],swap);
  }
  const fragment=document.createDocumentFragment();
  for (const group of groups) {
    const metric=document.createElement('div'),label=document.createElement('dt'),value=document.createElement('dd');
    label.textContent=group.label;
    const exact=formatEther(group.wei);
    value.textContent=amount.format(Number(exact))+' HYPE';
    value.title=exact+' HYPE';
    group.estimate=document.createElement('small');
    value.append(group.estimate);
    if (group===groups[2]) {
      const share=document.createElement('small');
      share.textContent=groups[0].wei===0n?'No buy volume':
        percent.format(Number(group.wei)/Number(groups[0].wei))+' of buy volume';
      share.title='Vault buying as a share of total buy volume in HYPE';
      value.append(share);
    }
    metric.append(label,value);
    fragment.append(metric);
  }
  summary.replaceChildren(fragment);
  return loading=>{
    for (const group of groups) {
      let total=0;
      for (const [time,wei] of group.byTime) {
        if (!wei) continue;
        const rate=rateAt(time);
        if (rate==null) {total=null;break;}
        total+=Number(formatEther(wei))*rate;
      }
      group.estimate.textContent=total!==null?formatUsd(total):loading?'Loading USD…':'USD unavailable';
    }
  };
}

function setSide(filter) {
  activeFilter=filter;
  visibleLimit=limit;
  for (const option of filters.children) option.setAttribute('aria-pressed',String(option.dataset.filter===filter));
  region.scrollTop=0;
}

export function setFeedWindow(next) {
  if (next?.start===candleWindow?.start && next?.end===candleWindow?.end && next?.first===candleWindow?.first) return;
  if (!next || next.start!==candleWindow?.start || next.end!==candleWindow?.end) setSide('all');
  candleWindow=next;
  back.hidden=windowLabel.hidden=summary.hidden=!next;
  const heading=next?'Trades in candle':'Recent trades';
  document.getElementById('feed-heading').textContent=heading;
  region.setAttribute('aria-label',heading+', newest first');
  if (next) {
    const stamp=time=>new Date(time*1000).toISOString().slice(0,16).replace('T',' ');
    const start=stamp(next.start),end=stamp(next.end);
    windowLabel.textContent=start+' – '+(start.slice(0,10)===end.slice(0,10)?end.slice(11):end)+' UTC';
  }
  if (feed) paint(feed.swaps,feed.vault);
}

back.onclick=()=>{
  clearCandleTrades();
  filters.querySelector('[aria-pressed=true]').focus({preventScroll:true});
};
more.onclick=()=>{
  visibleLimit+=limit;
  const previousCount=rows.children.length;
  paint(feed.swaps,feed.vault);
  rows.children[previousCount]?.querySelector('.feed-candle').focus();
};
filters.addEventListener('click',event=>{
  const button=event.target.closest('button[data-filter]');
  if (!button || activeFilter===button.dataset.filter) return;
  setSide(button.dataset.filter);
  if (feed) paint(feed.swaps,feed.vault);
});

function paint(swaps,vault) {
  const body=document.createDocumentFragment();
  const usdCells=[];
  const focused=rows.contains(document.activeElement)?document.activeElement.dataset.focusKey:null;
  const scoped=candleWindow?swaps.slice(firstAtOrAfter(swaps,candleWindow.first),firstAtOrAfter(swaps,candleWindow.end)):null;
  const updateSummary=scoped?renderSummary(scoped,vault):null;
  const matching=recentMatches(scoped??swaps,vault);
  more.hidden=!candleWindow || matching.length<=visibleLimit;
  for (const swap of matching.slice(0,visibleLimit)) {
    const row=document.createElement('tr');
    const link=document.createElement('a');
    const date=new Date(swap.time*1000);
    const time=document.createElement('time');
    time.dateTime=date.toISOString();
    const clock=document.createElement('span');
    clock.textContent=time.dateTime.slice(11,19);
    time.append(day.format(date)+' ',clock);
    link.href='https://elysium.kinetiq.xyz/tx/'+swap.transactionHash;
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.title='View trade receipt · '+time.dateTime;
    const key=swap.transactionHash+'-'+swap.index;
    link.dataset.focusKey='tx-'+key;
    link.append(time);
    row.insertCell().append(link);
    const side=row.insertCell();
    side.className=swap.isBuy?'feed-buy':'feed-sell';
    const select=document.createElement('button');
    select.type='button';
    select.className='feed-candle';
    select.dataset.focusKey=key;
    const label=swap.isBuy?'Buy':'Sell';
    select.textContent=label;
    select.setAttribute('aria-label','Show '+label.toLowerCase()+' candle at '+time.dateTime);
    select.setAttribute('aria-controls','price-plot');
    select.title='Show candle on chart';
    side.append(select);
    row.onclick=event=>{
      if (!event.target.closest('a')) showTradeCandle(swap);
    };
    if (isVaultBuy(swap,vault)) {
      const marker=document.createElement('span');
      marker.className='feed-vault';
      marker.textContent='▲ Vault';
      marker.title='Bought by this token’s Wellspring vault';
      select.append(marker);
    }
    const exact=formatEther(swap.volume);
    const native=Number(exact);
    const hype=row.insertCell();
    hype.textContent=amount.format(native);
    hype.title=exact+' HYPE';
    usdCells.push({cell:row.insertCell(),swap,native});
    body.append(row);
  }
  rows.replaceChildren(body);
  if (focused) rows.querySelector('[data-focus-key="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
  region.hidden=!usdCells.length;
  status.textContent=usdCells.length?'':candleWindow?emptyText[activeFilter].replace(' yet.',' in this candle.'):emptyText[activeFilter];
  function updateUsd(loading) {
    updateSummary?.(loading);
    for (const {cell,swap,native} of usdCells) {
      const rate=rateAt(swap.time);
      if (rate==null) {
        cell.textContent=loading?'…':'—';
        cell.title=loading?'Loading historical rate':'Historical HYPE/USD rate unavailable';
      } else {
        const usd=native*rate;
        cell.textContent=formatUsd(usd);
        cell.title=amount.format(rate)+' USD per HYPE';
      }
    }
  }
  updateUsd(true);
  const rateSwaps=scoped??usdCells.map(({swap})=>swap);
  missingRates=rateSwaps.filter(swap=>rateAt(swap.time)==null);
  if (missingRates.length) {
    // Both rows and summary update only the nodes created for this render.
    loadRates(missingRates).catch(()=>{}).finally(()=>updateUsd(false));
  }
}

export function startTradeFeed(points,vault) {
  feed={swaps:points,vault};
  paint(feed.swaps,vault);
}

export function tradeFeedUnavailable() {
  feed=null;
  setFeedWindow(null);more.hidden=true;
  rows.replaceChildren();
  region.hidden=true;
  status.textContent='Trade history unavailable. Refresh data to retry.';
}

export function retryFeedRates() {
  if (feed && missingRates.some(swap=>rateAt(swap.time)==null)) paint(feed.swaps,feed.vault);
}
