// A publisher compares its indexed Transfer stream with receipts from a separate archive.
import {createHash} from 'node:crypto';
import {getAddress,getBytes,isHexString,keccak256,toQuantity} from 'ethers';

import {rpcHeaders,verifyHeader} from './gift-headers.mjs';
const hash=value=>{if(!isHexString(value,32))throw Error('Invalid historical hash.');return value.toLowerCase();};
const index=value=>{
  if(value==null || !Number.isSafeInteger(Number(value)) || Number(value)<0)throw Error('Invalid historical index.');
  return Number(value);
};
const address=value=>getAddress(value).toLowerCase();

function bloomBits(term) {
  const bytes=getBytes(keccak256(term));
  return [0,2,4].map(i=>1n<<BigInt(((bytes[i]<<8)|bytes[i+1])&2047));
}

export function auditHistory(provider,headers) {
  const digest=createHash('sha256');
  let count=0,previous;
  const history={
    observe(log,time) {
      if(log.removed)throw Error('Removed transfer in payout history.');
      const tuple=[index(log.blockNumber),hash(log.blockHash),index(log.transactionIndex),hash(log.transactionHash),
        index(log.logIndex??log.index),address(log.address),log.topics.map(hash),log.data.toLowerCase(),time];
      digest.update(JSON.stringify(tuple)+'\n');
      count++;
    },
    finish(summary) {
      if(provider && (previous?.number!==summary.last || previous.hash!==summary.closeHash))
        throw Error('Historical receipt chain does not end at the payout anchor.');
      return {...summary,transfers:count,transferSha256:digest.digest('hex')};
    }
  };
  if(!provider)return history;
  history.receiptPages=async function* (token,[topic],lo,hi) {
    const required=[...bloomBits(token),...bloomBits(topic)];
    let expected=lo;
    const source=headers || rpcHeaders(provider);
    for await(const blocks of source(lo,hi)) {
      for(const block of blocks) {
        if(!block || index(block.number)!==expected++ || index(block.number)>hi || !isHexString(block.logsBloom,256))
          throw Error('Incomplete canonical block header.');
        if(headers)verifyHeader(block);
        if(previous && (hash(block.parentHash)!==previous.hash || index(block.number)!==previous.number+1))
          throw Error('Historical block ancestry changed.');
        previous={hash:hash(block.hash),number:index(block.number)};
      }
      // Bound concurrency even for a bulk page with thousands of headers.
      for(let offset=0;offset<blocks.length;offset+=24){
        const pages=await Promise.all(blocks.slice(offset,offset+24).map(async block=>{
          const bloom=BigInt(block.logsBloom);
          if(!required.every(bit=>(bloom&bit)!==0n))return [];
          // Never use a transaction list supplied by the bulk header source.
          const canonical=headers ? await provider.send('eth_getBlockByNumber',[toQuantity(block.number),false]) : block;
          if(!canonical || hash(canonical.hash)!==hash(block.hash) || !Array.isArray(canonical.transactions))
            throw Error('Archive block does not match authenticated header.');
          const result=[];
          let nextLog=0;
          for(let i=0;i<canonical.transactions.length;i+=8) {
            const txs=canonical.transactions.slice(i,i+8);
            const receipts=await Promise.all(txs.map(tx=>provider.send('eth_getTransactionReceipt',[hash(tx)])));
            for(const [j,r] of receipts.entries()) {
              const txHash=hash(txs[j]),txIndex=i+j;
              if(!r || hash(r.blockHash)!==hash(block.hash) || index(r.blockNumber)!==index(block.number) ||
                  hash(r.transactionHash)!==txHash || index(r.transactionIndex)!==txIndex || !Array.isArray(r.logs))
                throw Error('Missing or inconsistent canonical receipt.');
              for(const log of r.logs) {
                if(log.removed || hash(log.blockHash)!==hash(block.hash) || index(log.blockNumber)!==index(block.number) ||
                    hash(log.transactionHash)!==txHash || index(log.transactionIndex)!==txIndex || index(log.logIndex)!==nextLog++)
                  throw Error('Inconsistent canonical receipt log ordering.');
                if(address(log.address)===address(token) && log.topics[0]?.toLowerCase()===topic.toLowerCase())
                  result.push({...log,blockTimestamp:index(block.timestamp)});
              }
            }
          }
          return result;
        }));
        yield pages.flat();
      }
    }
    if(expected!==hi+1)throw Error('Incomplete canonical header range.');
  };
  return history;
}
