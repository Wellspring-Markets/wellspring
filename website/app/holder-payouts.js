import {Contract, ZeroAddress, ZeroHash, formatEther, getAddress, parseEther, parseUnits} from 'ethers';
import {UserMessage, displayMessage} from '/app/user-message.js';
import {ready, sessionEvents, signedAddress, signIn} from '/app/session.js';
import {holderTransaction} from './holder-transaction.js';
import {broadcastWalletCall,broadcastWalletRequest} from './wallet-broadcast.js';
import {creatorPayoutReceipt,feeClaimAbi,payoutLabels} from './creator-payout-receipt.js';
import {walletContext} from './wallet-context.js';
import {provider} from '../tokens/chain.js';
import {network} from '../../sdk/index.mjs';
import {holderPayoutAddress, holderPayoutAbi, prepareHolderDeployment, payoutDeployer} from '../../sdk/holder-contract.mjs';
import {buildHolderDistribution} from '../../sdk/holder-distribution.mjs';

const explorer = 'https://elysium.kinetiq.xyz';
const pageSize = 8;
const weekSeconds = 604800;
const date = seconds => new Date(Number(seconds)*1000).toLocaleDateString(undefined, {
  year:'numeric', month:'short', day:'numeric', timeZone:'UTC'
});
const hype = value => formatEther(value)+' HYPE';
function node(tag,text) {
  const element=document.createElement(tag);
  if (text!=null) element.textContent=text;
  return element;
}
function button(label,action) {
  const element=node('button',label);
  element.type='button';
  element.className='creator-action';
  element.onclick=action;
  return element;
}
function labelled(title,control) {
  const label=node('label',title);
  label.append(control);
  return label;
}
function link(text,href) {
  const a=node('a',text);
  a.href=href;
  return a;
}
function amountInput(value) {
  const field=node('input');
  field.type='text';
  field.inputMode='decimal';
  field.autocomplete='off';
  field.value=value;
  return field;
}

