import {UserMessage, displayMessage} from '/app/user-message.js';
import {Contract,formatEther,parseEther,toQuantity} from 'ethers';
import {network} from '../../sdk/index.mjs';
import {signedAddress,ready,sessionEvents,signIn,walletChainId,refreshWalletChain} from '/app/session.js';
import {actionRecovery,pendingActionStore} from '../app/chamber-action.js';
import {walletContext} from '../app/wallet-context.js';
import {provider} from '../tokens/chain.js';
import {funds,maxInput,quoteTrade,tokenAbi,tradeRoute} from './trade-market.js';

const el=id=>document.getElementById(id);
const pretty=n=>Number(formatEther(n)).toLocaleString(undefined,{maximumSignificantDigits:7});
const rejected=e=>e.code===4001 || e.code==='ACTION_REJECTED' || e.info?.error?.code===4001;
const maxAge=30000;
let started=false;

export function startTrade(market,refreshMarket) {
  if (started) return;
  started=true;
  const input=el('swap-amount'),submit=el('swap-submit'),controls=el('swap-inputs'),status=el('swap-status');
  let buy=true,route,routePromise,account=null,walletFunds=null,quote=null,amount=0n;
  let version=0,timer,busy=false,pending=null,tracking=null,onElysium=false;
  const correctChain=()=>walletChainId()===BigInt(network.chainId);
  const inputUnit=()=>buy?'HYPE':market.symbol;
  const outputUnit=()=>buy?market.symbol:'HYPE';
  const bps=()=>BigInt(el('swap-slip').value);
  const needsApproval=()=>!buy && walletFunds && walletFunds.allowance<amount;

  async function getRoute() {
    if (route) return route;
    routePromise ||= tradeRoute(market).then(result=>route=result).finally(()=>{routePromise=null;});
    return routePromise;
  }
  function draw() {
    controls.disabled=busy || Boolean(pending);
    status.hidden=Boolean(pending);
    const q=quote;
    for (const [id,value] of [['swap-out',q?.out],['swap-min',q?.minimum]]) {
      const row=el(id);
      row.textContent=value==null?'—':pretty(value)+' '+outputUnit();
      row.title=value==null?'':formatEther(value)+' '+outputUnit();
    }
    el('swap-balance').textContent=account && walletFunds?'Balance '+pretty(walletFunds.balance)+' '+inputUnit():'';
    for (const button of el('swap-quick').children) button.disabled=!buy && !walletFunds;
    const insufficient=walletFunds && walletFunds.balance<amount;
    let label;
    if (pending) label='Waiting for confirmation…';
    else if (busy) label='Check your wallet…';
    else if (account && !onElysium) label='Switch to Elysium';
    else if (!amount) label='Enter an amount';
    else if (!q) label='Get quote';
    else if (!account) label='Sign in to trade';
    else if (!walletFunds) label='Retry balance';
    else if (insufficient) label='Insufficient '+inputUnit();
    else if (needsApproval()) label='Approve '+market.symbol;
    else label=(buy?'Buy ':'Sell ')+market.symbol;
    submit.textContent=label;
    submit.disabled=busy || Boolean(pending) || ((!account || onElysium) && (!amount || Boolean(insufficient && q)));
  }
  function presets() {
    el('swap-unit').textContent=inputUnit();
    el('swap-quick').replaceChildren();
    for (const value of buy?['0.05','0.1','0.5','1']:['25','50','75','100']) {
      const button=document.createElement('button');button.type='button';
      button.textContent=buy?value:value+'%';
      button.setAttribute('aria-label',buy?value+' HYPE':value+'% of token balance');
      button.onclick=()=>{
        input.value=buy?value:formatEther(walletFunds.balance*BigInt(value)/100n);
        schedule(0);
      };
      el('swap-quick').append(button);
    }
  }
  function schedule(delay=250,notice='') {
    clearTimeout(timer);
    const revision=++version;
    quote=null;amount=0n;
    const raw=input.value.trim();
    if (raw) {
      try {
        if (!/^\d*\.?\d{0,18}$/.test(raw)) throw Error();
        amount=parseEther(raw);
        if (amount<=0n || amount>maxInput) throw Error();
      } catch {amount=0n;notice='Enter a positive amount with up to 18 decimal places.';}
    }
    status.textContent=notice || (amount?'Getting quote…':'');
    draw();
    timer=setTimeout(async()=>{
      try {
        const current=await getRoute();
        if (version!==revision) return;
        const [balanceResult,quoteResult]=await Promise.allSettled([
          account?funds(market.address,account,current,buy):null,
          amount?quoteTrade(current,buy,amount,bps()):null
        ]);
        if (version!==revision) return;
        walletFunds=balanceResult.status==='fulfilled'?balanceResult.value:null;
        quote=quoteResult.status==='fulfilled'?quoteResult.value:null;
        status.textContent=notice || (amount && !quote?'Quote unavailable for this amount. Try another amount or retry.':
          account && !walletFunds?'Couldn’t read the wallet balance.':needsApproval()?'Approve this amount first, then confirm the sale.':'');
      } catch {if (version===revision) status.textContent='Couldn’t reach this market. Retry the quote.';}
      if (version===revision) draw();
    },delay);
  }
  function restoreDraft(draft) {
    if(!draft || typeof draft.buy!=='boolean' || typeof draft.amount!=='string')return;
    buy=draft.buy;
    input.value=draft.amount;
    if(['50','100','300'].includes(draft.slippage)){
      el('swap-slip').value=draft.slippage;
      el('swap-slip').dispatchEvent(new Event('selectsync'));
    }
    for(const tab of document.querySelectorAll('[data-side]'))tab.setAttribute('aria-pressed',String((tab.dataset.side==='buy')===buy));
    presets();
  }
  function syncAccount() {
    const owner=signedAddress(),onChain=correctChain();
    tracking?.controller.abort();
    if(account && (pending || busy) && (owner!==account || onChain!==onElysium)){
      restoreDraft({buy:true,amount:'',slippage:'100'});
    }
    account=owner;onElysium=onChain;walletFunds=null;pending=null;tracking=null;
    el('swap-receipt').replaceChildren();el('swap-tracking-status').textContent='';
    el('swap-recovery').hidden=true;
    if(owner && onChain){
      // Retain the original checksummed key and draft schema for saved trades.
      const key=['wellspring.swap',network.chainId,market.address,owner].join('.');
      const tracker=pendingActionStore(key,saved=>{
        if(!/^0x[0-9a-f]{64}$/i.test(saved?.hash) || !['Buy','Sell','Approval'].includes(saved.kind))return null;
        return {...saved,sender:owner,nonce:null,label:saved.kind,submittedAt:Number.isFinite(saved.submittedAt)?saved.submittedAt:0};
      });
      const controller=new AbortController();
      const recovery=actionRecovery({controls:el('swap-recovery'),status:el('swap-tracking-status'),receiptLine:el('swap-receipt'),
        tracker,provider,explorer:'https://elysium.kinetiq.xyz',signal:controller.signal,
        receiptDetails(receipt,action){
          if(action.destination && receipt.to?.toLowerCase()!==action.destination.toLowerCase())throw Error('Unexpected trade destination.');
        },
        refresh(_,receipt,{state,action}){
          pending=null;walletFunds=null;
          if(state==='confirmed' && action.kind!=='Approval'){input.value='';refreshMarket();}
          schedule(0);
        }
      });
      tracking={tracker,controller,recovery};
      pending=tracker.pending();
      if(pending){restoreDraft(pending.draft);recovery.track(pending);}
    }
    schedule(0);
  }
  async function transact() {
    if (busy || pending) return;
    if(account && !onElysium){
      try {await walletContext();await refreshWalletChain();}
      catch {status.textContent='Connect your wallet to Elysium to trade.';}
      return;
    }
    if(!amount)return;
    if (!quote || Date.now()-quote.at>maxAge) {schedule(0,'Review the refreshed quote.');return;}
    busy=true;draw();
    const owner=account,rev=version,quantity=amount,minimum=quote.minimum,approval=needsApproval();
    const kind=approval?'Approval':buy?'Buy':'Sell';
    const original=tracking;
    const draft={buy,amount:input.value,slippage:el('swap-slip').value};
    function verifyOwner() {
      if (rev!==version || signedAddress()!==owner) throw new UserMessage('Wallet or quote changed. Review the trade again.');
    }
    let notice='';
    try {
      if (!owner) {await signIn();return;}
      if (!walletFunds) {schedule(0);return;}
      const {provider:wallet,account:selected}=await walletContext();
      if (selected!==owner) throw new UserMessage('Select the wallet that requested this trade.');
      verifyOwner();
      const current=await tradeRoute(market);
      if (current.router.target!==route.router.target) {
        route=current;throw new UserMessage('The market router changed. Review the new quote.');
      }
      const balances=await funds(market.address,owner,current,buy);
      if (balances.balance<quantity) throw new UserMessage('Your balance changed. Review the amount.');
      if (!buy && approval!==(balances.allowance<quantity)) throw new UserMessage('Token approval changed. Review the trade again.');
      const signer=await wallet.getSigner(owner);
      let tx;
      if (approval) {
        const token=new Contract(market.address,tokenAbi,signer);
        if (!await token.approve.staticCall(current.router.target,quantity)) throw new UserMessage('The token declined approval.');
        tx=await token.approve.populateTransaction(current.router.target,quantity);
      } else {
        const block=await provider.getBlock('latest');
        const swap=current.router.connect(signer).swapExactIn;
        const args=[current.key,buy,quantity,minimum,owner,block.timestamp+180];
        const overrides={value:buy?quantity:0n};
        await swap.staticCall(args,overrides);
        tx=await swap.populateTransaction(args,overrides);
      }
      verifyOwner();
      const chainId=toQuantity(network.chainId);
      const [walletChain,accounts]=await Promise.all([wallet.send('eth_chainId',[]),wallet.send('eth_accounts',[])]);
      verifyOwner();
      if (BigInt(walletChain)!==BigInt(network.chainId) || accounts[0]?.toLowerCase()!==owner.toLowerCase()) throw new UserMessage('Switch back to your Elysium wallet.');
      const hash=await wallet.send('eth_sendTransaction',[{from:owner,to:tx.to,data:tx.data,value:toQuantity(tx.value??0n),chainId}]);
      const action=original.tracker.save({kind,hash,draft,submittedAt:Date.now(),destination:tx.to});
      if(tracking?.tracker.key===original.tracker.key){
        pending=action;restoreDraft(draft);tracking.recovery.track(action);
      }
    } catch (error) {
      notice=rejected(error)?'Wallet request cancelled.':error.code==='INSUFFICIENT_FUNDS'?'Insufficient HYPE for the trade and network fee.':
        error.code==='CALL_EXCEPTION'?'The trade no longer clears at this minimum, or the wallet balance is insufficient. Review the new quote.':
        displayMessage(error, 'Trade unavailable. Refresh the quote and try again.');
    } finally {
      busy=false;
      if (!pending && signedAddress()===owner) schedule(0,notice);
      else draw();
    }
  }
  for (const tab of document.querySelectorAll('[data-side]')) tab.onclick=()=>{
    const next=tab.dataset.side==='buy';if (buy===next) return;
    buy=next;walletFunds=null;input.value='';
    for (const button of document.querySelectorAll('[data-side]')) button.setAttribute('aria-pressed',String((button.dataset.side==='buy')===buy));
    presets();schedule(0);input.focus();
  };
  input.oninput=()=>schedule();
  el('swap-slip').onchange=()=>schedule(0);
  submit.onclick=transact;
  presets();ready.then(syncAccount);
  sessionEvents.addEventListener('change',syncAccount);
  sessionEvents.addEventListener('chainchange',syncAccount);
  setInterval(()=>{
    if (account!==signedAddress()) {syncAccount();return;}
    if (pending) return;
    if (!document.hidden && !busy && quote && Date.now()-quote.at>maxAge) schedule(0);
  },3000);
}
