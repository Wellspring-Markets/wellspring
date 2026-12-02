import {formatEther} from 'ethers';
import {clearPrice} from './price-chart.js';

const el=id=>document.getElementById(id);
const ink='#e9a06d', sage='#bcc5a1', muted='#bbab9c';
const short=new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:2});
const axisNumber=n=>Math.abs(n)>=1e15?n.toExponential(2):short.format(n);
const date=t=>new Date(t*1000).toISOString().slice(0,19).replace('T',' ')+' UTC';
function svgNode(parent,tag,attrs={},content=''){
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
  node.textContent=content;parent.append(node);return node;
}
function canvas(id,height,label){
  const host=el(id); host.hidden=false; host.replaceChildren();
  const w=Math.max(220,host.clientWidth);
  const svg=svgNode(host,'svg',{viewBox:'0 0 '+w+' '+height,role:'img','aria-label':label});
  return {svg,w,left:53,right:w-12};
}
function line(svg,x1,y1,x2,y2,attrs={}){
  return svgNode(svg,'line',{x1,y1,x2,y2,stroke:'#534339',...attrs});
}
function text(svg,x,y,value,attrs={}){
  return svgNode(svg,'text',{x,y,fill:muted,'font-size':11,...attrs},value);
}
function timeScale(start,end,left,right){
  return t=>end===start?(left+right)/2:left+(right-left)*(t-start)/(end-start);
}
function axisDates(svg,start,end,left,right,y){
  const sameDay=date(start).slice(0,10)===date(end).slice(0,10);
  const label=t=>new Date(t*1000).toISOString().slice(sameDay?11:5,sameDay?19:16).replace('T',' ');
  text(svg,left,y,label(start)+' UTC');
  if(end>start)text(svg,right,y,label(end),{'text-anchor':'end'});
}
function stepPath(points,x,y,value){
  return points.map((p,i)=>(i?'H':'M')+x(p.time).toFixed(2)+(i?'V':' ')+y(value(p)).toFixed(2)).join('');
}
let history=[], marks=[], selected, ticker='', onSelect;
function paintGrowth(){
  if(!history.length)return;
  const {svg,left,right}=canvas('growth-plot',230,'Step charts for reserve holdings and locked liquidity with vault cycle markers');
  const start=history[0].time,end=history.at(-1).time, x=timeScale(start,end,left,right);
  const active=selected==null?history.at(-1):marks.find(p=>p.cycle.args.sequence===selected)||history.at(-1);
  const lanes=[
    {name:'Reserve · '+ticker,top:30,color:ink,value:p=>Number(formatEther(p.balance))},
    {name:'Locked liquidity · position units',top:135,color:sage,value:p=>Number(p.liquidity)}
  ];
  for(const {name,top,color,value} of lanes){
    const peak=history.reduce((n,p)=>Math.max(n,value(p)),0), bottom=top+60;
    const y=n=>bottom-60*n/(peak||1);
    text(svg,left,top-12,name,{fill:color,'font-size':12});
    text(svg,left-7,top+4,axisNumber(peak),{'text-anchor':'end'});
    if(peak)text(svg,left-7,bottom+3,'0',{'text-anchor':'end'});
    line(svg,left,top,right,top);line(svg,left,bottom,right,bottom);
    svgNode(svg,'path',{d:stepPath(history,x,y,value),fill:'none',stroke:color,'stroke-width':2.2});
    for(const p of marks)svgNode(svg,'circle',{cx:x(p.time),cy:y(value(p)),r:p===active?4.8:3.2,fill:color,stroke:'#211915','stroke-width':1.5});
  }
  for(const p of marks)line(svg,x(p.time),24,x(p.time),199,{stroke:p===active?ink:muted,opacity:p===active?.7:.35,'stroke-dasharray':'2 4'});
  axisDates(svg,start,end,left,right,219);
  svg.style.cursor=marks.length?'pointer':'';
  svg.onclick=e=>{
    if(!marks.length)return;
    const pos=e.clientX-svg.getBoundingClientRect().left;
    const near=marks.reduce((best,p)=>Math.abs(x(p.time)-pos)<Math.abs(x(best.time)-pos)?p:best);
    onSelect(near.cycle);
  };
  const bal=Number(formatEther(active.balance)).toLocaleString(undefined,{maximumFractionDigits:5});
  el('growth-readout').textContent=date(active.time)+' · '+bal+' '+ticker+' · '+active.liquidity.toLocaleString()+' position units';
}
export function growthSelection(sequence){
  selected=sequence;
  if(!marks.some(p=>p.cycle.args.sequence===sequence))return;
  el('chart-cycle').value=String(sequence);
  el('chart-cycle').dispatchEvent(new Event('selectsync'));
  const p=marks.find(p=>p.cycle.args.sequence===sequence);
  el('chart-receipt').href='https://elysium.kinetiq.xyz/tx/'+p.cycle.transactionHash;
  paintGrowth();
}
export function growthReady(points,symbol,callback){
  history=points;marks=points.filter(p=>p.cycle);ticker=symbol;onSelect=callback;
  const select=el('chart-cycle');select.replaceChildren();
  for(const p of marks)select.add(new Option('Cycle '+(p.cycle.args.sequence+1n),String(p.cycle.args.sequence)));
  select.onchange=()=>onSelect(marks[select.selectedIndex].cycle);
  el('growth-selection').hidden=!marks.length;
  el('growth-status').textContent=marks.length?'':'No vault cycles yet.';
  if(marks.length)growthSelection(marks.some(p=>p.cycle.args.sequence===selected)?selected:marks.at(-1).cycle.args.sequence);
  else paintGrowth();
}
export function chartError(kind){
  if(kind==='growth'){history=[];marks=[];el('growth-selection').hidden=true;}
  else clearPrice();
  el(kind+'-plot').hidden=true;el(kind+'-readout').textContent='';
  el(kind+'-status').textContent='History unavailable. Refresh to try again.';
}
let growthWidth=0;
new ResizeObserver(([entry])=>{
  if (growthWidth===entry.contentRect.width) return;
  growthWidth=entry.contentRect.width;
  if (growthWidth) paintGrowth();
}).observe(el('growth-plot'));
