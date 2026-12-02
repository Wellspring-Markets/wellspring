import {formatEther,Interface} from 'ethers';
import {readBudget,budgetAbi} from '../app/liquidity-budget.js';
import {provider} from '../tokens/chain.js';
import {readLogs} from '../tokens/pool.js';

const panel=document.getElementById('liquidity-budget');
const status=document.getElementById('budget-status');
const facts=document.getElementById('budget-facts');
const receipt=document.getElementById('budget-receipt');
const explorer=document.getElementById('budget-contract');
const topic=new Interface(budgetAbi).getEvent('LiquidityFunded').topicHash;
let market,reading=false;
const amount=value=>Number(formatEther(value)).toLocaleString(undefined,{maximumSignificantDigits:6})+' HYPE';

export function budgetMarket(vault,supported) {
  if(!supported) return;
  market={vault};panel.hidden=false;
  refreshBudget();
}
export async function refreshBudget() {
  if(!market || reading || document.hidden || document.getElementById('vault-view').hidden)return;
  reading=true;
  try {
    const block=await provider.getBlockNumber();
    const b=await readBudget(market.vault,block);
    if(!b) {panel.hidden=true;market=null;return;}
    explorer.href='https://elysium.kinetiq.xyz/address/'+b.address;explorer.hidden=false;
    const state=!b.cap?'No budget set':b.cap===b.spent?'Cap reached':!b.rate?'Paused':Number(b.rate)/100+'% of creator fees';
    status.textContent=state+' · Elysium block '+block.toLocaleString();
    for(const [id,value] of [['contributed',b.spent],['cap',b.cap],['remaining',b.cap-b.spent],['queued',b.queued]]) {
      document.getElementById('budget-'+id).textContent=amount(value);
    }
    facts.hidden=!b.cap && !b.spent;
    if(!b.spent) {receipt.hidden=true;return;}
    const logs=await readLogs(b.address,[topic],b.lastBlock,b.lastBlock);
    const last=logs.at(-1);
    receipt.hidden=!last;
    if(last) receipt.href='https://elysium.kinetiq.xyz/tx/'+last.transactionHash;
  } catch {status.textContent='Budget data unavailable. Retrying…';facts.hidden=true;receipt.hidden=true;}
  finally {reading=false;}
}
document.addEventListener('visibilitychange',refreshBudget);
setInterval(refreshBudget,30000);
