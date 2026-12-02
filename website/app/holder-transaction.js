import {signedAddress,walletChainId} from '/app/session.js';
import {UserMessage} from '/app/user-message.js';
import {network} from '../../sdk/index.mjs';
import {provider} from '../tokens/chain.js';
import {identifyBroadcast} from './wallet-broadcast.js';
import {actionRecovery,transactionActions} from './chamber-action.js';

const explorer='https://elysium.kinetiq.xyz';

const signing=new Set();
const broadcasts=new EventTarget();

// Each public holder panel owns one transaction slot per network, market and signer.
export function holderTransaction({operation,token,contract,controls,actions,status,receiptLine,receiptDetails,retainConfirmed,refresh,changed,showPrior,destination=()=>contract,signal}){
  let binding;
  signal?.addEventListener('abort',()=>{binding?.controller.abort();binding=undefined;},{once:true});
  function sync(){
    if(signal?.aborted)return;
    const account=walletChainId()===BigInt(network.chainId)?signedAddress():null;
    if(account===binding?.account)return;
    binding?.controller.abort();
    binding=undefined;
    status.textContent=receiptLine.textContent='';
    controls.hidden=true;actions.hidden=false;
    changed?.();
    showPrior?.(null);
    if(!account)return;
    const controller=new AbortController();
    const tracker=transactionActions(network.chainId,contract,account,operation+'-'+token.toLowerCase(),{unknownNonce:true});
    binding={account,controller,tracker,continued:null};
    const current=binding;
    current.recovery=actionRecovery({controls,actions,status,receiptLine,tracker,provider,explorer,signal:controller.signal,
      receiptDetails,retainConfirmed,
      identify:action=>identifyBroadcast(provider,tracker,action,network.chainId,destination(action)),
      async refresh(details,receipt,{action,state}){
        current.continued=state==='confirmed' && retainConfirmed?.(action)?action:null;
        await refresh(receipt?.blockNumber ?? 0);
      }
    });
    function track(){
      const pending=tracker.pending();
      if(!pending)return;
      current.continued=null;
      showPrior?.(pending);
      current.recovery.track(pending);
    }
    broadcasts.addEventListener(tracker.key,track,{signal:controller.signal});
    track();
  }
  function active(){return !!binding && signedAddress()===binding.account && walletChainId()===BigInt(network.chainId);}
  async function submit(label,data,send,{continueHash}={}){
    sync();
    if(!active())throw new UserMessage('Connect your wallet on Elysium to continue.');
    const original=binding;
    const {tracker,account}=original;
    const prior=tracker.pending();
    if(prior?.hash!==continueHash || (continueHash && original.continued?.hash!==continueHash))return;
    if(signing.has(tracker.key))return;
    const check=()=>{
      if(binding!==original || !active() || tracker.pending()?.hash!==continueHash)
        throw new UserMessage('Wallet or network changed. Review your position again.');
    };
    signing.add(tracker.key);
    try{
      // Record the hash from eth_sendTransaction immediately. The wallet may change
      // chains or lose its transaction lookup before the next browser turn.
      const hash=await send(account,check);
      tracker.record({hash,nonce:null},label,data);
      broadcasts.dispatchEvent(new Event(tracker.key));
    }finally{signing.delete(tracker.key);}
  }
  function cancel(){
    if(!binding?.continued || signing.has(binding.tracker.key))return;
    binding.tracker.clear(binding.continued);
    binding.continued=null;
    status.textContent='Stake cancelled. The token allowance remains available.';
  }
  return {sync,submit,cancel,active,continuation:()=>binding?.continued,pending:()=>binding?.tracker.pending()};
}
