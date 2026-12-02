import {hypeSplit,updateHypeSplit} from './hype-split.js';
import {encodeGiftTerms,giftLaunchReview,giftKind} from '../../sdk/gift-launch.mjs';
import deployment from '../app/network.json';

export function mountGiftFields(container,{initial={},onChange,endpoint='/api/gift-proof'}) {
  container.innerHTML=`
    <div class="gift-verify"><label class="field"><span>Recipient X handle</span>
      <input autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="16" placeholder="@illustrator"></label>
      <button class="studio-action" type="button">Verify</button></div>
    <div class="gift-profile" role="status"></div>
    `+hypeSplit({id:'gift-split',title:'Split your creator fees',left:'Share for recipient',right:'Your remaining share',
      sliderLabel:'Recipient share of creator fees',min:1,step:1,
      description:'Choose how much of your creator fees to give after liquidity and staking are funded. This split is fixed at launch.'});
  const [handle,amount]=container.querySelectorAll('input');
  const button=container.querySelector('button'),profile=container.querySelector('[role=status]');
  const demo=location.hostname==='127.0.0.1' && deployment.explorer===location.origin+'/fork';
  let identity=initial.identity || null,revision=0;
  handle.value=initial.handle || identity?.handle || '';
  amount.value=initial.percent ?? '30';
  function emit() {
    const recipient=identity?'@'+identity.handle:'recipient';
    container.querySelector('[data-left-label]').textContent='Share for '+recipient;
    const bps=updateHypeSplit(amount,recipient,'you');
    const valid=Boolean(identity);
    const result={handle:handle.value,percent:amount.value,identity,valid};
    if(valid) Object.assign(result,{kind:giftKind,dedicationBps:bps,terms:encodeGiftTerms(identity),rows:giftLaunchReview(identity,bps)});
    onChange(result);
  }
  function showProfile(){
    const badge=document.createElement('span'),label=document.createElement('span'),link=document.createElement('a');
    badge.className='gift-avatar';badge.setAttribute('aria-hidden','true');
    badge.textContent=identity.handle[0].toUpperCase();
    const src=identity.profileImageUrl || (demo?'https://unavatar.io/x/'+encodeURIComponent(identity.handle)+'?fallback=false':'');
    if(src){
      const image=new Image();image.alt='';image.referrerPolicy='no-referrer';
      image.onload=()=>badge.replaceChildren(image);image.src=src;
    }
    link.href='https://x.com/'+encodeURIComponent(identity.handle);link.target='_blank';link.rel='noopener noreferrer';
    link.textContent='@'+identity.handle;
    label.append(link,document.createElement('br'),demo?'Test recipient':'Account found');
    profile.replaceChildren(badge,label);
  }
  if(identity)showProfile();
  handle.oninput=()=>{revision++;identity=null;button.disabled=false;profile.replaceChildren();emit()};
  amount.oninput=emit;
  button.onclick=async()=>{
    const started=++revision;
    identity=null;emit();button.disabled=true;profile.textContent='Checking account…';
    try {
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'resolve',handle:handle.value})});
      const result=await response.json();
      if(started!==revision)return;
      if(!response.ok)throw Error(result.error || 'Could not verify this account.');
      identity=result;showProfile();
    } catch(error) {if(started===revision)profile.textContent=error.message;}
    if(started===revision){button.disabled=false;emit()}
  };
  emit();
}
