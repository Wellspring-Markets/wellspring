import {formatEther} from 'ethers';
import {createChart,CandlestickSeries,HistogramSeries,createSeriesMarkers,CrosshairMode} from '../assets/vendor/lightweight-charts-5.0.9.mjs';
import {candleTime,makeCandles,marketTimeline,tagVaultBuys} from './candles.js';

import {preferredCurrency,rememberCurrency,marketCap,formatMoney} from '../tokens/market-display.js';
import {currentUsd,loadRates,rateAt} from './chart-usd.js';

const el=id=>document.getElementById(id);
const host=el('price-plot');
const rise='#48bd93',fall='#e07775',clay='#edaa76';
const decimal=(value,digits=6)=>value.toLocaleString('en-US',{maximumSignificantDigits:digits});
const utc=time=>new Date(time*1000).toISOString().slice(0,16).replace('T',' ')+' UTC';
let chart,priceSeries,markers;
// Legend and stack order, from the baseline upwards.
const volumeSegments=[
  {key:'regularBuy',label:'Regular buys',color:'#4cb599',visible:true},
  {key:'vaultBuy',label:'Vault buys',color:'#edaa76',visible:true},
  {key:'sell',label:'Sells',color:'#cc7383',visible:true}
];
let trades=[],bars=[],byTime=new Map(),interval=60,asOf=0,multiplier=1,unit='HYPE';
let cycleClick,hasCycleHistory,selected,pinned,focusedTrade,vaultAddress;
let vaultMarkers=[];
let feedTime=null, onFeedWindow;

let metric='cap', currency=preferredCurrency(), poolPrice=null, totalSupply=null, renderId=0, headlineId=0;
const metricName=()=>metric==='cap'?'Market cap':'Price';
const volumeOf=bar=>currency==='USD'?(bar.quoteVolume ?? 0):Number(formatEther(bar.volume));

function segmentVolume(bar,key) {
  const segment=bar.breakdown?.[key];
  return segment?volumeOf(segment):0;
}

function initVolume() {
  const options={priceScaleId:'right',priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false};
  // Native histograms share one axis and baseline. Draw the tallest cumulative
  // layer first so each shorter layer covers exactly the volume below it.
  for (const segment of [...volumeSegments].reverse()) {
    segment.series=chart.addSeries(HistogramSeries,{...options,color:segment.color},1);
  }
  volumeSegments[0].series.priceScale().applyOptions({scaleMargins:{top:.15,bottom:0}});
  for (const segment of volumeSegments) {
    const item=document.createElement('button');
    item.type='button';
    item.className='volume-key';
    item.setAttribute('aria-label',segment.label);
    item.setAttribute('aria-pressed','true');
    item.setAttribute('aria-controls','price-plot');
    item.style.setProperty('--swatch',segment.color);
    segment.readout=document.createElement('b');
    segment.readout.id='volume-'+segment.key;
    item.setAttribute('aria-describedby',segment.readout.id);
    item.append(segment.label+' ',segment.readout);
    item.onclick=()=>{
      segment.visible=!segment.visible;
      item.setAttribute('aria-pressed',String(segment.visible));
      segment.readout.hidden=!segment.visible;
      drawVolume();
      segment.series.priceScale().applyOptions({autoScale:true});
      updateVolumeReadout(selected ?? bars.at(-1));
    };
    el('volume-label').append(item);
  }
}

function drawVolume() {
  const layers=volumeSegments.map(()=>[]);
  for (const bar of bars) {
    let cumulative=0;
    volumeSegments.forEach(({key,visible},index)=>{
      if (!visible) return;
      const value=segmentVolume(bar,key);
      cumulative+=value;
      layers[index].push(value>0?{time:bar.time,value:cumulative}:{time:bar.time});
    });
  }
  volumeSegments.forEach(({series},index)=>series.setData(layers[index]));
}

function updateVolumeReadout(bar) {
  if (!bar) return;
  let shown=0, count=0;
  for (const segment of volumeSegments) {
    const value=segmentVolume(bar,segment.key);
    segment.readout.textContent=decimal(value,5)+' '+currency;
    if (segment.visible) {
      shown+=value;
      count++;
    }
  }
  const all=count===volumeSegments.length;
  el('volume-caption').textContent=all?'Total volume':count?'Visible volume':'Volume hidden';
  const readout=el('volume-readout');
  readout.hidden=count===0;
  readout.textContent=decimal(all?volumeOf(bar):shown,5)+' '+currency;
}

