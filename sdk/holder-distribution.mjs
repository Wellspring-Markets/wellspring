// Reconstruct a closed week's allocation from the original token's Transfer events.
// All money, balances and token-seconds stay in integer units.
import {AbiCoder, Contract, Interface, ZeroAddress, ZeroHash, concat, getAddress, id, keccak256, toQuantity} from 'ethers';
import {weeklyHolderWeights} from './holder-weights.mjs';

const WEEK = 604800;
const transfer = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const abi = AbiCoder.defaultAbiCoder();
const key = address => getAddress(address).toLowerCase();
const order = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const hashPair = (a,b) => keccak256(concat(a < b ? [a,b] : [b,a]));

export function holderTree(weights, funded, chainId, sidecar, week) {
  const rows = [...weights].filter(([,weight]) => weight > 0n)
    .sort(([a],[b]) => order(a,b));
  const totalWeight = rows.reduce((sum,[,weight]) => sum + weight,0n);
  const entries = new Map();
  if (!totalWeight || !funded) return {root:ZeroHash,totalWeight,entries};

  // Largest remainder assigns every wei, with address order breaking exact ties.
  const shares = rows.map(([account,weight]) => ({
    account, amount: funded * weight / totalWeight, remainder: funded * weight % totalWeight
  }));
  let dust = funded - shares.reduce((sum,row) => sum+row.amount,0n);
  for (const row of [...shares].sort((a,b) => order(b.remainder,a.remainder) || order(a.account,b.account))) {
    if (!dust) break;
    row.amount++;
    dust--;
  }
  const paid = shares.filter(row => row.amount > 0n);
  const layers = [paid.map(({account,amount}) => keccak256(keccak256(abi.encode(
    ['uint256','address','uint256','address','uint256'], [chainId,sidecar,week,account,amount]
  ))))];
  while (layers.at(-1).length > 1) {
    const lower = layers.at(-1), upper = [];
    for (let i=0; i<lower.length; i+=2)
      upper.push(i+1 < lower.length ? hashPair(lower[i],lower[i+1]) : lower[i]);
    layers.push(upper);
  }
  paid.forEach(({account,amount},index) => entries.set(account,{
    amount,
    get proof() {
      let i=index;
      const siblings=[];
      for (const nodes of layers.slice(0,-1)) {
        const j = i%2 ? i-1 : i+1;
        if (j<nodes.length) siblings.push(nodes[j]);
        i=Math.floor(i/2);
      }
      return siblings;
    }
  }));
  return {root:layers.at(-1)[0],totalWeight,entries};
}

async function firstBlockAt(provider, from, to, time) {
  while (from < to) {
    const mid=Math.floor((from+to)/2);
    const block=await provider.getBlock(mid);
    if (!block) throw Error('Historical block unavailable.');
    if (block.timestamp < time) from=mid+1;
    else to=mid;
  }
  return from;
}

async function optionalAddress(contract,method,options) {
  try { return await contract[method](options); }
  catch (error) {
    if (error.code === 'CALL_EXCEPTION' && (error.data == null || error.data === '0x')) return ZeroAddress;
    throw error;
  }
}

async function exclusionSet(provider,token,vault,sidecar,blockTag) {
  const strategy=new Contract(vault,[
    'function token() view returns(address)','function reserve() view returns(address)',
    'function manager() view returns(address)','function hook() view returns(address)',
    'function launcher() view returns(address)','function creatorBudget() view returns(address)'
  ],provider);
  const opts={blockTag};
  const [asset,reserve,manager,hook,launcher,budget]=await Promise.all([
    strategy.token(opts),strategy.reserve(opts),strategy.manager(opts),strategy.hook(opts),
    strategy.launcher(opts),optionalAddress(strategy,'creatorBudget',opts)
  ]);
  if (key(asset)!==key(token)) throw Error('Launch token and vault do not match.');
  let staking=ZeroAddress;
  if (budget!==ZeroAddress) {
    staking=await optionalAddress(new Contract(budget,['function staking() view returns(address)'],provider),'staking',opts);
  }
  return new Set([ZeroAddress,'0x000000000000000000000000000000000000dead',token,vault,sidecar,
    reserve,manager,hook,launcher,budget,staking].map(key));
}

