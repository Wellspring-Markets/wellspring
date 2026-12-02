import {UserMessage, displayMessage} from '/app/user-message.js';
import {Contract,formatEther} from 'ethers';
import {signedAddress,ready,sessionEvents,walletChainId,refreshWalletChain} from '/app/session.js';
import network from '../../sdk/network.json';
import {broadcastWalletCall} from '../app/wallet-broadcast.js';
import {walletContext} from '../app/wallet-context.js';
import {provider,deployments} from '../tokens/chain.js';
import {launchesBy,creatorFees,vaultStats,fees} from './data.js';

import {readBudget} from '../app/liquidity-budget.js';
import {budgetPanel} from './budget.js';
import {creatorAction} from './creator-action.js';
import {chamberSnapshot} from '../app/chamber-discovery.js';
import {resolveChamberFunding} from '../edition/funding.js';
import {holderPayoutPanel} from '../app/holder-payouts.js';

const el = id=>document.getElementById(id);
const short = address=>address.slice(0,6)+'…'+address.slice(-4);
const number = amount=>Number(formatEther(amount)).toLocaleString(undefined,{maximumSignificantDigits:6});
const node = (tag,text,cls)=>{
  const element = document.createElement(tag);
  if (text!=null) element.textContent=text;
  if (cls) element.className=cls;
  return element;
};
let page;
const confirmedBlocks=new Map();
function state(title,note='') {
  el('account-state').hidden=!title;
  el('state-title').textContent=title;
  el('state-note').textContent=note;
}
function renderStats(item,stats) {
  const card=node('article',null,'creator-token');
  const title=node('h2'), link=node('a',stats?.name || short(item.address));
  link.href='/token/?address='+item.address.toLowerCase();
  title.append(link);
  card.append(title,node('p',(stats?.symbol || 'Token')+' / HYPE', 'ticker'));
  const list=node('dl');
  const locked=stats?.principal;
  for (const [label,value] of [
    ['Reserve held',stats?.held!=null ? number(stats.held)+' '+(stats.symbol || 'tokens') : 'Unavailable'],
    ['Locked liquidity',locked ? number(locked[0])+' HYPE + '+number(locked[1])+' '+(stats.symbol || 'tokens') : 'Unavailable'],
    ['Vault cycles',stats?.cycles?.toLocaleString() ?? 'Unavailable']
  ]) {
    const row=node('div');row.append(node('dt',label),node('dd',value));list.append(row);
  }
  card.append(list);return card;
}

function feePanel(item,fee,account,signal) {
  const panel=node('div',null,'creator-fee');
  const heading=fee?.mode==='combined'?'Creator and treasury fees':fee?.mode==='treasury'?'Treasury fees':'Creator fees';
  panel.append(node('h3',heading));
  if (fee?.owed==null) {
    const text=fee?.mode==='vault'?'This launch routes its creator fees to the vault.':
      fee?.mode==='none'?'This launch has no creator payout.':'Fee balance unavailable. Refresh to try again.';
    panel.append(node('p',text));return panel;
  }
  panel.append(node('strong',formatEther(fee.owed)+' HYPE claimable'));
  panel.append(node('p',fee.mode==='combined'?'This wallet receives both shares in one payout.':
    fee.mode==='treasury'?'This wallet receives the treasury share.':'Your balance updates when trading fees are distributed.'));
  const button=node('button','Claim HYPE','creator-action'),actions=node('div');
  button.hidden=fee.owed===0n;
  actions.append(button);panel.append(actions);
  const claim=creatorAction({operation:'splitter-claim',contract:fee.splitter,account,label:'Claim',actions,container:panel,
    signal,refresh:load,legacyKey:'wellspring.claim.'+account+'.'+fee.splitter});
  button.onclick=async()=>{
    try {
      await claim.submit(async checkWallet=>{
        const {provider:wallet,account:signerAccount}=await walletContext();
        checkWallet();
        if(signerAccount!==account)throw new UserMessage('Wallet changed. Refresh your launches.');
        const current=await creatorFees(item,account,await provider.getBlockNumber());
        if(current.splitter!==fee.splitter || !current.owed)throw new UserMessage('The balance changed. Refresh your launches.');
        const signer=await wallet.getSigner(account);
        const contract=new Contract(current.splitter,fees,signer);
        const amount=current.owed<fee.owed?current.owed:fee.owed;
        await contract.collect.staticCall(account,amount);
        checkWallet();
        return broadcastWalletCall(signer,contract.collect,[account,amount],checkWallet);
      });
    } catch(error){
      claim.status.textContent=error.code==='ACTION_REJECTED'?'Claim cancelled.':displayMessage(error,'Could not check the claim. Refresh your balance and try again.');
    }
  };
  return panel;
}

