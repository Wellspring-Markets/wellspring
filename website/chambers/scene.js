import icons from './icons.json';
import motifs from './motifs.json';
import {paintSurface} from './paint-surface.js';

const pigments={ink:'#261308',clay:'#cc6e32',light:'#df9151',slip:'#a95125',fine:'#dcaa74'};
const routes=[
  {key:'Vault',label:'Vault',motif:'reserve'},
  {key:'Wellspring treasury',label:'Treasury',motif:'urn'},
  {key:'Montra',label:'Montra',motif:'bowl'},
  {key:'Pool liquidity',label:'Pool',motif:'bowl'},
  {key:'Creator income',label:'Creator',motif:'urn'},
  {key:'Holders',label:'Holders',motif:'bowl'}
];
const origin={x:270.5,y:395.6}, clamp=v=>Math.min(1,Math.max(0,v));
const ease=v=>1-(1-clamp(v))**3;
const mix=(a,b,t)=>a+(b-a)*t;
function imageOf(src){const img=new Image();img.src=src;return img.decode().then(()=>img)}
function canvas2d(w,h=w){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function ellipse(c,x,y,rx,ry,stroke,width=1){
  c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.strokeStyle=stroke;c.lineWidth=width;c.stroke();
}
// Translate each market label into black slip and fired clay for the inset seal.
function intaglio(image){
  const c=canvas2d(128),g=c.getContext('2d',{willReadFrequently:true});
  g.fillStyle='#14110d';g.fillRect(0,0,128,128);g.drawImage(image,0,0,128,128);
  const frame=g.getImageData(0,0,128,128),d=frame.data;
  for(let i=0;i<d.length;i+=4){
    const lum=(d[i]*.24+d[i+1]*.57+d[i+2]*.19)/255;
    const value=clamp((lum-.08)/.8),grit=Math.sin(i*.037)*2+Math.cos(i*.79)*2;
    d[i]=53+value*161+grit;d[i+1]=25+value*96+grit;d[i+2]=13+value*44+grit;
  }
  g.putImageData(frame,0,0);return c;
}
function medallion(c,im,x,y,r){
  c.save();c.beginPath();c.arc(x,y,r,0,7);c.clip();c.fillStyle=pigments.slip;c.fillRect(x-r,y-r,r*2,r*2);
  if(im)c.drawImage(im,x-r,y-r,2*r,2*r);c.restore();
  ellipse(c,x,y,r,r,pigments.ink,1.8);ellipse(c,x,y,r+2,r+2,pigments.light,.8);
}
export function makeScene(host,{openKit,paused:initialPaused}){
  const plate=document.createElement('img');plate.src='/chambers/spring-painting.webp';plate.alt='';plate.className='mural';
  const surface=document.createElement('canvas'),paint=document.createElement('canvas');
  surface.className='mural';surface.hidden=true;paint.className='paint-layer';
  host.append(plate,surface,paint);
  const c=paint.getContext('2d'),marks=new Map(),vessels=new Map();
  let gpu=null,w=1,h=1,side=1,ox=0,oy=0,ratio=1;
  let frame=0,prev=0,time=0,visible=true,paused=initialPaused;
  let pair='',oldPair='',stamp=1,fee=0,holder=0,traceTime=9,flowTime=0;
  let art=null,displayShare=0,symbol='',gaze={x:0,y:0},pointer={x:0,y:0},formation=1;
  let values=new Map(),ready=false;
  const parts=routes.map(route=>({...route,x:350,from:350,to:350,alpha:0,was:0,next:0,amount:0}));
  function request(){if(!frame&&visible&&!document.hidden)frame=requestAnimationFrame(draw)}
  plate.decode().then(()=>{
    try{gpu=paintSurface(surface,plate);surface.hidden=!gpu;plate.hidden=!!gpu}catch(e){console.warn('Painting uses its still ground',e)}
    request();
  });
  surface.addEventListener('webglcontextlost',e=>{e.preventDefault();gpu=null;surface.hidden=true;plate.hidden=false;request()});
  surface.addEventListener('webglcontextrestored',()=>{gpu=paintSurface(surface,plate);surface.hidden=!gpu;plate.hidden=!!gpu;request()});
  for(const [k,src] of Object.entries(motifs))imageOf(src).then(im=>{vessels.set(k,im);request()});
  for(const [k,src] of Object.entries(icons))imageOf(src).then(im=>{marks.set(k,intaglio(im));request()});
  function size(){
    w=host.clientWidth;h=host.clientHeight;ratio=Math.min(2,devicePixelRatio||1);
    side=Math.min(w*1.025,h*1.055);ox=(w-side)/2;oy=(h-side*.946)/2;
    const stageStyle=host.parentElement.style;
    for(const [key,x,y] of [['identity',150,219],['market',origin.x,origin.y],['fees',350,578]]){
      stageStyle.setProperty('--'+key+'-x',(ox+x*side/700)+'px');
      stageStyle.setProperty('--'+key+'-y',(oy+y*side/700)+'px');
    }
    stageStyle.setProperty('--spot-size',(side*.21)+'px');
    for(const el of [plate,surface]){
      Object.assign(el.style,{width:side+'px',height:side+'px',left:ox+'px',top:oy+'px',right:'auto',bottom:'auto'});
    }
    surface.width=Math.max(1,Math.round(side*ratio));surface.height=surface.width;
    paint.width=Math.max(1,Math.round(w*ratio));paint.height=Math.max(1,Math.round(h*ratio));request()
  }
  new ResizeObserver(size).observe(host);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;prev=0;if(visible)request()}).observe(host);
  document.addEventListener('visibilitychange',()=>{prev=0;if(!document.hidden)request()});
  size();
  function point(e){const r=host.getBoundingClientRect();return {x:(e.clientX-r.left-ox)*700/side,y:(e.clientY-r.top-oy)*700/side}}
  function hit(p){
    if(Math.hypot(p.x-150,p.y-219)<78)return 'name';
    if(Math.hypot(p.x-origin.x,p.y-origin.y)<52 || (p.x>287&&p.x<408&&p.y>203&&p.y<310))return 'pair';
    if(p.y>510&&p.y<648&&p.x>38&&p.x<662)return 'route';
    return null;
  }
  paint.addEventListener('pointermove',e=>{const p=point(e);pointer.x=clamp(p.x/700)*2-1;pointer.y=clamp(p.y/700)*2-1;paint.style.cursor=hit(p)?'pointer':'default';request()});
  paint.addEventListener('pointerleave',()=>{pointer={x:0,y:0}});
  paint.addEventListener('click',e=>{const kit=hit(point(e));if(kit)openKit(kit)});
  function update(state,flows){
    symbol=state.symbol;
    if(pair!==state.pair){oldPair=pair;pair=state.pair;stamp=oldPair&&!paused?0:1}
    fee=state.fee||0;holder=state.share?state.holderPercent:0;
    values=new Map(flows);const active=parts.filter(p=>p.key==='Vault'||(p.key==='Holders'?holder>0:values.get(p.key)>0));
    const slot=Math.min(126,548/active.length);
    let changed=false;
    for(const part of parts){
      const i=active.indexOf(part),next=Number(i>=0),x=i>=0?350+(i-(active.length-1)/2)*slot:part.to;
      part.amount=part.key==='Holders'?(values.get('Creator income')||0)*holder/100:values.get(part.key)||0;
      if(next!==part.next||x!==part.to)changed=true;
    }
    if(changed){for(const part of parts){
      const i=active.indexOf(part);part.was=part.alpha;part.next=Number(i>=0);part.from=part.alpha>.01?part.x:(i>=0?350+(i-(active.length-1)/2)*slot:part.x);
      if(i>=0)part.to=350+(i-(active.length-1)/2)*slot;
    }formation=paused||!ready?1:0}
    host.setAttribute('aria-label',`Painted spring. ${pair} seal. ${active.map(p=>p.label).join(', ')}.${holder?' Holders receive '+holder+'% of routed creator income.':''}`);
    ready=true;request();
  }
  function stream(){
    const beat=Math.sin(Math.PI*stamp),pressure=fee?1:.44;
    const x=302,y=290,endX=280,endY=338;
    // A ribbon of two irregular pottery strokes slips from the lip of the hydria.
    c.save();c.strokeStyle=pigments.clay;c.lineCap='round';c.lineWidth=1.4+pressure+beat*2;
    c.beginPath();c.moveTo(x,y);c.bezierCurveTo(292,295,281+Math.sin(time*2)*1.1,321,endX,endY);c.stroke();
    c.lineWidth=.75;c.strokeStyle=pigments.fine;c.beginPath();c.moveTo(301,291);c.quadraticCurveTo(287,300,280.8,335);c.stroke();
    for(let i=0;i<3;i++){
      const p=(flowTime*.44+i/3)%1;c.globalAlpha=(1-p)*.75;ellipse(c,endX,endY,2+p*(25+beat*30),.7+p*3.5,pigments.light,1.1);
    }c.restore();
  }
  function seal(){
    if(stamp===1){medallion(c,marks.get(pair),origin.x,origin.y,23.8);return}
    const imprint=clamp((stamp-.73)/.27);
    c.save();c.globalAlpha=1-ease(stamp/.48);medallion(c,marks.get(oldPair),origin.x,origin.y,23.8);c.restore();
    const t=ease(stamp/.82),arc=Math.sin(t*Math.PI);
    const x=mix(302,origin.x,t)-10*arc,y=mix(290,origin.y,t)-14*arc;
    c.save();c.translate(x,y);c.rotate(-arc*.48);c.scale(.32+.68*t,1);
    medallion(c,marks.get(pair),0,0,8+15.8*t);c.restore();
    if(imprint>0){c.save();c.globalAlpha=.65*(1-imprint);ellipse(c,origin.x,origin.y,25+11*imprint,25+11*imprint,pigments.light,1.15);c.restore()}
  }
  function identity(){
    const x=150,y=219,r=61;
    c.save();c.translate(x,y);
    // The portrait hangs from the olive bough like a votive tablet.
    c.beginPath();c.moveTo(-31,-58);c.lineTo(-14,-127);c.lineTo(31,-58);
    c.strokeStyle='#a76a3d';c.lineWidth=1.5;c.stroke();
    ellipse(c,-14,-126,3.3,2.1,pigments.light,1);
    ellipse(c,0,0,r+6,r+6,'#a86132',1.1);
    ellipse(c,0,0,r+2,r+2,'#d38a4f',2.25);
    c.save();c.beginPath();c.arc(0,0,r-1,0,Math.PI*2);c.clip();
    if(art){
      const crop=Math.min(art.naturalWidth,art.naturalHeight);
      c.drawImage(art,(art.naturalWidth-crop)/2,(art.naturalHeight-crop)/2,crop,crop,-r,-r,r*2,r*2);
    }else{
      c.fillStyle='#28180f';c.fillRect(-r,-r,2*r,2*r);
      if(symbol){c.fillStyle='#e6ac77';c.textAlign='center';c.textBaseline='middle';c.font='500 35px Georgia';c.fillText(symbol,0,0,101)}
      else if(vessels.has('coin')){c.globalAlpha=.82;c.drawImage(vessels.get('coin'),-26,-26,52,52)}
    }
    c.restore();c.textAlign='center';c.font='16px Georgia';c.fillStyle='#e5bc91';
    c.fillText(art?'Token portrait':symbol?'Add artwork':'Set token identity',0,r+27);
    c.restore();
  }
  function channel(x,y,endX,endY,width,progress,fraction,seed,reveal){
    // Orthogonal clay fluting and flowing slip use the same path and source.
    const p=new Path2D();p.moveTo(x,y);
    const h1=y+10,h2=endY-15,t0=clamp(reveal);
    const x2=mix(x,endX,t0),x3=mix(x,x2,t0),y2=mix(h1,h2,t0);
    const q1=mix(y,h1,t0),q2=mix(q1,y2,t0),q3=mix(y2,mix(h2,endY,t0),t0);
    p.bezierCurveTo(x,q1,x3,q2,mix(x3,mix(x2,endX,t0),t0),mix(q2,q3,t0));
    c.strokeStyle=pigments.slip;c.lineWidth=width+1;c.stroke(p);
    c.strokeStyle=pigments.light;c.lineWidth=Math.max(.7,width*.31);c.stroke(p);
    const t=(flowTime*(.40+Math.min(.8,fraction)*.22)+seed)%1;
    const dot=(t,r,fill)=>{const v=1-t;const px=v*v*(1+2*t)*x+t*t*(3-2*t)*endX;
      const py=v*v*v*y+3*v*v*t*h1+3*v*t*t*(endY-15)+t*t*t*endY;
      c.beginPath();c.arc(px,py,r,0,7);c.fillStyle=fill;c.fill()};
    if(fraction>0&&t<t0)dot(t,Math.max(1.4,width*.64),pigments.fine);
    if(progress>=0&&progress<=t0)dot(progress,3.8,pigments.light);
  }
  function frieze(){
    const sourceX=270,sourceY=500;
    const creator=parts.find(p=>p.key==='Creator income'),compact=side<430;
    for(const [index,p] of parts.entries()){
      if(p.alpha<=.005)continue;
      c.save();c.globalAlpha=p.alpha;
      const downstream=p.key==='Holders',img=vessels.get(p.motif);
      const width=p.motif==='bowl'?66:(p.motif==='urn'?31:47);
      const height=img?Math.min(52,width*img.height/img.width):46;
      const base=605,endY=base-height+(p.motif==='bowl'?4:0);
      if(!fee&&p.key==='Vault'){
        c.save();c.globalAlpha=.42;channel(sourceX,sourceY,p.x,endY,1,-1,0,0,p.alpha);c.restore();
      }else if(fee&&p.amount>0){
        const fraction=downstream?(values.get('Creator income')||0)*displayShare/100:p.amount;
        channel(downstream?creator.x+12:sourceX,downstream?576:sourceY,p.x,endY,
          1+3.4*Math.sqrt(fraction),downstream?(traceTime-.72)/.75:traceTime/.77,fraction,index*.16,p.alpha);
      }
      if(img){
        c.save();c.beginPath();c.rect(p.x-40,base-height-2,80,(height+3)*p.alpha);c.clip();
        c.drawImage(img,p.x-width/2,base-height,width,height);c.restore();
      }
      if(downstream&&vessels.has('coin')){
        const count=displayShare/12.5;
        for(let k=0;k<Math.ceil(count);k++){
          c.save();c.globalAlpha=p.alpha*clamp(count-k);
          const row=k<5?0:1,dx=row?(k-6)*8:(k-2)*8;
          c.drawImage(vessels.get('coin'),p.x+dx-4.5,endY-5-row*5,9,8);c.restore();
        }
      }
      c.textAlign='center';c.fillStyle='#edc49e';c.font='500 '+(compact?Math.max(19,8.5*700/side):17)+'px Georgia';c.fillText(p.label,p.x,627,85);
      if(fee&&!compact){c.fillStyle='#d9a57c';c.font='12px system-ui';const val=Math.round(p.amount*10000)/10000;
        c.fillText(downstream?holder+'% of creator':String(val)+' '+pair,p.x,645,89)}
      c.restore();
    }
  }
  function draw(now){
    frame=0;if(!visible||document.hidden||w===0)return;
    // Animate at 30 fps and suspend while the panel is out of view.
    if(!paused&&prev&&now-prev<31){request();return}
    const dt=prev?Math.min(.07,(now-prev)/1000):.034;prev=now;
    if(paused){stamp=1;formation=1;displayShare=holder}
    else{
      displayShare+=(holder-displayShare)*Math.min(1,dt*10);time+=dt;flowTime+=dt*(traceTime<1.6?2.5:1);traceTime+=dt;stamp=clamp(stamp+dt/.68);formation=clamp(formation+dt/.6);
      gaze.x+=(pointer.x-gaze.x)*.12;gaze.y+=(pointer.y-gaze.y)*.12;
    }
    for(const p of parts){const v=ease(formation);p.x=p.from+(p.to-p.from)*v;p.alpha=p.was+(p.next-p.was)*v}
    gpu?.(time,fee/3,Math.sin(Math.PI*stamp),gaze.x,gaze.y);
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,paint.width,paint.height);
    c.setTransform(ratio*side/700,0,0,ratio*side/700,ox*ratio,oy*ratio);
    stream();identity();seal();frieze();
    if(!paused)request();
  }
  return {update,face(name,img){symbol=name;art=img||null;request()},pause(on){paused=on;prev=0;request()},
    trace(){traceTime=paused ? .77 : 0;request()}};
}
