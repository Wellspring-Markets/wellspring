import { AbiCoder, Interface, keccak256, toQuantity } from 'ethers';
import { provider } from './chain.js';

export const poolManager = new Interface(['function extsload(bytes32) view returns(bytes32)']);
export function priceSlot(poolId) {
  return keccak256(AbiCoder.defaultAbiCoder().encode(['bytes32','uint256'],[poolId,6]));
}
export { hypePrice, hypeVolume, swaps, positionBalances } from './pool-math.js';

export async function readLogs(address, topics, from, to, requestLimit=Infinity) {
  let requests = 0;
  const read = async (start,end) => {
    for (let attempt=0;;attempt++) {
      if (++requests > requestLimit) throw Error('Log scan request limit reached');
      try {
        return await provider.send('eth_getLogs',[{address,topics,fromBlock:toQuantity(start),toBlock:toQuantity(end)}]);
      } catch (error) {
        const message = error.error?.message || error.message;
        if (start < end && /block range|too many (results|logs)|response size|range.*limit|limit.*block/i.test(message)) {
          const mid = Math.floor((start+end)/2);
          return (await read(start,mid)).concat(await read(mid+1,end));
        }
        if (attempt>=2) throw error;
        await new Promise(done=>setTimeout(done,1000*(attempt+1)));
      }
    }
  };
  return (await read(from,to)).filter(log=>!log.removed);
}
