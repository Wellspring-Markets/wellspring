import {Contract, ZeroAddress} from 'ethers';
import {provider} from '../tokens/chain.js';
import abi from '../../sdk/CreatorLiquidityBudget.json';
import rewardBudgetAbi from '../../sdk/CreatorFeeBudget.json';
export {abi as budgetAbi,rewardBudgetAbi};

export async function readBudget(vault, blockTag, withRewards=false) {
  const strategy=new Contract(vault,['function creatorBudget() view returns(address)'],provider);
  let address;
  try {address=await strategy.creatorBudget({blockTag});}
  catch(error) {
    if(error.code==='CALL_EXCEPTION' && error.data==='0x') return null;
    throw error;
  }
  if(address===ZeroAddress) return null;
  const budget=new Contract(address,abi,provider);
  const [rate,cap,spent,queued,claimable,lastBlock]=await budget.snapshot.staticCall({blockTag});
  const rewardRate=withRewards?await new Contract(address,rewardBudgetAbi,provider).rewardBps({blockTag}):null;
  return {address,rewardRate,rate,cap,spent,queued,claimable,lastBlock:Number(lastBlock)};
}
