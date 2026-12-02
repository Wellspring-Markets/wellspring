import {Contract,formatEther,isAddress} from 'ethers';
import {provider,deployments} from '../tokens/chain.js';
import {linkedCollection} from '../../sdk/edition-project.mjs';
import {chamberSnapshot} from '../app/chamber-discovery.js';
import {resolveChamberFunding} from './funding.js';
import {editionRecipient,fundingDescription} from './terms.js';
import {walletContext} from '../app/wallet-context.js';
import {signedAddress} from '/app/session.js';
import {logoURL} from '../launch/logo.js';
import abi from '../../sdk/EditionChamber.json';
import network from '../../sdk/network.json';
import {mountChamberWalletPanel} from '../app/chamber-wallet-panel.js';
import {broadcastWalletCall,identifyBroadcast} from '../app/wallet-broadcast.js';
import {actionRecovery, chamberActions} from '../app/chamber-action.js';
import {editionLayout} from './panel-layout.js';
function units(n){
  const [whole,decimal]=formatEther(n).split('.');
  return BigInt(whole).toLocaleString('en-US')+(decimal && decimal!=='0'?'.'+decimal:'');
}
const hype=n=>units(n)+' HYPE';
export function mountEdition(container,token,binding=null,prefix='',signal){
  return mountChamberWalletPanel(container, (root, session) => renderEdition(root, token, binding, prefix, session),
    {key:network.chainId+'.'+(binding?.chamber ?? token)?.toLowerCase(),signal});
}

