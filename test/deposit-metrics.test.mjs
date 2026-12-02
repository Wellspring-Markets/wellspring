import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swaps, modify } from '../website/tokens/pool-math.js';
import { Interface, parseEther, id, ZeroHash } from 'ethers';
import { depositMetrics } from '../website/token/deposit-metrics.js';
const vault = '0x0000000000000000000000000000000000000011';
const manager = '0x0000000000000000000000000000000000000022';
const poolId = id('example pool');
const market = {vault, manager, poolId};
const anchor = {blockHash:id('block'),transactionHash:id('transaction')};
const liquidityAdded = parseEther('1');
const cycle = {...anchor,index:14,args:{liquidityAdded}};
const receipt = {...anchor,logs:[
  {address:manager,logIndex:12,...swaps.encodeEventLog('Swap',[poolId,vault,-1,1,1n<<96n,parseEther('10000000'),0,0])},
  {address:manager,logIndex:13,...modify.encodeEventLog('ModifyLiquidity',[poolId,vault,-887200,887200,liquidityAdded,ZeroHash])}
]};

test('a deposit uses the final vault buy and gross principal', () => {
  const {hype, tokens, added, comparison} = depositMetrics(receipt, cycle, market);
  assert.equal(added, liquidityAdded);
  assert.equal(hype, liquidityAdded - 1n);
  assert.equal(tokens, liquidityAdded - 1n);
  assert.equal(comparison.amount, parseEther('10000'));
  assert(comparison.withDeposit > comparison.without);
});

test('rejects a replaced receipt or a deposit from a different pool', () => {
  assert.throws(() => depositMetrics({...receipt, blockHash:'0x00'}, cycle, market));
  assert.throws(() => depositMetrics(receipt, cycle, {...market,poolId:'0x00'}));
  assert.throws(() => depositMetrics(receipt, {...cycle,index:12}, market));
});

test('reduces the common sell size near the next tick boundary', () => {
  const abi = new Interface(['event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)']);
  const small = structuredClone(receipt);
  const swap = small.logs.filter(log=>log.topics[0]===abi.getEvent('Swap').topicHash).at(-1);
  const args = Array.from(abi.parseLog(swap).args);
  args[4] = 1n << 96n;
  args[5] = parseEther('100');
  args[6] = 0;
  swap.data = abi.encodeEventLog('Swap',args).data;
  const {comparison} = depositMetrics(small,cycle,market);
  assert(comparison.amount > 0n && comparison.amount < parseEther('2'));
  assert(comparison.withDeposit >= comparison.without);
});
