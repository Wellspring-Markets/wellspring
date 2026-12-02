import { AbiCoder, Contract, keccak256 } from 'ethers';
import {vaultExecution} from './vault-discovery.mjs';
const Q96 = 1n << 96n;
const UINT160 = (1n << 160n) - 1n;
const coder = AbiCoder.defaultAbiCoder();

// v4 StateLibrary: slot0 is the first word of Pool.State in PoolManager._pools (slot 6).
export async function planCycle(vault, lens, provider, {minClaim, anchorBlock, execution=vaultExecution(vault)}) {
  const head=await provider.getBlock('latest');
  const at={blockTag:head.number};
  const id = await vault.poolId();
  const hook = await vault.hook();
  const {split:isSplit,execute} = execution;
  const claimed = isSplit ? await vault.distributeFees.staticCall(at) : await lens.creatorClaimable(hook, id,at);
  if (!claimed || claimed < minClaim) return null;
  const manager = new Contract(await vault.manager(), ['function extsload(bytes32) view returns(bytes32)'], provider);
  const slot = keccak256(coder.encode(['bytes32','uint256'], [id, 6]));
  const [current, historical] = await Promise.all([
    manager.extsload(slot,at), manager.extsload(slot, {blockTag: anchorBlock})
  ]);
  const price = BigInt(current) & UINT160;
  const anchor = BigInt(historical) & UINT160;
  if (!anchor || price * 100n < anchor * 99n || price * 100n > anchor * 101n) return null;
  const token = new Contract(await vault.token(), ['function balanceOf(address) view returns(uint256)'], provider);
  const [nativeCarry, tokenCarry] = await Promise.all([provider.getBalance(vault.target,head.number), token.balanceOf(vault.target,at)]);
  const plan = {
    sequence: await vault.sequence(at), liquidity: 1n, minClaim: claimed, minBuy: 1n,
    minRefill: 0n, priceLimit: price * 99n / 100n,
    deadline: head.timestamp + 90
  };
  const [refill, bought, refillCost] = await execute.staticCall(plan,at);
  const remaining = claimed - refillCost;
  const extra = vault.interface.hasFunction('previewExtra') ? await vault.previewExtra.staticCall(remaining,at) : 0n;
  const paired = remaining + extra;
  const fromNative = (nativeCarry + paired - paired / 2n) * price / Q96;
  const fromTokens = (tokenCarry + bought) * Q96 / price;
  plan.liquidity = (fromNative < fromTokens ? fromNative : fromTokens) * 99n / 100n;
  if (!plan.liquidity) return null;
  plan.minBuy = bought * 99n / 100n || 1n;
  plan.minRefill = refill * 99n / 100n;
  await execute.staticCall(plan,at);
  return plan;
}
