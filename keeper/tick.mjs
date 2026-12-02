import { Contract, JsonRpcProvider, keccak256, parseEther } from 'ethers';
import { launchAbi, montra, network, resolveMontra } from '../sdk/index.mjs';
import {discoverVaults} from './vault-discovery.mjs';
import {planCycle} from './plan.mjs';
import release from '../ops/elysium-mainnet.json' with {type:'json'};

export async function priceAnchor(rpc, head) {
  const cutoff = head.timestamp - 60;
  let hi = head.number, distance = 1, lo;
  for (;;) {
    lo = Math.max(0, head.number - distance);
    if ((await rpc.getBlock(lo)).timestamp <= cutoff) break;
    if (lo === 0) return null;
    hi = lo;
    distance *= 2;
  }
  while (hi-lo > 1) {
    const mid = Math.floor((hi+lo)/2);
    if ((await rpc.getBlock(mid)).timestamp <= cutoff) lo=mid;
    else hi=mid;
  }
  return lo;
}

function nonceAlert(status,fields,operatorAlert) {
  return {status,...fields,operatorAlert};
}

export async function checkSignerNonce(rpc,signer,state,save,latest,pending) {
  if(pending>latest && (state.untrackedNonce==null || pending-1>state.untrackedNonce)){
    // Remember the highest observed occupied nonce across processes and providers.
    state.untrackedNonce=pending-1;
    await save();
  }
  if(state.untrackedNonce!=null){
    const held=state.untrackedNonce;
    if((await rpc.getTransactionCount(signer.address,'safe'))<=held)
      return nonceAlert('signer-pending',{},{
        code:'untracked-keeper-nonce',nonce:held,latestNonce:latest,pendingNonce:pending
      });
    delete state.untrackedNonce;
    await save();
    return {status:'untracked-nonce-consumed',nonce:held};
  }
  if(pending<latest)return nonceAlert('signer-pending',{},{
    code:'inconsistent-keeper-nonce',nonce:latest,latestNonce:latest,pendingNonce:pending
  });
  return null;
}

export async function reconcile(rpc, signer, head, state, save) {
  const p = state.pending;
  const receipt = await rpc.getTransactionReceipt(p.hash);
  if (receipt) {
    // Leave two successor blocks for RPC propagation. Reorgs are handled by reading
    // the canonical nonce and vault sequence again before preparing the next plan.
    if (head.number < receipt.blockNumber+2) return {status:'included',hash:p.hash};
    state.pending = null;
    await save();
    return {status:receipt.status === 1 ? 'mined' : 'reverted',hash:p.hash,vault:p.vault};
  }
  if ((await rpc.getTransactionCount(signer.address,'latest')) > p.nonce) {
    // Receipt may be temporarily invisible, or this nonce used externally.
    if ((await rpc.getTransactionCount(signer.address,'safe')) <= p.nonce) {
      if(head.timestamp>p.deadline)return nonceAlert('awaiting-receipt',{hash:p.hash,vault:p.vault},
        {code:'keeper-nonce-review',nonce:p.nonce,secondsPastDeadline:head.timestamp-p.deadline});
      return {status:'awaiting-receipt',hash:p.hash};
    }
    state.pending = null;
    await save();
    return {status:'nonce-consumed',hash:p.hash};
  }
  if (head.timestamp > p.deadline) {
    const pending=await rpc.getTransactionCount(signer.address,'pending');
    // A missing mempool entry on one RPC does not release the nonce. Preserve the exact signed outbox.
    return nonceAlert(pending>p.nonce?'expired-in-mempool':'expired-nonce-review',{hash:p.hash,vault:p.vault},
      {code:'keeper-nonce-review',nonce:p.nonce,pendingNonce:pending,
        secondsPastDeadline:head.timestamp-p.deadline});
  }
  await rpc.broadcastTransaction(p.raw);
  return {status:'resubmitted',hash:p.hash,vault:p.vault};
}