export function holderPayoutPanel(market, manage=false, signal) {
  const address=holderPayoutAddress(market.factory,market.token,market.creator);
  const pool=new Contract(address,holderPayoutAbi,provider);
  const element=node(manage?'details':'section');
  element.className=manage?'creator-fee payout-panel':'chart-card payout-panel';
  element.append(node(manage?'summary':'h2','Holder payouts'));
  const controls=node('fieldset');
  controls.setAttribute('aria-label','Holder payouts');
  const status=node('p');
  status.setAttribute('role','status');
  element.append(controls,status);
  let version=0, busy=null, offset=0, selectedWeek;
  let lastBlock=0;

  const receiptLine=node('p'),recoveryControls=node('div');
  recoveryControls.hidden=true;element.append(receiptLine,recoveryControls);
  const recovery=holderTransaction({
    operation:manage?'creator-holder-payout':'holder-payout',token:market.token,contract:address,signal,
    controls:recoveryControls,actions:controls,status,receiptLine,
    destination:action=>manage?action.data?.target:address,
    showPrior:action=>{if(manage && action)element.open=true;},
    changed(){version++;busy=null;controls.disabled=false;},
    receiptDetails:manage?(receipt,action)=>creatorPayoutReceipt(provider,pool,market,receipt,action):claimReceipt,
    async refresh(block){lastBlock=Math.max(lastBlock,block);await refresh();}
  });

  function claimReceipt(receipt,action){
    if(receipt.to?.toLowerCase()!==address.toLowerCase())throw Error('Unexpected receipt destination.');
    if(receipt.status===0)return;
    const claim=receipt.logs.filter(log=>log.address.toLowerCase()===address.toLowerCase())
      .map(log=>pool.interface.parseLog(log)).find(event=>event?.name==='Claimed');
    if(!claim || claim.args.holder!==action.sender || claim.args.to!==action.data?.to ||
      String(claim.args.week)!==action.data.week || String(claim.args.amount)!==action.data.amount)throw Error('Unexpected holder payout.');
    return {message:'Holder payout confirmed. '+hype(claim.args.amount)+' sent to '+claim.args.to+'.'};
  }

  function checkWallet(expected) {
    if (!element.isConnected || (!manage && element.closest('[role=tabpanel]')?.hidden) || signedAddress()!==expected) throw new UserMessage('Your wallet changed. Reopen the payouts panel.');
  }
  async function run(work) {
    if (busy) return;
    const attempt={};busy=attempt;
    controls.disabled=true;
    try {await work();}
    catch(error) {
      if(busy!==attempt)return;
      if(error.code==='ACTION_REJECTED') status.textContent='Cancelled in your wallet.';
      else if(error.code==='INSUFFICIENT_FUNDS') status.textContent='Your wallet needs enough HYPE for the amount and network gas.';
      else if(error.code==='INVALID_ARGUMENT' || error.code==='NUMERIC_FAULT') status.textContent='Check the amount and decimal places, then try again.';
      else status.textContent=displayMessage(error,'Could not complete this action. Refresh payouts and try again.');
    } finally {if(busy===attempt){busy=null;controls.disabled=false;}}
  }
  async function signerFor(expected) {
    checkWallet(expected);
    const wallet=await walletContext();
    checkWallet(expected);
    if (wallet.account!==expected) throw new UserMessage('Connect the wallet shown in this panel.');
    return wallet.provider.getSigner(expected);
  }
  async function confirm(expected,contract,method,args,value=0n) {
    const intent={method,args:args.map(String),target:contract.target,value:String(value)};
    await recovery.submit(payoutLabels[method],intent,async(account,check)=>{
      if(account!==expected)throw new UserMessage('Connect the launch creator’s wallet.');
      const signer=await signerFor(expected);
      const write=contract.connect(signer)[method];
      const callArgs=value?[...args,{value}]:args;
      await write.staticCall(...callArgs);
      const request=await write.populateTransaction(...callArgs);
      check();checkWallet(expected);
      status.textContent='Confirm in your wallet.';
      return broadcastWalletRequest(signer,request,()=>{check();checkWallet(expected);});
    });
  }
  async function deploy(){
    const {factory,token,creator,launchBlock}=market;
    checkWallet(creator);
    if(await provider.getCode(address)!=='0x'){await refresh();return;}
    try{
      await recovery.submit(payoutLabels.deploy,{method:'deploy',args:[],target:payoutDeployer,value:'0'},async(account,check)=>{
        if(account!==creator)throw new UserMessage('Connect the launch creator’s wallet.');
        const signer=await signerFor(creator);
        const request=await prepareHolderDeployment(provider,factory,token,creator,launchBlock);
        check();checkWallet(creator);
        status.textContent='Confirm the payout contract deployment in your wallet.';
        return broadcastWalletRequest(signer,request,()=>{check();checkWallet(creator);});
      });
    }catch(error){
      // A competing CREATE2 deployment may already have created this exact sidecar.
      if(error.code==='ACTION_REJECTED' || await provider.getCode(address)==='0x')throw error;
      checkWallet(creator);status.textContent='Payout contract already deployed.';await refresh();
    }
  }
  function ownerAction(label,method,args) {
    return button(label,()=>run(()=>confirm(market.creator,pool,method,args())));
  }
  function editRate(body,active,source,rate) {
    const planned=Number(localStorage.getItem('wellspring.holder-intent.'+market.token.toLowerCase()));
    const suggested=!active && Number.isInteger(planned) && planned>0 && planned<=10000 ? planned : Number(rate);
    const field=amountInput(String(suggested/100));
    const form=node('form');
    if(source!==ZeroAddress) form.append(labelled('Share of routed creator fees (%)',field));
    const submit=node('button',active?'Save fee share':'Enable holder payouts');
    submit.className='creator-action';submit.type='submit';
    form.append(submit);
    form.onsubmit=event=>{
      event.preventDefault();
      run(async()=>{
        const bps=source===ZeroAddress?0n:parseUnits(field.value.trim(),2);
        if(bps<0n || bps>10000n) throw new UserMessage('Enter a percentage from 0 to 100.');
        await confirm(market.creator,pool,active?'setRate':'activate',[bps]);
      });
    };
    body.append(form);
  }
  function creatorFunding(body,source,rate,credit) {
    if(source!==ZeroAddress) {
      body.append(node('p','Choose how much of each creator-fee claim you route here goes to holders. The rest stays available to withdraw.'));
      editRate(body,true,source,rate);
      if(rate>0n) {
        const claimSource=new Contract(source,feeClaimAbi,provider);
        const route=button('Route creator fees',()=>run(async()=>{
          if(market.budgets) return confirm(market.creator,claimSource,'claim',[address]);
          const owed=await claimSource.owed(market.creator);
          if(!owed) {
            if(await claimSource.distribute.staticCall()<=0n) throw new UserMessage('There are no creator fees to route yet.');
            status.textContent='Trading fees are ready to distribute. Distribute them first, then route your creator share.';
            settle.hidden=false;
            return;
          }
          await confirm(market.creator,claimSource,'collect',[address,owed]);
        }));
        const settle=button('Distribute pending fees',()=>run(()=>confirm(market.creator,claimSource,'distribute',[])));
        settle.hidden=true;body.append(route,settle);
      }
    } else body.append(node('p','This launch has no separate creator fee share. Fund payouts directly from your wallet.'));
    if(credit>0n) body.append(ownerAction('Withdraw '+hype(credit),'withdrawCreator',()=>[market.creator]));
    const amount=amountInput('');
    const form=node('form');
    form.append(labelled('Add HYPE from your wallet',amount));
    const add=node('button','Fund this week');add.className='creator-action';form.append(add);
    form.onsubmit=event=>{
      event.preventDefault();
      run(async()=>{
        const value=parseEther(amount.value.trim());
        if(value<=0n) throw new UserMessage('Enter a positive HYPE amount.');
        await confirm(market.creator,pool,'sponsor',[],value);
      });
    };
    body.append(form);
  }

  async function weekDetail(target,week,epoch,activated,account,current,id) {
    if(week>=current) {target.append(node('p','This week closes '+date(week+weekSeconds)+' at 00:00 UTC.'));return;}
    if(epoch.rolled) {target.append(node('p','This week’s funding rolled forward.'));return;}
    if(!epoch.funded) {target.append(node('p','No HYPE was funded this week.'));return;}
    const published=epoch.root!==ZeroHash;
    const wasClaimed=published && account && await pool.claimed(week,account);
    if(id!==version) return;
    target.append(node('p',hype(epoch.funded)+' funded · '+hype(epoch.paid)+' claimed'));
    if(wasClaimed && !manage){target.append(node('strong','Claimed by your wallet'));return;}
    if(!manage && !published) {target.append(node('p','Awaiting publication by the creator.'));return;}
    if(manage && published) {target.append(node('p','Published. Eligible wallets can claim on the token page.'));return;}
    if(!account) {target.append(button('Sign in to check your payout',()=>run(async()=>{await signIn();await refresh();})));return;}

    const result=node('div');
    const calculate=button(manage?'Calculate week':'Check my payout',()=>run(async()=>{
      status.textContent='Checking transfers and time held on Elysium…';
      const distribution=await buildHolderDistribution({provider,token:market.token,vault:market.vault,
        launchBlock:market.launchBlock,sidecar:address,week,activationTime:Number(activated),funded:epoch.funded,chainId:network.chainId}).catch(error=>{
          if(error.message==='Waiting for the weekly close to reach a safe Elysium block.') throw new UserMessage(error.message);
          throw new UserMessage('Couldn’t verify the full weekly transfer history. Refresh and try again.');
        });
      if(id!==version || !element.isConnected) return;
      checkWallet(account);
      result.replaceChildren();
      if(manage) {
        if(distribution.totalWeight===0n) {
          result.append(node('p','No eligible wallet held tokens this week.'),ownerAction('Roll HYPE into this week','rollover',()=>[week]));
        } else {
          result.append(node('p',hype(epoch.funded)+' across '+distribution.entries.size.toLocaleString()+' wallets. Publishing fixes these payouts onchain.'),
            ownerAction('Publish payouts','publish',()=>[week,distribution.root]));
        }
      } else {
        if(distribution.root.toLowerCase()!==epoch.root.toLowerCase()) throw new UserMessage('The published distribution differs from the token history. This payout could not be verified.');
        const entry=distribution.entries.get(account.toLowerCase());
        if(entry?.amount>0n) {
          const destination=node('input');destination.type='text';destination.value=account;
          destination.autocomplete='off';destination.spellcheck=false;
          const claim=button('Claim holder payout',()=>run(async()=>{
            let to;
            try {to=getAddress(destination.value.trim());} catch {throw new UserMessage('Enter a valid Elysium payout address.');}
            if(to===ZeroAddress) throw new UserMessage('Enter a receiving wallet address.');
            await recovery.submit('Holder payout',{week:String(week),amount:String(entry.amount),to},async(expected,check)=>{
              if(expected!==account)throw new UserMessage('Check the payout for your current wallet.');
              const signer=await signerFor(expected),write=pool.connect(signer).claim;
              const args=[week,entry.amount,entry.proof,to];
              await write.staticCall(...args);
              check();checkWallet(account);
              status.textContent='Confirm the holder payout in your wallet.';
              return broadcastWalletCall(signer,write,args,()=>{check();checkWallet(account);});
            });
          }));
          result.append(node('strong',hype(entry.amount)+' claimable'),labelled('Send HYPE to',destination),claim);
        } else result.append(node('p','Your wallet earned no payout for this week.'));
      }
      status.textContent='';calculate.hidden=true;
    }));
    target.append(calculate,result);
  }

  async function refresh() {
    if(signal?.aborted)return;
    recovery.sync();
    const id=++version,account=signedAddress();
    controls.replaceChildren(node('p','Reading holder payouts…'));
    if(manage && account!==market.creator) {controls.replaceChildren(node('p','Connect the launch creator’s wallet.'));return;}
    try {
      const blockTag=Math.max(lastBlock,await provider.getBlockNumber());
      const code=await provider.getCode(address,blockTag);
      if(id!==version) return;
      const body=node('div');
      if(code==='0x') {
        body.append(node('p',manage?'Set up weekly HYPE payouts for wallets holding this token. The original trading fee and fee recipients stay fixed.':'The creator hasn’t enabled holder payouts for this token.'));
        if(manage) {
          body.append(node('p','First deploy the payout contract, then enable it with your creator wallet.'),button('Set up holder payouts',()=>run(deploy)));
        }
        controls.replaceChildren(body);return;
      }
      const opts={blockTag};
      const [active,rate,source,credit,currentRaw,countRaw]=await Promise.all([
        pool.activatedAt(opts),pool.rateBps(opts),pool.feeSource(opts),pool.creatorCredit(opts),pool.weekStart(opts),pool.fundedWeekCount(opts)
      ]);
      if(id!==version) return;
      if(!active) {
        body.append(node('p',manage ? (source===ZeroAddress ? 'This launch can fund holder payouts directly from your wallet. Activation starts measuring time held.' : 'Activation starts measuring time held. Choose a share of the creator fees you route here.') : 'The creator hasn’t enabled holder payouts for this token.'));
        if(manage) editRate(body,false,source,rate);
      } else {
        const current=Number(currentRaw),count=Number(countRaw);
        body.append(node('p','Wallets share weekly HYPE by the amount of tokens held and the time held. Each week closes Monday at 00:00 UTC. The creator publishes the distribution before holders can claim.'));
        const rules=node('div');
        rules.append(node('p','The calculation starts at activation and follows wallet balances through transfers. Tokens in the launch reserve, pool manager, vault and Wellspring staking contract are excluded. You can claim a past week after selling or transferring your tokens. Wellspring checks the published amounts against the transfer history before you claim.'));
        body.append(rules);
        const now=await pool.epochs(current,opts);
        body.append(node('strong',hype(now.funded)+' funded this week'));
        if(manage) creatorFunding(body,source,rate,credit);
        if(count) {
          const totalPages=Math.ceil(count/pageSize);
          offset=Math.min(offset,(totalPages-1)*pageSize);
          const length=Math.min(pageSize,count-offset);
          const weeks=await Promise.all(Array.from({length},(_,i)=>pool.fundedWeeks(count-1-offset-i,opts).then(Number)));
          if(!weeks.includes(selectedWeek)) selectedWeek=weeks.find(week=>week<current) ?? weeks[0];
          const select=node('select');
          for(const week of weeks) {
            const option=node('option',date(week));option.value=String(week);select.append(option);
          }
          select.value=String(selectedWeek);
          select.onchange=()=>{selectedWeek=Number(select.value);status.textContent='';refresh();};
          body.append(labelled('Week beginning (UTC)',select));
          if(totalPages>1) {
            const newer=button('Newer weeks',()=>{offset-=pageSize;refresh();});
            const older=button('Older weeks',()=>{offset+=pageSize;refresh();});
            newer.disabled=offset===0;older.disabled=offset+length>=count;body.append(newer,older);
          }
          const details=node('div'),epoch=await pool.epochs(selectedWeek,opts);
          await weekDetail(details,selectedWeek,epoch,active,account,current,id);
          body.append(details);
        } else body.append(node('p','No funded weeks yet.'));
      }
      if(manage && active) body.append(link('View holder payouts','/token/?address='+market.token+'&view=payouts'));
      body.append(link('Payout contract',explorer+'/address/'+address),button('Refresh payouts',()=>{status.textContent='';refresh();}));
      if(id===version) controls.replaceChildren(body);
    } catch {
      if(id===version) controls.replaceChildren(node('p','Couldn’t read holder payouts.'),button('Retry',refresh));
    }
  }
  if(manage && new URLSearchParams(location.search).get('payouts')===market.token.toLowerCase())element.open=true;
  if(manage){
    recovery.sync();
    signal?.addEventListener('abort',()=>{version++;busy=null;},{once:true});
    element.addEventListener('toggle',()=>{if(element.open && !busy)refresh();});
    sessionEvents.addEventListener('chainchange',()=>{recovery.sync();if(element.open)void refresh();},{signal});
  }
  return {element,refresh,sync:()=>recovery.sync()};
}

let tokenPanel;
export function configureHolderPayouts(market,open) {
  if(tokenPanel) return;
  tokenPanel=holderPayoutPanel(market);
  document.getElementById('payouts-view').replaceChildren(tokenPanel.element);
  const tab=document.getElementById('payouts-tab');tab.hidden=false;
  if(new URLSearchParams(location.search).get('view')==='payouts') open(tab);
}
export async function refreshHolderPayouts() {
  await ready;
  tokenPanel?.sync();
  if(tokenPanel && !document.getElementById('payouts-view').hidden) await tokenPanel.refresh();
}
for(const event of ['change','chainchange'])sessionEvents.addEventListener(event,refreshHolderPayouts);
