import { ZeroHash } from 'ethers';
import { positionBalances, swaps, modify } from '../tokens/pool-math.js';

const swapTopic = swaps.getEvent('Swap').topicHash;
const modifyTopic = modify.getEvent('ModifyLiquidity').topicHash;
const Q96 = 1n << 96n;
const exampleSell = 10_000n * 10n ** 18n;

// Bound the sell to the current 200-tick interval (enforced in WellspringVault.bind).
// At an even tick, sqrt(price) = 1.0001^(tick/2). Round the bound down and
// leave a margin for v4's fixed-point tick rounding. No tick crossings are modeled.
function safeUpperPrice(tick) {
  const upper = Math.min((Math.floor(Number(tick) / 200) + 1) * 200, 887200);
  const scale = 1n << 256n;
  let exponent = Math.abs(upper / 2);
  let base = upper < 0 ? scale * 10000n / 10001n : scale * 10001n / 10000n;
  let result = scale;
  while (exponent) {
    if (exponent % 2) result = result * base / scale;
    base = base * base / scale;
    exponent = Math.floor(exponent / 2);
  }
  return (result * Q96 / scale) * 999999999999n / 1000000000000n;
}

function grossHype(amount, liquidity, sqrt) {
  const end = sqrt + amount * Q96 / liquidity;
  return liquidity * Q96 * (end - sqrt) / end / sqrt;
}

export function depositMetrics(receipt, cycle, {manager, poolId, vault}) {
  if (receipt?.blockHash !== cycle.blockHash || receipt.transactionHash !== cycle.transactionHash) throw Error('Cycle receipt changed');
  let swap, deposit;
  for (const log of receipt.logs) {
    if (Number(log.logIndex) >= Number(cycle.index)) break;
    if (log.address.toLowerCase() !== manager.toLowerCase() || log.topics[1] !== poolId) continue;
    if (log.topics[0] === swapTopic) {
      swap = swaps.parseLog(log).args;
      deposit = null;
    } else if (log.topics[0] === modifyTopic) {
      const change = modify.parseLog(log).args;
      if (swap && swap.sender.toLowerCase() === vault.toLowerCase() && swap.amount0 < 0n &&
          change.sender.toLowerCase() === vault.toLowerCase() && change.salt === ZeroHash &&
          change.tickLower === -887200n && change.tickUpper === 887200n &&
          change.liquidityDelta === cycle.args.liquidityAdded) deposit = swap;
      else deposit = null;
      swap = null;
    }
  }
  if (!deposit) throw Error('Missing pre-deposit pool state');
  const {sqrtPriceX96: sqrt, liquidity, tick} = deposit;
  const added = cycle.args.liquidityAdded;
  const [hype, tokens] = positionBalances(added, sqrt);
  const result = {hype, tokens, added, comparison:null};
  if (!liquidity || tick < -887200n || tick >= 887200n) return result;
  const capacity = (safeUpperPrice(tick) - sqrt) * liquidity / Q96;
  const amount = capacity < exampleSell ? capacity : exampleSell;
  if (amount <= 0n) return result;
  const without = grossHype(amount, liquidity, sqrt);
  const withDeposit = grossHype(amount, liquidity + added, sqrt);
  if (without > 0n) result.comparison = {amount, without, withDeposit};
  return result;
}
