import {Contract,Interface,ZeroAddress,ZeroHash,formatEther,getAddress} from 'ethers';
import abi from '../../sdk/GiftChamber.json';
import {giftDistribution} from '../../sdk/gift-distribution.mjs';
import {verifyGiftInstruction,verifiedGiftDesignation} from '../../sdk/gift-proof.mjs';
import network from '../../sdk/network.json';
import {call,readBatch} from '../tokens/chain.js';

import {signedAddress} from '/app/session.js';
import {mountChamberWalletPanel} from '../app/chamber-wallet-panel.js';
import {broadcastWalletCall,identifyBroadcast} from '../app/wallet-broadcast.js';
import {chamberActions, actionRecovery} from '../app/chamber-action.js';

const budgetInterface=new Interface(['function checkpoint()']);

const hype = value=>formatEther(value)+' HYPE';
const utc = value=>new Date(Number(value)*1000).toISOString().replace('T',' ').replace('.000Z',' UTC');
async function requestProof(body) {
  const response=await fetch('/api/gift-proof',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();
  if(!response.ok)throw Error(result.error || 'Recipient verification unavailable.');
  return result;
}

export function mountGiftPanel(container, options) {
  return mountChamberWalletPanel(container, (root, session) => renderWallet(root, options, session),
    {key:network.chainId+'.'+options.chamber.toLowerCase(),signal:options.signal});
}

async function renderWallet(root, {provider,chamber,vault,launchBlock,dedicationBps,voluntary=false,funder,walletContext,explorer='https://elysium.kinetiq.xyz',proofService=requestProof}, {account,signal,submitting,reopen}) {
  const gift=new Contract(chamber,abi,provider);
  root.innerHTML='<section class="staking-panel"><div class="staking-overview"><h2>Tithe</h2><p data-state></p><dl class="staking-values" data-terms></dl><p class="chart-sub">Naming an X account conveys no endorsement.</p></div><div class="staking-position"><div data-actions></div><p role="status" aria-live="polite"></p><p data-receipt></p><div data-recovery hidden></div></div></section>';
  const select=s=>root.querySelector(s), actions=select('[data-actions]'), terms=select('[data-terms]'), status=select('[role=status]');
  let instruction=null, busy=false, weekPage=0;
  const receiptKey='wellspring.gift.receipt.'+chamber.toLowerCase();
  const historyKey = account && receiptKey + '.' + account.toLowerCase();
  const tracker = account && chamberActions(network.chainId, chamber, account);
  const recovery = actionRecovery({
    controls:select('[data-recovery]'), actions, status, receiptLine:select('[data-receipt]'),
    tracker, provider, explorer, signal,
    identify:action=>identifyBroadcast(provider,tracker,action,network.chainId,action.data?.destination),
    async receiptDetails(receipt,action) {
      if(action.data?.destination && receipt.to?.toLowerCase()!==action.data.destination.toLowerCase())throw Error('Unexpected receipt destination.');
      if (!validReceipt(receipt)) throw Error('Unexpected receipt destination.');
      if (receipt.status !== 1) return;
      const block = await provider.getBlock(receipt.blockNumber);
      if (!block) throw Error('Receipt block unavailable.');
      return {block, prefix:receiptPrefix(receipt, block), message:'Confirmed on Elysium.'};
    },
    confirmed(receipt) {
      // The receipt is still usable on this page if the optional history write fails.
      try { sessionStorage.setItem(historyKey, receipt.hash); } catch {}
    },
    refresh(details) { instruction = null; return refreshAfterAction(details?.block); }
  });
  function validReceipt(receipt) {
    return [chamber, ...(!voluntary && funder ? [funder] : [])]
      .some(target => target.toLowerCase() === receipt.to?.toLowerCase());
  }
  function receiptPrefix(receipt, block) {
    return 'Confirmed · block '+receipt.blockNumber+' · '+utc(block.timestamp)+' · ';
  }
  async function refreshAfterAction(block) {
    actions.hidden = false;
    actions.inert = true;
    try {
      await refresh(block);
      actions.inert = false;
    } catch {
      actions.replaceChildren();
      actions.inert = false;
      note('Could not refresh this position.');
      button('Refresh Tithe', () => refreshAfterAction());
    }
  }
  function row(name,value) {
    const wrap=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name;dd.textContent=value;wrap.append(dt,dd);terms.append(wrap);
  }
  function note(text){const p=document.createElement('p');p.textContent=text;actions.append(p);return p;}
  function input(label,value='') {
    const wrap=document.createElement('label'),node=document.createElement('input');
    wrap.textContent=label;node.value=value;node.autocomplete='off';wrap.append(node);actions.append(wrap);return node;
  }
  function button(text,fn) {
    const b=document.createElement('button');b.type='button';b.textContent=text;b.disabled=busy;actions.append(b);
    b.onclick=async()=>{
      if(busy)return;
      busy=true;actions.querySelectorAll('button').forEach(control=>{control.disabled=true});status.textContent='';
      try {await fn()} catch(e){status.textContent=e.shortMessage || e.message || 'Please retry.'}
      finally{busy=false;actions.querySelectorAll('button').forEach(control=>{control.disabled=false});}
    };
  }
  async function reviewedWallet() {
    const ctx=await walletContext();
    if(signal.aborted || getAddress(ctx.account)!==account) throw Error('Wallet changed. Review this account before continuing.');
    return ctx;
  }
  async function proofState() {
    await reviewedWallet();
    const [chain,head]=await Promise.all([provider.getNetwork(),provider.getBlock('latest')]);
    if(chain.chainId!==BigInt(network.chainId) || !head)throw Error('Could not read this Tithe on Elysium.');
    const at={blockTag:head.number};
    const [authority,accountId,nonce,recipient,deadline]=await Promise.all([
      gift.verifier(at),gift.accountId(at),gift.nonce(at),gift.recipient(at),gift.deadline(at)
    ]);
    if(recipient===ZeroAddress && BigInt(head.timestamp)>=deadline)throw Error('The acceptance deadline has passed.');
    const verifier=new Contract(authority,[
      'function signer() view returns(address)','function generation() view returns(uint256)'
    ],provider);
    const [generation,signer]=await Promise.all([verifier.generation(at),verifier.signer(at)]);
    return {terms:{chainId:chain.chainId,chamber,accountId,wallet:account,nonce,generation},now:head.timestamp,signer};
  }
  async function send(method,args,target=gift) {
    const ctx=await reviewedWallet();
    if (tracker.pending()) { recovery.track(tracker.pending()); return; }
    if (submitting.has(account)) throw Error('A wallet request is already open.');
    submitting.add(account);
    try {
      const signer=await ctx.provider.getSigner(ctx.account),write=target.connect(signer)[method];
      await write.staticCall(...args);
      const hash=await broadcastWalletCall(signer,write,args,()=>{
        if(signal.aborted || signedAddress()!==account)throw Error('Wallet changed. Review this account before continuing.');
      });
      const labels = {checkpoint:'Book Tithe fees', designate:'Designate payout wallet',
        claim:'Claim holder payout', withdraw:'Withdraw HYPE', finalizeExpiry:'Finalize holder fallback'};
      const action = tracker.record({hash,nonce:null},labels[method],{destination:target.target});
      recovery.track(action);
    } finally {
      submitting.delete(account);
      if (signal.aborted) reopen();
    }
  }
  async function holderActions(at) {
    const count=Number(await gift.fundedWeekCount(at)),current=await gift.weekStart(at);
    if(!count){note('Waiting for holder funding.');return;}
    const high=Math.max(0,count-weekPage*8);
    for(let i=high-1;i>=Math.max(0,high-8);i--) {
      const week=await gift.fundedWeeks(i,at), epoch=await gift.epochs(week,at);
      const label='Week of '+utc(week).slice(0,10)+' · '+hype(epoch.funded);
      if(epoch.rolled)note(label+' · carried forward');
      else if(week===current)note(label+' · accruing');
      else if(epoch.root===ZeroHash)note(label+' · awaiting Wellspring publication');
      else if(!account)note(label+' · published');
      else if(await gift.claimed(week,account,at))note(label+' · claimed');
      else button('Check holder payout · '+label,async()=>{
        const tree=await giftDistribution({provider,chamber,vault,launchBlock,week});
        const entry=tree.entries.get(account.toLowerCase());
        if(!entry){status.textContent='No eligible payout for this wallet in this week.';return;}
        button('Claim '+hype(entry.amount),()=>send('claim',[week,entry.amount,entry.proof,account]));
      });
    }
    if(weekPage)button('Newer weeks',async()=>{weekPage--;await refresh()});
    if(high>8)button('Older weeks',async()=>{weekPage++;await refresh()});
  }
  async function refresh(confirmedBlock) {
    const head=confirmedBlock ?? await provider.getBlock('latest'), at={blockTag:head.number};
    const [handle,id,deadline,recipient,expired,pending,available,paid,funded,holderPaid,publisher]=await Promise.all([
      gift.launchHandle(at),gift.accountId(at),gift.deadline(at),gift.recipient(at),gift.expired(at),
      gift.pending(at),gift.totalRecipientCredit(at),gift.withdrawn(at),gift.holderFunding(at),gift.holderPaid(at),gift.publisher(at)
    ]);
    const closed=recipient===ZeroAddress && head.timestamp>=Number(deadline);
    terms.replaceChildren();actions.replaceChildren();
    select('[data-state]').textContent=expired?'Expired · holder payouts':closed?'Acceptance closed · ready to finalize':recipient===ZeroAddress?'Awaiting acceptance':'Accepted';
    row('Named at launch','@'+handle+' · X ID '+id);
    row(voluntary?'Voluntarily routed creator HYPE':'Share of available creator HYPE',Number(dedicationBps)/100+'%');
    if(funder)row('Funding source',funder);
    row('Acceptance deadline',utc(deadline));
    if(recipient===ZeroAddress && !expired)row('If unaccepted','All pending and future Tithe fees go to weekly holder payouts.');
    if(recipient!==ZeroAddress)row('Wallet changes','Previously earned HYPE stays with the wallet that earned it.');
    row('Pending for recipient',hype(pending));
    row('Available to recipients',hype(available));row('Withdrawn by recipients',hype(paid));
    if(recipient!==ZeroAddress)row('Current payout wallet',recipient);
    row('On-chain time',utc(head.timestamp)+' · block '+head.number);
    if(expired){row('Allocated to holders',hype(funded));row('Withdrawn by holders',hype(holderPaid));row('Weekly publisher',publisher);}
    if(!account)button('Connect wallet',walletContext);
    else {
      row('Connected wallet',account);
      button('Refresh connected wallet',async()=>{await reviewedWallet();instruction=null;await refresh()});
    }
    if(!voluntary && funder) {
      // Simulate the whole checkpoint so liquidity, staking, rounding and expiry
      // use the same contract rules as the transaction that the wallet signs.
      try {
        const [before,,after]=await readBatch([call(chamber,gift.interface,'totalReceived'),
          call(funder,budgetInterface,'checkpoint'),call(chamber,gift.interface,'totalReceived')],head.number);
        if(after>before){
          row('Accrued Tithe fees',hype(after-before));
          if(account){
            note('Any wallet can book these creator fees. The caller pays network gas.');
            const budget=new Contract(funder,budgetInterface,provider);
            button('Book Tithe fees',()=>send('checkpoint',[],budget));
          }
        }
      } catch {note('Accrued fee estimate unavailable. Refresh to retry.');}
    }
    if(closed && !expired && account)button('Finalize holder fallback',()=>send('finalizeExpiry',[]));
    if(expired)await holderActions(at);
    if(account && !closed) {
      const balance=await gift.credit(account,at);
      row('Your available HYPE',hype(balance));
      if(balance>0n){
        const to=input('Withdrawal destination',account);
        button('Withdraw '+hype(balance),()=>send('withdraw',[getAddress(to.value.trim())]));
      }
      button(recipient===ZeroAddress?'Accept Tithe':'Change payout wallet',async()=>{
        instruction=null;
        const next=await proofService({action:'instruction',wording:'tithe',chamber,wallet:account});
        const {terms,now}=await proofState();
        verifyGiftInstruction(next,terms,now);
        instruction={text:next.text,expires:next.expires};
        if(location.hostname==='127.0.0.1' && explorer===location.origin+'/fork')instruction.demoPostId=next.demoPostId;
        await refresh();
      });
      if(instruction) {
        note(instruction.demoPostId?'This local fork created a simulated X post for the named recipient. Confirm it with the test wallet.':'Publish this exact instruction from the named X account before '+utc(instruction.expires)+'.');
        const pre=document.createElement('pre');pre.textContent=instruction.text;pre.style.whiteSpace='pre-wrap';actions.append(pre);
        const post=input('X post ID',instruction.demoPostId || '');
        button('Verify post and confirm wallet',async()=>{
          const reviewed=instruction;
          const proof=await proofService({action:'attest',chamber,wallet:account,expires:reviewed.expires,postId:post.value.trim()});
          const {terms,now,signer}=await proofState();
          const args=verifiedGiftDesignation(reviewed,proof,terms,now,signer);
          await send('designate',args);
        });
      }
    }
    button('Refresh Tithe',refresh);
  }
  const pending = tracker?.pending();
  if (pending) { recovery.track(pending); return; }
  await refresh();
  const last = (historyKey && sessionStorage.getItem(historyKey)) || sessionStorage.getItem(receiptKey);
  if(/^0x[0-9a-f]{64}$/i.test(last || '')) {
    const receipt=await provider.getTransactionReceipt(last);
    if (receipt?.status === 1 && validReceipt(receipt) && (!account || receipt.from?.toLowerCase() === account.toLowerCase())) {
      const block = await provider.getBlock(receipt.blockNumber);
      if (block && !signal.aborted && !select('[data-receipt]').hasChildNodes()) recovery.showLink(receiptPrefix(receipt, block), receipt.hash);
    }
  }
}