async function updateHeadline() {
  const id=++headlineId;
  const headline=el('market-price');
  const price=poolPrice ?? trades.at(-1)?.price;
  el('price-heading').textContent=metricName();
  const amount=metric==='cap' ? marketCap(price,totalSupply) : price;
  if (amount==null) {
    headline.textContent='Unavailable';
    return;
  }
  if (currency==='HYPE') {
    headline.textContent=(metric==='cap'?formatMoney(amount,'HYPE'):decimal(amount,7))+' HYPE';
    return;
  }
  headline.textContent='…';
  try {
    const rate=await currentUsd();
    if (id===headlineId) headline.textContent=metric==='cap'?formatMoney(amount*rate,'USD'):'$'+decimal(amount*rate,7);
  } catch {
    if (id===headlineId) headline.textContent='USD unavailable';
  }
}

export function marketSnapshot(price,supply) {
  poolPrice=price;totalSupply=supply;
  updateHeadline();
}

function hidePlot(message) {
  host.hidden=el('volume-label').hidden=el('price-readout').hidden=true;
  el('price-buys').replaceChildren();
  el('marker-key').hidden=true;
  el('price-status').textContent=message;
}

function inspect(bar) {
  if (!bar || selected===bar) return;
  selected=bar;
  const summary=el('price-readout');summary.replaceChildren();
  const fields=bar.idle?[['No swaps · Pool price','close']]:[['O','open'],['H','high'],['L','low'],['C','close']];
  for (const [label,field] of fields) {
    const item=document.createElement('span'),value=document.createElement('b');
    value.textContent=decimal(bar[field]*multiplier);
    value.title=decimal(bar[field],12)+' '+currency;
    item.append(label+' ',value);summary.append(item);
  }
  summary.append(unit);
  const stamp=document.createElement('time');stamp.textContent=utc(bar.time);summary.append(stamp);
  updateVolumeReadout(bar);
  const detail=el('price-buys');detail.replaceChildren();
  for (const cycle of bar.cycles?.values() ?? []) {
    const row=document.createElement('div'),button=document.createElement('button'),link=document.createElement('a');
    button.textContent='Cycle '+(cycle.args.sequence+1n);button.onclick=()=>cycleClick(cycle,true);
    link.href='https://elysium.kinetiq.xyz/tx/'+cycle.transactionHash;link.className='explorer-link';link.textContent='Explorer';
    row.append(button,'Reserve '+decimal(Number(formatEther(cycle.args.refillCost)))+' · LP '+decimal(Number(formatEther(cycle.args.buyCost)))+' HYPE',link);
    detail.append(row);
  }
}

function init() {
  if (chart) return;
  chart=createChart(host,{
    autoSize:true,
    layout:{background:{color:'#191511'},textColor:'#b9ab9f',fontFamily:'Helvetica Neue, Arial, sans-serif',fontSize:12,
      panes:{separatorColor:'#493b30',enableResize:false}},
    grid:{vertLines:{color:'#302820'},horzLines:{color:'#302820'}},
    crosshair:{mode:CrosshairMode.Normal,vertLine:{color:'#9b8573',labelBackgroundColor:'#514034'},horzLine:{color:'#9b8573',labelBackgroundColor:'#514034'}},
    rightPriceScale:{borderColor:'#46392f',minimumWidth:62},
    timeScale:{timeVisible:true,secondsVisible:false,borderColor:'#46392f',rightOffset:2,minBarSpacing:2,maxBarSpacing:80},
    handleScroll:{mouseWheel:false,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false}
  });
  priceSeries=chart.addSeries(CandlestickSeries,{upColor:rise,downColor:fall,borderVisible:false,wickUpColor:rise,wickDownColor:fall,
    priceLineWidth:1,lastValueVisible:true});
  priceSeries.priceScale().applyOptions({scaleMargins:{top:.14,bottom:.10}});
  initVolume();
  chart.panes()[0].setStretchFactor(4);
  chart.panes()[1].setStretchFactor(1);
  markers=createSeriesMarkers(priceSeries,[]);
  chart.subscribeCrosshairMove(event=>{
    if (!pinned) inspect(byTime.get(event.time) || bars.at(-1));
  });
  chart.subscribeClick(event=>{
    const bar=byTime.get(event.time);
    if (bar) selectBar(bar);
  });
}