async function renderEdition(root, token, binding, prefix, {account:owner,signal,submitting,reopen}) {
  root.innerHTML=editionLayout(prefix);
  const el=id=>root.querySelector('#'+prefix+id);
  let editionIndex=0n;
  let tracker, recovery, termsReady, confirmedThrough = 0;
  let series,asset,source,legacyBudget,creator,price,cap,ticker,funding,redemptionBps,payoutChoice=false,lastWallet;
  let account,allowance,floor,earned,busy=false,reading=false,revision=0;
  function row(label,value){
    const group=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=label;dd.textContent=value;group.append(dt,dd);el('terms').append(group);
  }
  async function refresh(){
    const current=++revision;
    reading=true;el('position').inert=true;
    try{await readPosition(current)}finally{
      if(current===revision){reading=false;el('position').inert=false}
    }
  }
  async function readPosition(current){
    const blockTag=Math.max(confirmedThrough, await provider.getBlockNumber()),opts={blockTag};
    const [minted,redeemed,pool,quote,circulating,verified]=await Promise.all([series.lifetimeMints(opts),series.redeemed(opts),series.redemptionPool(opts),series.redemptionQuote(opts),series.totalSupply(opts),
      funding || resolveChamberFunding(provider,binding,token,blockTag).catch(()=>null)]);
    if(current!==revision)return;
    funding=verified;
    if(funding?.voluntary && !legacyBudget){
      source=new Contract(funding.sourceAddress,['function creatorCredit() view returns(uint256)','function withdraw(address)'],provider);
      legacyBudget=new Contract(funding.budget,['function snapshot() returns(uint16,uint256,uint256,uint256,uint256,uint256)','function claim(address)'],provider);
    }
    const closed=redeemed===cap;
    floor=quote;el('terms').replaceChildren();
    el('routing').textContent=fundingDescription(funding,closed,circulating,redemptionBps);
    if(closed || circulating===0n){
      if(funding)row('Configured creator share',Number(funding.dedicationBps)/100+'% to the Chamber'+(funding.voluntary?' when routed voluntarily':' after liquidity and staking'));
      row('Configured Chamber split',Number(redemptionBps)/100+'% redemption · '+Number(10000n-redemptionBps)/100+'% rewards');
    }
    row('Lifetime mints',minted+' of '+cap);row('Outstanding editions',String(circulating));row('Backed slots',String(cap-redeemed));
    row('Tokens retired per mint',units(price)+' '+ticker);row('Redemption pool',hype(pool));row('Per redemption',hype(floor));
    const active=owner;account=null;el('position').hidden=true;el('connect').hidden=!!active;
    el('wallet').textContent=active || 'Connect to see your editions and claimable HYPE.';
    if(!active)return;
    const [owned,credit,approved,balance,accountCode]=await Promise.all([series.balanceOf(active,opts),series.claimable(active,opts),asset.allowance(active,series.target,opts),asset.balanceOf(active,opts),provider.getCode(active,blockTag).catch(()=>null)]);
    if(active!==signedAddress() || current!==revision)return;
    account=active;el('position').hidden=false;allowance=approved;earned=credit;
    el('mint-quote').textContent='Retire '+units(price)+' '+ticker+'. You hold '+units(balance)+' '+ticker+'.';
    el('mint').textContent=approved<price?'Approve '+units(price)+' '+ticker:'Mint edition';
    el('mint').disabled=minted>=cap || balance<price;el('claim').disabled=credit===0n;
    el('claim-quote').textContent=hype(credit)+' available to claim.';
    el('wallet-support').hidden=accountCode==='0x';
    el('payout-field').hidden=!payoutChoice;
    if(lastWallet!==active)el('payout-recipient').value='';
    lastWallet=active;
    el('wallet').textContent=owned+' owned · '+active.slice(0,6)+'…'+active.slice(-4);
    el('wallet').title=active;
    el('ownership').hidden=owned===0n;
    if(owned){
      if(editionIndex>=owned)editionIndex=owned-1n;
      const edition=await series.tokenOfOwnerByIndex(active,editionIndex);
      if(active!==signedAddress() || current!==revision)return;
      el('edition').value=String(edition);el('paging').hidden=owned<2n;
      el('previous').disabled=editionIndex===0n;el('next').disabled=editionIndex+1n>=owned;
    }else editionIndex=0n;
    el('redeem-quote').textContent='Receive '+hype(quote)+' and permanently burn the selected edition.';
    el('voluntary').hidden=!legacyBudget || active!==creator;
    if(legacyBudget && active===creator){
      const [gross,residual]=await Promise.all([legacyBudget.snapshot.staticCall().then(s=>s[4]),source.creatorCredit()]);
      if(current!==revision || active!==signedAddress())return;
      el('funding-quote').textContent=(closed?'This series has closed. Claim new fees directly from My launches.':
        hype(gross)+' available to route voluntarily at '+Number(funding.dedicationBps)/100+'%. This V4 claim sends the whole available balance to the Chamber funder. To share its remainder with token holders, withdraw it and fund their weekly payout from your wallet.')+' Your withdrawal credit is '+hype(residual)+'.';
      el('fund').hidden=closed;el('fund').disabled=closed || !gross;el('withdraw').disabled=!residual;
    }
  }
  function restorePending() {
    // Older builds keyed by the token spelling in the URL and stored the sender in the record.
    let legacyKey,old;
    try {
      legacyKey=Object.keys(sessionStorage).find(key=>key.toLowerCase()===('wellspring.edition.pending.'+token).toLowerCase());
      if(!legacyKey)return;
      old=JSON.parse(sessionStorage.getItem(legacyKey));
    } catch {return;}
    if (typeof old?.sender !== 'string' || old.sender.toLowerCase() !== owner.toLowerCase() || !/^0x[0-9a-f]{64}$/i.test(old.hash)
      || !Number.isSafeInteger(old.nonce) || old.nonce < 0 || typeof old.label !== 'string') return;
    const existing = tracker.pending();
    if (existing && existing.hash !== old.hash) return;
    if (!existing) tracker.record(old, old.label);
    if(tracker.savedInTab())try{sessionStorage.removeItem(legacyKey);}catch{}
  }
  async function refreshAfterAction(_details, receipt) {
    confirmedThrough = Math.max(confirmedThrough, receipt?.blockNumber ?? 0);
    el('retry-position').hidden = true;
    el('actions').hidden = true;
    try {
      termsReady ??= loadSeries().catch(error => { termsReady = null; throw error; });
      await termsReady;
      await refresh();
      el('actions').hidden = !!tracker?.pending();
    }
    catch {
      el('actions').hidden = true;
      el('retry-position').hidden = false;
    }
  }
  async function act(key){
    if(busy||reading||signal.aborted)return;
    const pending = tracker?.pending();
    if(pending){recovery.track(pending);return}
    if(submitting.has(owner))return;
    busy=true;el('actions').inert=true;
    submitting.add(owner);
    try {
      const prior=account;
      const {provider:wallet,account:connected}=await walletContext();
      if(signal.aborted)return;
      if(key==='connect'||prior!==connected){await refresh();return}
      const signer=await wallet.getSigner(connected);
      let destination;
      const send=(contract,method,...args)=>{
        destination=contract.target;
        return broadcastWalletCall(signer,contract.connect(signer)[method],args,()=>{
          if(signal.aborted || signedAddress()!==connected)throw Error('Wallet changed. Review your position.');
        });
      };
      let hash,label;
      if(key==='mint'){
        if(allowance<price){label='Token approval';hash=await send(asset,'approve',series.target,price)}
        else {label='Edition mint';hash=await send(series,'mint')}
      } else if(key==='claim'){
        if(await series.claimable(connected)!==earned){await refresh();el('notice').textContent='Rewards changed. Review the updated claim amount.';return}
        label='Reward claim';
        const recipient=payoutChoice && el('payout-recipient').value.trim();
        hash=recipient?await send(series,'claimTo',editionRecipient(recipient,series.target,true)):await send(series,'claim');
      } else if(key==='redeem'||key==='transfer'){
        const edition=el('edition').value;
        if(!/^\d+$/.test(edition)||await series.ownerOf(edition).catch(()=>null)!==connected)throw Error('Select an edition you own.');
        if(key==='redeem'){
          if(await series.redemptionQuote()!==floor){await refresh();el('notice').textContent='Redemption value changed. Review the updated amount.';return}
          label='Redemption';
          const recipient=payoutChoice && el('payout-recipient').value.trim();
          hash=recipient?await send(series,'redeemTo',edition,floor,editionRecipient(recipient,series.target,true)):await send(series,'redeem',edition,floor);
        }
        else {
          const recipient=editionRecipient(el('recipient').value,series.target);
          label='Edition transfer';hash=await send(series,'safeTransferFrom(address,address,uint256)',connected,recipient,edition);
        }
      } else if(key==='fund'){
        if(!legacyBudget || !await series.isOpen()){await refresh();throw Error('This Chamber cannot receive voluntary funding.')}
        label='Voluntary funding';hash=await send(legacyBudget,'claim',source.target);
      }
      else if(key==='withdraw'){label='Creator withdrawal';hash=await send(source,'withdraw',connected)}
      recovery.track(tracker.record({hash,nonce:null},label,{destination}));
    }catch(error){
      el('notice').textContent=error.code===4001 || error.code==='ACTION_REJECTED'?'Wallet request declined. You can try again.':error.shortMessage || error.message;
    }finally{
      busy=false;el('actions').inert=false;
      submitting.delete(owner);
      if(signal.aborted && owner)reopen();
    }
  }
  async function loadSeries() {
    series=new Contract(binding.chamber,[...abi,'function editionVersion() view returns(uint256)','function claimTo(address payable)','function redeemTo(uint256,uint256,address payable)'],provider);
    payoutChoice=await series.editionVersion().then(version=>version===2n).catch(()=>false);
    if(payoutChoice)el('wallet-support').textContent='Choose a wallet that accepts native HYPE for claims and redemptions. Rewards already earned stay claimable by this contract wallet when it transfers an edition.';
    asset=new Contract(token,['function symbol() view returns(string)','function approve(address,uint256) returns(bool)','function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)'],provider);
    const [seriesCreator,art,slots,cost,symbol,bps]=await Promise.all([series.creator(),series.artwork(),series.cap(),series.cost(),asset.symbol(),series.redemptionBps()]);
    creator=seriesCreator;price=cost;cap=slots;ticker=symbol;redemptionBps=bps;
    el('title').textContent=ticker+' Relics';el('art').src=logoURL(art);el('caption').textContent='Edition artwork · '+ticker;
    el('contract').href=(binding.release.explorer || 'https://elysium.kinetiq.xyz')+'/address/'+series.target;
    linkedCollection(provider,token).then(project=>{
      if(!project)return;
      const link=el('project').querySelector('a');
      link.textContent=project.name+' · '+project.standard;
      link.title=project.address;el('project-address').textContent=project.address;
      link.href=(binding.release.explorer || 'https://elysium.kinetiq.xyz')+'/address/'+project.address;
      el('project').hidden=false;
    }).catch(()=>{});
    for(const [key,step] of [['previous',-1n],['next',1n]])el(key).onclick=()=>{
      if(!reading && !busy){editionIndex+=step;refreshAfterAction()}
    };
    if (signal.aborted) return;
    el('series').hidden = false;
  }
  if(!isAddress(token))throw Error('Open Relics from a token or launch receipt.');
  binding??=await chamberSnapshot(provider,deployments,token,await provider.getBlockNumber()).newest();
  if(binding?.kind!==1)throw Error('This token has no registered Relics chamber.');
  if(signal.aborted)return;
  el('notice').textContent = '';
  el('retry-position').onclick = () => { el('actions').hidden = false; return refreshAfterAction(); };
  for(const key of ['connect','mint','claim','redeem','transfer','fund','withdraw'])el(key).onclick=()=>act(key);
  if (owner) {
    tracker = chamberActions(network.chainId, binding.chamber, owner);
    restorePending();
    recovery = actionRecovery({controls:el('recovery'), actions:el('actions'), status:el('notice'), receiptLine:el('receipt'),
      identify:action=>identifyBroadcast(provider,tracker,action,network.chainId,action.data?.destination),
      receiptDetails(receipt,action){
        const destination=action.data?.destination;
        if(destination && receipt.to?.toLowerCase()!==destination.toLowerCase())throw Error('Unexpected Relics transaction destination.');
      },
      provider, tracker, signal, explorer:binding.release.explorer || 'https://elysium.kinetiq.xyz', refresh:refreshAfterAction});
    const pending = tracker.pending();
    if (pending) recovery.track(pending);
  }
  if (!tracker?.pending()) {
    el('actions').hidden = false;
    await refreshAfterAction();
  }
  return async () => { if (!signal.aborted && !busy && !reading && !tracker?.pending()) await refreshAfterAction(); };
}
