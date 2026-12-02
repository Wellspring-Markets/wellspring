import network from '../../sdk/network.json';

// Return the hash from eth_sendTransaction itself. A wallet can switch networks
// or stop indexing between broadcasting and ethers' usual transaction lookup.
export async function broadcastWalletRequest(signer,request,check){
  const tx={...request,chainId:network.chainId};
  tx.gasLimit=await signer.estimateGas(tx);
  check();
  return signer.sendUncheckedTransaction(tx);
}

export async function broadcastWalletCall(signer,method,args,check){
  return broadcastWalletRequest(signer,await method.populateTransaction(...args),check);
}

// Only a transaction indexed by the fixed chain reader can identify its nonce.
export async function identifyBroadcast(provider,tracker,action,chainId,destination){
  if(action.nonce!==null || !destination)return action;
  const tx=await provider.getTransaction(action.hash).catch(()=>null);
  if(tx?.hash?.toLowerCase()===action.hash.toLowerCase() && tx.from?.toLowerCase()===action.sender.toLowerCase() &&
    tx.chainId===BigInt(chainId) && tx.to?.toLowerCase()===destination.toLowerCase()){
    return tracker.recordNonce(action,tx.nonce);
  }
  return action;
}