let deferredReset = null;
export function resumePriceChart(){
  if(deferredReset===null) return;
  const reset=deferredReset;
  deferredReset=null;
  draw(reset);
}
async function draw(resetView=true) {
  if (el('chart-view').hidden) {
    deferredReset=Boolean(deferredReset || resetView);
    return;
  }
  const id=++renderId;
  const hours=Number(el('price-range').value);
  const filtered=hours?trades.filter(t=>t.time>asOf-hours*3600):trades;
  const previousRange=chart?.timeScale().getVisibleLogicalRange();
  const previousCount=bars.length;
  const caption=el('price-scale-unit');
  caption.textContent=metricName()+' in '+currency;
  const basis=[];
  if (metric==='cap') basis.push('Price × current on-chain total supply.');
  if (currency==='USD') basis.push('Candles and volume use the last completed hourly HYPE/USD close on Coinbase. The headline uses spot.');
  caption.title=basis.join(' ');
  el('trade-count').textContent=filtered.length.toLocaleString()+' '+(filtered.length===1?'swap':'swaps');
  host.setAttribute('aria-label',metricName()+' candles and '+currency+' volume. Use the left and right arrow keys to inspect candles, and Enter to show its trades.');
  if (!filtered.length || (metric==='cap' && !totalSupply)) {
    clearCandleTrades();
    bars=[];byTime.clear();pinned=selected=null;
    hidePlot(!filtered.length ? (trades.length?'No swaps in this time range.':'This pool has no recorded swaps yet.') : 'Token supply unavailable. Switch to Price or refresh.');
    return;
  }
  let points=filtered;
  if (currency==='USD' && filtered.some(swap=>rateAt(swap.time)==null)) {
    hidePlot('Loading historical HYPE/USD rates…');
    try { await loadRates(filtered); }
    catch {
      if (id===renderId) hidePlot('Historical USD rates unavailable. Switch to HYPE or refresh to retry.');
      return;
    }
    if (id!==renderId) return;
  }
  if (metric==='cap' || currency==='USD') {
    points=filtered.map(swap=>{
      const rate=currency==='USD'?rateAt(swap.time):1;
      const factor=rate*(metric==='cap'?totalSupply:1);
      return {...swap,price:swap.price*factor,before:swap.before==null?null:swap.before*factor,
        quoteVolume:Number(formatEther(swap.volume))*rate};
    });
  }
  bars=marketTimeline(makeCandles(points,interval,vaultAddress),interval);
  selected=pinned=null;byTime=new Map(bars.map(b=>[b.time,b]));
  const last=bars.at(-1);
  el('price-status').textContent=hasCycleHistory?'':'Vault buy history unavailable.';
  host.hidden=el('price-readout').hidden=el('volume-label').hidden=false;
  el('price-buys').replaceChildren();
  el('marker-key').hidden=!bars.some(bar=>bar.vaultBuy);
  init();
  multiplier=currency==='HYPE' && metric==='price' && last.close<0.00001?1e9:1;
  unit=multiplier===1?currency:'nHYPE';
  caption.textContent=metricName()+' in '+unit;
  if (multiplier!==1) caption.title='1 nHYPE = 0.000000001 HYPE';
  const latest=last.close*multiplier;
  const precision=Math.min(12,Math.max(0,4-Math.floor(Math.log10(latest))));
  priceSeries.applyOptions({priceFormat:{type:'price',precision,minMove:10**-precision}});
  priceSeries.setData(bars.map(({time,open,high,low,close,idle})=>({
    time,open:open*multiplier,high:high*multiplier,low:low*multiplier,close:close*multiplier,
    ...(idle?{color:'#9f9283',wickColor:'#9f9283'}:{})
  })));
  drawVolume();
  vaultMarkers=bars.filter(b=>b.vaultBuy).map(b=>({time:b.time,position:'belowBar',shape:'arrowUp',color:clay,size:.8}));
  markers.setMarkers(vaultMarkers);
  if (!resetView && previousRange && previousCount===bars.length) chart.timeScale().setVisibleLogicalRange(previousRange);
  else {
    // Keep sparse launches readable while leaving room after the latest candle.
    const width=host.clientWidth-64;
    const count=Math.min(bars.length,Math.max(12,Math.floor(width/10)));
    const spare=Math.max(2,Math.ceil(width/56)-count);
    chart.timeScale().setVisibleLogicalRange({from:bars.length-count-spare/2-.5,to:bars.length+spare/2});
  }
  if (feedTime!==null) {
    if (byTime.has(feedTime)) publishFeedWindow();
    else clearCandleTrades();
  }
  if (!focusCandle()) inspect(last);
}

function publishFeedWindow() {
  const hours=Number(el('price-range').value);
  // History can clip the first candle partway through its interval.
  const first=hours?Math.max(feedTime,asOf-hours*3600+1):feedTime;
  onFeedWindow?.({start:feedTime,end:feedTime+interval,first});
}

function selectBar(bar) {
  clearTradeFocus();
  feedTime=bar.time;
  focusCandle();
  publishFeedWindow();
  if (bar.cycles?.size) cycleClick(bar.cycles.values().next().value);
}

export function clearCandleTrades() {
  if (feedTime===null) return;
  feedTime=null;
  focusedTrade=pinned=null;
  markers?.setMarkers(vaultMarkers);
  chart?.clearCrosshairPosition();
  inspect(bars.at(-1));
  onFeedWindow?.(null);
}

function clearTradeFocus() {
  if (!focusedTrade) return;
  focusedTrade=null;
  markers?.setMarkers(vaultMarkers);
}

