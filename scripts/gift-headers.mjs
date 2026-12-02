// Header suppliers may be untrusted. Authenticate every bloom and timestamp
// against the canonical close hash read independently by the archive.
import {encodeRlp,isHexString,keccak256,toBeHex,toQuantity} from 'ethers';

function integer(value) {
  if(value==null || value==='')throw Error('Missing consensus header integer.');
  const n=BigInt(value);
  return n===0n?'0x':toBeHex(n);
}
export function verifyHeader(b) {
  const encoded=[b.parentHash,b.sha3Uncles,b.miner,b.stateRoot,b.transactionsRoot,b.receiptsRoot,b.logsBloom,
    ...[b.difficulty,b.number,b.gasLimit,b.gasUsed,b.timestamp].map(integer),
    b.extraData,b.mixHash,toBeHex(BigInt(b.nonce),8)];
  const optional=[['baseFeePerGas',integer],['withdrawalsRoot',v=>v],['blobGasUsed',integer],['excessBlobGas',integer],
    ['parentBeaconBlockRoot',v=>v],['requestsHash',v=>v]];
  let missing=false;
  for(const [name,encode] of optional){
    if(b[name]==null){missing=true;continue;}
    if(missing)throw Error('Incomplete consensus header suffix.');
    encoded.push(encode(b[name]));
  }
  if(!isHexString(b.logsBloom,256) || keccak256(encodeRlp(encoded))!==b.hash?.toLowerCase())
    throw Error('Canonical header hash mismatch.');
  return b;
}
export function rpcHeaders(primary) {
  return async function* (lo,hi) {
    // Small batches also support a privately operated RPC mirror and local forks.
    for(let n=lo;n<=hi;n+=24){
      const headers=await Promise.all(Array.from({length:Math.min(24,hi-n+1)},(_,i)=>
        primary.send('eth_getBlockByNumber',[toQuantity(n+i),false])));
      yield headers;
    }
  };
}
