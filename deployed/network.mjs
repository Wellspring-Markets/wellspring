import {getCreateAddress,toQuantity,keccak256} from 'ethers';

export async function rpc(url, method, params) {
  for(let i=0;i<4;i++){
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(20000)});
      const {result}=await response.json();
      if(response.ok && result!=null)return result;
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,900*(i+1)));
  }
  throw Error('RPC unavailable for '+method);
}

export async function deployment(url,pin){
  const height=toQuantity(pin.block);
  const block=await rpc(url,'eth_getBlockByNumber',[height,true]);
  if(block.hash!==pin.blockHash)throw Error('Block hash mismatch');
  const tx=block.transactions.find(t=>t.to===null &&
    getCreateAddress({from:t.from,nonce:t.nonce}).toLowerCase()===pin.factory.toLowerCase());
  if(!tx)throw Error('Missing creation transaction');
  const receipt=await rpc(url,'eth_getTransactionReceipt',[tx.hash]);
  if(receipt.blockHash!==pin.blockHash || receipt.status!=='0x1' ||
     receipt.contractAddress?.toLowerCase()!==pin.factory.toLowerCase())throw Error('Receipt mismatch');
  const runtime=await rpc(url,'eth_getCode',[pin.factory,height]);
  if(keccak256(runtime)!==pin.runtimeHash)throw Error('Runtime hash mismatch');
  return {tx,runtime};
}