function focusCandle() {
  if ((!focusedTrade && feedTime===null) || !chart || host.hidden) return false;
  const time=focusedTrade?candleTime(focusedTrade.time,interval):feedTime;
  const bar=byTime.get(time);
  if (!bar || (focusedTrade && bar.idle)) return false;
  pinned=bar;
  const range=chart.timeScale().getVisibleLogicalRange();
  const index=bars.indexOf(bar);
  if (range && (index<range.from+1 || index>range.to-1)) {
    const half=(range.to-range.from)/2;
    chart.timeScale().setVisibleLogicalRange({from:index-half,to:index+half});
  }
  const marker={time,position:'aboveBar',shape:'arrowDown',color:'#ffe0ae',
    text:focusedTrade?(focusedTrade.isBuy?'Selected buy':'Selected sell'):'Selected candle',size:1};
  markers.setMarkers([...vaultMarkers,marker].sort((a,b)=>a.time-b.time));
  chart.setCrosshairPosition(bar.close*multiplier,time,priceSeries);
  inspect(bar);
  return true;
}

export function showTradeCandle(swap) {
  focusedTrade=swap;
  const range=el('price-range');
  const outside=Number(range.value)>0 && swap.time<=asOf-Number(range.value)*3600;
  if (outside) {
    range.value='0';
    range.dispatchEvent(new Event('selectsync'));
  }
  if (vaultAddress && (outside || !focusCandle())) draw(false);
  const panel=host.closest('.market-chart');
  (host.hidden?panel:host).focus({preventScroll:true});
  panel.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
}

export function updateChartTrades(points) {
  if (!vaultAddress || !points.length) return;
  const latest=points.at(-1);
  trades=points;
  asOf=Math.max(asOf,latest.time);
  poolPrice=latest.price;
  el('price-controls').hidden=el('price-foot').hidden=false;
  updateHeadline();
  draw(false);
}

export function priceReady(points,end,ticker,cycles,vault,callback,feedWindowChanged) {
  onFeedWindow=feedWindowChanged;
  const firstLoad=!trades.length;
  vaultAddress=vault;
  trades=points;asOf=end;cycleClick=callback;hasCycleHistory=cycles!==null;
  tagVaultBuys(trades,cycles??[],vault);
  el('price-controls').hidden=el('price-foot').hidden=!trades.length;
  el('chart-switches').hidden=false;
  updateHeadline();
  draw(firstLoad);
}

export function clearPrice() {
  renderId++;
  clearCandleTrades();clearTradeFocus();vaultAddress=null;
  el('chart-switches').hidden=true;
  trades=[];bars=[];byTime.clear();selected=pinned=null;
  for (const id of ['price-controls','price-foot','price-readout','volume-label','price-plot']) el(id).hidden=true;
  el('price-buys').replaceChildren();
}

function syncSwitches() {
  for (const button of el('chart-switches').querySelectorAll('button')) {
    const active=button.dataset.metric ? button.dataset.metric===metric : button.dataset.currency===currency;
    button.setAttribute('aria-pressed',String(active));
  }
}
syncSwitches();
for (const button of el('chart-switches').querySelectorAll('button')) button.onclick=()=>{
  if (button.getAttribute('aria-pressed')==='true') return;
  if (button.dataset.metric) metric=button.dataset.metric;
  if (button.dataset.currency) {currency=button.dataset.currency;rememberCurrency(currency);}
  syncSwitches();
  updateHeadline();
  draw(false);
};

for (const button of el('price-controls').querySelectorAll('button')) button.onclick=()=>{
  if (interval!==Number(button.dataset.interval)) clearCandleTrades();
  interval=Number(button.dataset.interval);
  for (const option of el('price-controls').children) option.setAttribute('aria-pressed',String(option===button));
  draw();
};
el('price-range').onchange=()=>{clearCandleTrades();clearTradeFocus();draw();};
host.addEventListener('keydown',event=>{
  if (!bars.length) return;
  if (event.key==='Enter' && selected) {event.preventDefault();selectBar(selected);return;}
  if (event.key==='Escape') {clearCandleTrades();clearTradeFocus();pinned=null;chart.clearCrosshairPosition();inspect(bars.at(-1));return;}
  if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const index=Math.max(0,Math.min(bars.length-1,bars.indexOf(selected)+(event.key==='ArrowLeft'?-1:1)));
  clearTradeFocus();
  if (feedTime!==null) {selectBar(bars[index]);return;}
  pinned=bars[index];
  const range=chart.timeScale().getVisibleLogicalRange();
  if (range && (index<range.from || index>range.to)) {
    const shift=index<range.from?index-range.from:index-range.to;
    chart.timeScale().setVisibleLogicalRange({from:range.from+shift,to:range.to+shift});
  }
  chart.setCrosshairPosition(pinned.close*multiplier,pinned.time,priceSeries);inspect(pinned);
});