// No deployment adapter is supplied. Live use requires a private state store
// with an exclusive lease and durable writes before any broadcast.
export async function tick(env, {stateStore, wallet, observe=true} = {}) {
  if (!env.ELYSIUM_RPC_URL || !wallet || typeof stateStore!=='function' || typeof observe!=='boolean')
    throw Error('Explicit keeper configuration required');
  const min = parseEther(env.KEEPER_MIN_CLAIM_HYPE);
  const ceiling = parseEther(env.KEEPER_MAX_TX_HYPE);
  if (min <= 0n || ceiling <= 0n) throw Error('Invalid keeper limits');
  const pinnedFactories = [...release.previousFactories,release];
  const address = pinnedFactories[0].factory;
  const rpc = new JsonRpcProvider(env.ELYSIUM_RPC_URL, undefined, {batchMaxCount:1,cacheTimeout:-1});
  try {
    const signer = wallet.connect(rpc);
    const pad = new Contract(address,launchAbi,rpc);
    if ((await rpc.getNetwork()).chainId !== BigInt(network.chainId) || await pad.keeper() !== signer.address)
      throw Error('Unexpected keeper or network');
    return await stateStore(env,'wellspring:'+network.chainId+':'+address+':'+signer.address,async(state,save)=>{
      const head = await rpc.getBlock('latest');
      if (observe) {
        if (state.pending) return {status:'pending'};
        state = {...state};
        save = async()=>{};
      }
      if (state.pending) return reconcile(rpc,signer,head,state,save);
      const slot = Math.floor(head.timestamp/60);
      if (slot === state.lastSlot) return {status:'already-submitted'};
      const [addresses, safe, nonce, pendingNonce] = await Promise.all([
        resolveMontra(rpc), rpc.getBlock('safe'),rpc.getTransactionCount(signer.address,'latest'),rpc.getTransactionCount(signer.address,'pending')
      ]);
      if (await pad.montra() !== addresses.FACTORY) throw Error('Unexpected Montra factory');
      const nonceStatus=await checkSignerNonce(rpc,signer,state,save,nonce,pendingNonce);
      if(nonceStatus)return nonceStatus;
      if (await rpc.getCode(address,safe.number) === '0x') return {status:'awaiting-factory'};
      const inventory=await discoverVaults({rpc,pad,signer,market:addresses.FACTORY,blockTag:safe.number,
        pins:pinnedFactories});
      const {count,registry}=inventory;
      const checkedVaults=[];
      const scanStatus={safeBlock:safe.number,registry,checkedVaults};
      if (!count) return {status:'no-vaults',...scanStatus};
      const lens = new Contract(addresses.LENS,montra.LaunchLens,rpc);
      const anchorBlock = await priceAnchor(rpc,head);
      if (anchorBlock === null) return {...scanStatus,status:'waiting-for-observation'};
      const errors = [];
      for await (const {index,nextCursor,vault,execution} of inventory.scan(state.cursor,4)) {
        checkedVaults.push(vault.target);
        state.cursor=nextCursor;
        const {execute}=execution;
        let plan, gasLimit;
        try {
          plan = await planCycle(vault,lens,rpc,{minClaim:min,anchorBlock,execution});
          if (!plan) continue;
          gasLimit = (await execute.estimateGas(plan))*120n/100n;
        } catch (err) {
          if (err.code !== 'CALL_EXCEPTION') throw err;
          errors.push(index);
          continue;
        }
        const gasPrice = BigInt(await rpc.send('eth_gasPrice',[]))*110n/100n;
        const cost = gasPrice*gasLimit;
        if (cost > ceiling || plan.minClaim < 3n*cost) continue;
        if (await rpc.getBalance(signer.address) < cost) return {...scanStatus,status:'needs-gas',requiredWei:String(cost)};
        if (observe) return {...scanStatus,status:'eligible',vault:vault.target};
        const tx = await execute.populateTransaction(plan);
        const raw = await signer.signTransaction({...tx,chainId:network.chainId,type:0,gasLimit,gasPrice,nonce});
        const hash = keccak256(raw);
        state.lastSlot=slot;
        state.pending={raw,hash,nonce,vault:vault.target,deadline:plan.deadline};
        await save();
        await rpc.broadcastTransaction(raw);
        return {...scanStatus,status:'submitted',hash,vault:vault.target,sequence:String(plan.sequence),maxCostWei:String(cost)};
      }
      await save();
      return {...scanStatus,status:errors.length?'simulation-skipped':'idle',checked:Math.min(4,count),errors};
    });
  } finally {rpc.destroy();}
}
