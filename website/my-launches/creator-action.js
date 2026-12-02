import {signedAddress,walletChainId} from '/app/session.js';
import {UserMessage} from '/app/user-message.js';
import network from '../../sdk/network.json';
import {provider} from '../tokens/chain.js';
import {identifyBroadcast} from '../app/wallet-broadcast.js';
import {transactionActions,actionRecovery} from '../app/chamber-action.js';

const explorer='https://elysium.kinetiq.xyz';
const signing=new Set();
const settled=new Map();

export function creatorAction({operation,contract,account,label,actions,container,signal,refresh,legacyKey}) {
  const tracker=transactionActions(network.chainId,contract,account,operation,{unknownNonce:true});
  const walletRequest=[network.chainId,contract.toLowerCase(),account.toLowerCase()].join('.');
  const status=document.createElement('p'), receiptLine=document.createElement('p'), controls=document.createElement('div');
  status.setAttribute('role','status');
  controls.hidden=true;
  container.append(status,receiptLine,controls);
  function current(){
    return !signal.aborted && signedAddress()===account && walletChainId()===BigInt(network.chainId);
  }
  function checkWallet(){
    if(!current())throw new UserMessage('Wallet or launch view changed. Check your launches again.');
  }
  // Older splitter claims stored only their hash. Without a submitted nonce
  // replacement cannot be inferred. Keep checking the original receipt.
  if(legacyKey){
    try {
      const hash=sessionStorage.getItem(legacyKey);
      if(/^0x[0-9a-f]{64}$/i.test(hash??'') && !tracker.pending())
        tracker.record({hash,nonce:null},label);
      if(tracker.pending()?.hash===hash && tracker.savedInTab())sessionStorage.removeItem(legacyKey);
    } catch { /* In-memory tracking is still available when storage is unavailable. */ }
  }
  const recovery=actionRecovery({controls,actions,status,receiptLine,provider,tracker,signal,explorer,
    identify:action=>identifyBroadcast(provider,tracker,action,network.chainId,contract),
    receiptDetails(receipt){
      if(receipt.to?.toLowerCase()!==contract.toLowerCase())throw Error('Unexpected transaction destination.');
    },
    async refresh(_,receipt,{state,action,message}){
      if(!current())return;
      if(legacyKey){
        try { if(sessionStorage.getItem(legacyKey)===action.hash)sessionStorage.removeItem(legacyKey); } catch {}
      }
      settled.set(tracker.key,{action,message});
      if(state!=='stopped')await refresh(receipt?.blockNumber ?? 0);
    }
  });
  const pending=tracker.pending(),previous=settled.get(tracker.key);
  if(pending)recovery.track(pending);
  else if(previous){
    status.textContent=previous.message;
    recovery.showLink(previous.action.label+' · ',previous.action.hash);
  }

  async function submit(send){
    checkWallet();
    if(tracker.pending()){recovery.track(tracker.pending());return;}
    if(signing.has(walletRequest))throw new UserMessage('A wallet request is already open.');
    signing.add(walletRequest);
    actions.inert=true;
    try {
      const hash=await send(checkWallet);
      const action=tracker.record({hash,nonce:null},label);
      settled.delete(tracker.key);
      if(current())recovery.track(action);
      else if(signedAddress()===account)await refresh();
    } finally {
      signing.delete(walletRequest);
      actions.inert=false;
    }
  }
  return {submit,status,pending:tracker.pending};
}