export async function buildHolderDistribution({provider,readLogs,token,vault,launchBlock,sidecar,week,activationTime,funded,chainId,history}) {
  week=Number(week);
  const end=week+WEEK, start=Math.max(week,Number(activationTime));
  if (!Number.isSafeInteger(week) || (week-345600)%WEEK!==0 || !Number.isSafeInteger(start) || start>=end)
    throw Error('Invalid or inactive payout week.');
  funded=BigInt(funded);
  if (funded<0n) throw Error('Invalid funding amount.');
  const [safe,network]=await Promise.all([provider.getBlock('safe'),provider.getNetwork()]);
  if (network.chainId!==BigInt(chainId)) throw Error('Payout network changed.');
  if (!safe || safe.timestamp<end) throw Error('Waiting for the weekly close to reach a safe Elysium block.');
  const from=Number(launchBlock);
  if (!Number.isSafeInteger(from) || from<0 || from>safe.number) throw Error('Invalid launch block.');
  const [begin,stop]=await Promise.all([
    firstBlockAt(provider,from,safe.number,start),firstBlockAt(provider,from,safe.number,end)
  ]);
  const last=stop-1;
  if (last<from) throw Error('The launch did not exist in this week.');
  const [anchor,excluded]=await Promise.all([provider.getBlock(last),exclusionSet(provider,token,vault,sidecar,last)]);
  if (!anchor) throw Error('Payout history unavailable.');
  const ledger=weeklyHolderWeights({start,end,excluded});
  const topics=[id('Transfer(address,address,uint256)')];
  const read=readLogs || ((address,topics,lo,hi)=>provider.send('eth_getLogs',[
    {address,topics,fromBlock:toQuantity(lo),toBlock:toQuantity(hi)}
  ]));
  async function* pages(lo,hi) {
    if (history?.receiptPages) { yield* history.receiptPages(token,topics,lo,hi); return; }
    let logs;
    for (let attempt=0;;attempt++) {
      try {
        logs=await read(token,topics,lo,hi);
        break;
      } catch (error) {
        const message=error.error?.message || error.info?.error?.message || error.message || '';
        if (/rate.?limit|too many requests|\b429\b/i.test(message)) {
          if (attempt>=2) throw error;
          await new Promise(resolve=>setTimeout(resolve,500*2**attempt));
          continue;
        }
        if (!/block range|too many (results|logs)|result.*limit|limit.*(blocks|results|logs)|response.*(size|large)|range.*(limit|wide|exceed)/i.test(message)) throw error;
        break;
      }
    }
    // Providers may cap a successful response at a round number.
    if (!logs || logs.length>=1000) {
      if (lo===hi) {
        const block=await provider.getBlock(lo);
        if (!block) throw Error('Transfer block unavailable.');
        const full=[];
        for (let i=0;i<block.transactions.length;i+=12) {
          const receipts=await Promise.all(block.transactions.slice(i,i+12).map(tx=>provider.getTransactionReceipt(tx)));
          for (const receipt of receipts) {
            if (receipt?.blockHash!==block.hash) throw Error('Transfer receipt changed. Refresh and retry.');
            full.push(...receipt.logs.filter(log=>key(log.address)===key(token) && log.topics[0]===topics[0]));
          }
        }
        yield full;
        return;
      }
      const mid=Math.floor((lo+hi)/2);
      yield* pages(lo,mid); yield* pages(mid+1,hi);
    } else yield logs;
  }
  const blockIndex=log=>Number(log.logIndex ?? log.index);
  for (let lo=from;lo<=last;lo+=100000) {
    for await (const logs of pages(lo,Math.min(lo+99999,last))) {
      logs.sort((a,b)=>Number(a.blockNumber)-Number(b.blockNumber) || blockIndex(a)-blockIndex(b));
      const times=new Map();
      const needTimes=[...new Set(logs.filter(l=>Number(l.blockNumber)>=begin && l.blockTimestamp==null).map(l=>l.blockHash))];
      for (let i=0;i<needTimes.length;i+=12) {
        await Promise.all(needTimes.slice(i,i+12).map(async hash=>{
          const block=await provider.getBlock(hash);
          if (!block) throw Error('Transfer block unavailable.');
          times.set(hash,block.timestamp);
        }));
      }
      let prior;
      for (const log of logs) {
        const n=Number(log.blockNumber), position=n+':'+blockIndex(log);
        if (log.removed || key(log.address)!==key(token) || position===prior) throw Error('Inconsistent transfer history.');
        prior=position;
        const time=n<begin ? start : Number(log.blockTimestamp ?? times.get(log.blockHash));
        ledger.transfer(transfer.parseLog(log).args,time);
        history?.observe(log,time);
      }
    }
  }
  const asset=new Contract(token,['function totalSupply() view returns(uint256)'],provider);
  const [supply,canonical]=await Promise.all([asset.totalSupply({blockTag:last}),provider.getBlock(last)]);
  if (canonical?.hash!==anchor.hash)
    throw Error('Could not verify the weekly token history. Refresh and retry.');
  const tree=holderTree(ledger.finish(supply),funded,chainId,sidecar,week);
  if (history) tree.history = history.finish({first:from,begin,last,closeHash:anchor.hash,excluded:[...excluded].sort()});
  return tree;
}
