import {AbiCoder,Contract,ZeroAddress,keccak256} from 'ethers';
import {montra,resolveMontra} from '../../sdk/index.mjs';
import {provider,vault} from '../tokens/chain.js';

const keyType='tuple(address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks)';
const routerAbi=[...montra.LaunchRouter,
  'function quoteExactIn('+keyType+' key,bool zeroForOne,uint128 amountIn) returns(uint256)',
  'function poolManager() view returns(address)'];
export const tokenAbi=[
  'function balanceOf(address) view returns(uint256)',
  'function allowance(address,address) view returns(uint256)',
  'function approve(address,uint256) returns(bool)'
];
export const maxInput=(1n<<128n)-1n;

export async function tradeRoute({address,vaultAddress,manager,poolId}) {
  const [contracts,hookAddress]=await Promise.all([
    resolveMontra(provider),new Contract(vaultAddress,vault,provider).hook()
  ]);
  const router=new Contract(contracts.ROUTER,routerAbi,provider);
  const hook=new Contract(hookAddress,montra.LaunchHook,provider);
  const [result,routerManager]=await Promise.all([hook.poolKey(poolId),router.poolManager()]);
  const key=result.toArray();
  const id=keccak256(AbiCoder.defaultAbiCoder().encode([keyType],[key]));
  if (key[0]!==ZeroAddress || key[1]!==address || key[4]!==hookAddress ||
      poolId!==id || manager!==routerManager || manager!==contracts.POOL_MANAGER) {
    throw Error('The router and vault do not match this market.');
  }
  return {router,key};
}

export async function quoteTrade(route,buy,amount,bps) {
  const out=await route.router.quoteExactIn.staticCall(route.key,buy,amount);
  const minimum=out*(10000n-bps)/10000n;
  if (!minimum || minimum>maxInput) throw Error('Choose a different amount.');
  return {out,minimum,at:Date.now()};
}

export async function funds(address,account,route,buy) {
  if (buy) return {balance:await provider.getBalance(account)};
  const token=new Contract(address,tokenAbi,provider);
  const [balance,allowance]=await Promise.all([token.balanceOf(account),token.allowance(account,route.router.target)]);
  return {balance,allowance};
}
