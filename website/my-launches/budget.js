import {Contract,formatEther,parseEther,parseUnits} from 'ethers';
import {signedAddress} from '/app/session.js';
import {budgetReview} from './fee-review.js';
import {broadcastWalletCall} from '../app/wallet-broadcast.js';
import {creatorAction} from './creator-action.js';
import {walletContext} from '../app/wallet-context.js';
import {budgetAbi,rewardBudgetAbi} from '../app/liquidity-budget.js';

function node(tag,text) {
  const element=document.createElement(tag);
  if(text!=null) element.textContent=text;
  return element;
}
export function budgetPanel(budget,account,refresh,funding,readCurrent,signal=new AbortController().signal) {
  const section=node('section');section.className='creator-fee creator-budget';
  section.append(node('h3','Liquidity budget'));
  const number=amount=>Number(formatEther(amount)).toLocaleString(undefined,{maximumSignificantDigits:6});
  const value=amount=>number(amount)+' HYPE';
  section.append(node('strong',number(budget.spent)+' of '+value(budget.cap)+' contributed'),
    node('p',(budget.cap && budget.spent===budget.cap?'Cap reached · ':budget.cap && !budget.rate?'Paused · ':'')+value(budget.cap-budget.spent)+' remaining · '+value(budget.queued)+' waiting for a vault cycle'),
    node('p',value(budget.claimable)+' claimable'));
  const manage=node('div'), receipts=node('div');
  section.append(manage,receipts);
  const operations={
    update:{method:'setBudget',label:'Liquidity budget update'},
    pause:{method:'setBudget',label:'Liquidity budget pause'},
    claim:{method:'claim',label:'Creator fee claim'},
    reward:{method:'setRewardRate',label:'Staking reward share'}
  };
  const recovery=new Map();
  for(const [id,{label}] of Object.entries(operations)){
    const container=node('div');
    receipts.append(container);
    recovery.set(id,creatorAction({operation:'budget-'+id,contract:budget.address,account,label,
      actions:manage,container,signal,refresh}));
  }
  if(funding===undefined){
    manage.append(node('p','Chamber funding could not be verified. Refresh your launches before adjusting or claiming creator fees.'));
    return section;
  }
  if(funding?.voluntary && funding.open)section.append(node('p','This V4 launch has voluntary Chamber funding. Each direct creator or token-holder fee claim uses the entire available balance.'+(funding.kind===2?' The Tithe receives its dedication only when the creator routes a claim to its funding contract.':' To fund the Chamber instead, open its token page.')));
  const form=node('form');
  function input(label,value,step) {
    const wrap=node('label',label), field=node('input');field.required=true;field.type='text';field.inputMode='decimal';field.value=value;
    field.placeholder=step;wrap.append(field);form.append(wrap);return field;
  }
  const rate=input('Creator fees to reinvest (%)',budget.rate?String(Number(budget.rate)/100):'25','25');
  const cap=input('Lifetime cap (HYPE)',budget.cap?formatEther(budget.cap):'10','10');
  form.append(node('p',funding && !funding.voluntary && funding.open?'The vault pairs queued HYPE with tokens on fee cycles. Pausing releases queued HYPE under the Chamber dedication.':'The vault pairs queued HYPE with tokens on fee cycles. Pausing releases queued HYPE to your claimable balance.'));
  const status=node('p');status.setAttribute('role','status');
  const actions=node('div');actions.className='budget-actions';
  const action=name=>{const b=node('button',name);b.className='creator-action';b.type='button';actions.append(b);return b;};
  const save=action(budget.rate?'Update budget':'Set budget');
  save.type='submit';
  const pause=action('Pause');pause.hidden=budget.rate===0n;
  const claim=action('Claim HYPE');claim.hidden=budget.claimable===0n;
  const buttons=[save,pause,claim];
  const review=node('div');review.hidden=true;
  const explanation=node('p'),confirm=node('button','Confirm fee routing'),cancel=node('button','Cancel');
  confirm.type=cancel.type='button';confirm.className=cancel.className='creator-action';review.append(explanation,confirm,cancel);buttons.push(confirm,cancel);
  let busy=false,pending=null;
  function clearReview(){pending=null;review.hidden=true;}
  section.addEventListener('input',clearReview);
  cancel.onclick=()=>{clearReview();status.textContent='';};
  confirm.onclick=()=>{if(pending)send(pending.operation,pending.args,true);};
  async function send(operation,args,confirming=false) {
    const {method}=operations[operation];
    if(busy || [...recovery.values()].some(action=>action.pending()))return;
    busy=true;buttons.forEach(b=>b.disabled=true);
    try {
      if(!confirming)clearReview();
      if(readCurrent){
        const fresh=await readCurrent();
        if(fresh.current?.address!==budget.address || fresh.funding===undefined)
          throw Error('The budget or its funding could not be verified. Refresh your launches.');
        if(method==='setBudget' && (args[0]+(fresh.current.rewardRate??0n)>10000n || args[1]<fresh.current.spent))
          throw Error('Staking reservations or liquidity contributions changed. Refresh your launches.');
        if(method==='setRewardRate' && args[0]+fresh.current.rate>10000n)
          throw Error('The current liquidity and staking shares exceed 100%. Refresh your launches.');
        const text=budgetReview(fresh.current,fresh.funding,method,args);
        const source=fresh.funding?.sourceAddress;
        if(confirming && !text){
          clearReview();status.textContent='Funding terms changed. Review the current settings and try again.';return;
        }
        if(text && (!confirming || pending?.text!==text || pending?.source!==source)){
          pending={operation,args,text,source};explanation.textContent=text;review.hidden=false;
          status.textContent=confirming?'Fee routing changed. Review the updated amounts.':'Review the fee routing before confirming.';
          confirm.focus();return;
        }
      }
      clearReview();
      const action=recovery.get(operation);
      await action.submit(async checkWallet=>{
        const {provider,account:current}=await walletContext();
        checkWallet();
        if(current!==account || signedAddress()!==account)throw Error('Reconnect your creator wallet.');
        const signer=await provider.getSigner(account);
        const contract=new Contract(budget.address,budget.rewardRate!=null?rewardBudgetAbi:budgetAbi,signer);
        await contract[method].staticCall(...args);
        checkWallet();
        status.textContent='Confirm in your wallet.';
        return broadcastWalletCall(signer,contract[method],args,checkWallet);
      });
      status.textContent='';
    } catch(error) {
      status.textContent=error.code==='ACTION_REJECTED'?'Cancelled.':error.shortMessage || error.message || 'Refresh and try again.';
    } finally {busy=false;buttons.forEach(b=>b.disabled=false);}
  }
  form.onsubmit=e=>{
    e.preventDefault();
    try {
      const r=parseUnits(rate.value.trim(),2),limit=parseEther(cap.value.trim());
      if(r+(budget.rewardRate??0n)>10000n){status.textContent='Liquidity and staking shares together must be 100% or less.';return;}
      if(r<=0n || r>10000n || limit<=0n || limit<budget.spent) throw Error();
      send('update',[r,limit]);
    } catch {status.textContent='Enter 0.01–100% and a positive cap at least as large as your contributions.';}
  };
  pause.onclick=()=>send('pause',[0n,budget.cap]);
  claim.onclick=()=>send('claim',[account]);
  form.append(actions);manage.append(form);
  if(budget.rewardRate!=null) {
    const rewards=node('form');rewards.className='staking-settings';
    const title=node('h3','Weekly staking rewards'),label=node('label','Creator fees for stakers (%)');
    const field=node('input');field.type='text';field.inputMode='decimal';field.required=true;
    field.value=String(Number(budget.rewardRate)/100);label.append(field);
    const update=node('button','Save reward share');update.className='creator-action';buttons.push(update);
    rewards.append(title,node('p','Stakers share HYPE by amount and time staked each week. Set 0% to pause new rewards.'),label,update);
    rewards.onsubmit=e=>{
      e.preventDefault();
      try{
        const r=parseUnits(field.value.trim(),2);
        if(r<0n || r+budget.rate>10000n) throw Error();
        send('reward',[r]);
      } catch {status.textContent='Enter a percentage from 0 to '+(100-Number(budget.rate)/100)+'%. The rest is available after the liquidity allocation.';}
    };
    manage.append(rewards);
  }
  manage.append(review,status);return section;
}