async function load(minBlock=0) {
  page?.abort();
  page=new AbortController();
  const {signal}=page,account=signedAddress();
  const active=()=>!signal.aborted && signedAddress()===account;
  el('launches').replaceChildren();el('snapshot').textContent='';
  el('first-launch').hidden=true;el('connect').hidden=Boolean(account);
  el('reload').hidden=!account;el('reload').disabled=true;
  const wrongChain=account && walletChainId()!==BigInt(network.chainId);
  el('connect').textContent=wrongChain?'Switch to Elysium':'Sign in';
  if(wrongChain){
    el('connect').hidden=false;el('reload').hidden=true;
    state('Connect to Elysium to manage your launches');return;
  }
  if (!account) {state('Sign in to view your launches','Use the wallet you launched your tokens with.');return;}
  state('Looking up your launches…');
  try {
    const floor=Math.max(confirmedBlocks.get(account)??0,Number.isSafeInteger(minBlock)?minBlock:0);
    confirmedBlocks.set(account,floor);
    const block=Math.max(await provider.getBlockNumber(),floor);
    const items=await launchesBy(account,block);
    if (!active()) return;
    state(items.length?'':'No launches yet',items.length?'':'Tokens launched with this wallet will appear here.');
    el('first-launch').hidden=Boolean(items.length);
    for (let i=0;i<items.length;i+=6) {
      const cards=await Promise.all(items.slice(i,i+6).map(async item=>{
        const [stats,fee,budget]=await Promise.all([vaultStats(item,block).catch(()=>null),creatorFees(item,account,block).catch(()=>null),
          item.budgets?readBudget(item.vaultAddress,block,item.staking).catch(()=>undefined):null]);
        const card=renderStats(item,stats);
        if(budget){
          async function getFunding(blockTag){
            if(!item.staking)return null;
            const binding=await chamberSnapshot(provider,deployments,item.address,blockTag).newest();
            return binding?resolveChamberFunding(provider,binding,item.address,blockTag):null;
          }
          const funding=await getFunding(block).catch(()=>undefined);
          card.append(budgetPanel(budget,account,load,funding,async()=>{
            const blockTag=await provider.getBlockNumber();
            const [current,funding]=await Promise.all([readBudget(item.vaultAddress,blockTag,item.staking),getFunding(blockTag)]);
            return {current,funding};
          },signal));
        }
        if(budget===null || fee?.mode==='treasury') card.append(feePanel(item,fee,account,signal));
        if(budget===undefined) card.append(node('p','Liquidity budget unavailable. Refresh to retry.'));
        else if(!budget) card.append(node('p','This launch has no creator liquidity budget.'));
        card.append(holderPayoutPanel({factory:item.factory,token:item.address,vault:item.vaultAddress,
          creator:account,launchBlock:item.block,budgets:item.budgets},true,signal).element);
        return card;
      }));
      if (!active()) return;
      el('launches').append(...cards);
    }
    el('snapshot').textContent=short(account)+' · Elysium block '+block.toLocaleString();
  } catch {if (active()) state('Couldn’t read your launches','Refresh to try Elysium again.');}
  finally {if (active()) el('reload').disabled=false;}
}
el('connect').onclick=async()=>{
  if(!signedAddress()){document.querySelector('.sign-in').click();return;}
  try{await walletContext();await refreshWalletChain();}
  catch{state('Switch your wallet to Elysium to manage your launches.');}
};
el('reload').onclick=load;
await ready;
for(const event of ['change','chainchange'])sessionEvents.addEventListener(event,load);
load();
