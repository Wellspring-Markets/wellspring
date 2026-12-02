// Each tab tracks a wallet action against its original chain and contract.
const stopTrackingAfter = 3 * 60 * 1000;

// Keep the hash visible on this page if browser storage fills after the wallet sends.
const localRecords = new Map();

export function chamberActions(chainId, chamber, sender) {
  return transactionActions(chainId, chamber, sender, 'chamber',{unknownNonce:true});
}

// Existing callers keep their own storage key and record format. When persistence
// fails, this tab continues to own the submitted hash across wallet switches.
export function pendingActionStore(key, decode) {
  function pending() {
    const local=localRecords.get(key);
    if(local && !local.persisted)return local.action;
    let raw;
    try {raw=sessionStorage.getItem(key);} catch {return local?.action ?? null;}
    try {
      const action=decode(JSON.parse(raw));
      if(action)localRecords.set(key,{action,persisted:true});
      else localRecords.delete(key);
      return action;
    }catch{return null;}
  }
  function save(record) {
    const action=decode(record);
    try {
      sessionStorage.setItem(key, JSON.stringify(record));
      localRecords.set(key,{action,persisted:true});
    } catch {
      // A failed write can leave an older hash at this key (for example an approval).
      try {sessionStorage.removeItem(key);} catch {}
      localRecords.set(key,{action,record,persisted:false});
    }
    return action;
  }
  return {
    key, pending, save,
    retryStorage() {
      const local=localRecords.get(key);
      if(!local?.action || local.persisted)return;
      try {
        sessionStorage.setItem(key,JSON.stringify(local.record));
        localRecords.set(key,{action:local.action,persisted:true});
      }catch{ /* Keep checking the in-memory hash while storage is unavailable. */ }
    },
    savedInTab() { return localRecords.get(key)?.persisted!==false; },
    clear(action) {
      if (pending()?.hash !== action.hash) return false;
      try { sessionStorage.removeItem(key); localRecords.delete(key); }
      catch { localRecords.set(key,{action:null,persisted:false}); }
      return true;
    }
  };
}

export function transactionActions(chainId, contract, sender, operation, {unknownNonce=false}={}) {
  const key = ['wellspring', operation, 'pending', chainId, contract.toLowerCase(), sender.toLowerCase()].join('.');
  const store=pendingActionStore(key,action=>{
    if (action?.sender?.toLowerCase() === sender.toLowerCase() && /^0x[\da-f]{64}$/i.test(action.hash)
      && ((action.nonce === null && (unknownNonce || operation === 'splitter-claim')) || (Number.isSafeInteger(action.nonce) && action.nonce >= 0))
      && Number.isFinite(action.submittedAt)
      && typeof action.label === 'string') return action;
    return null;
  });
  return {
    ...store,
    record(tx, label, data) {
      return store.save({hash:tx.hash, sender, nonce:tx.nonce, label, submittedAt:Date.now(), ...(data && {data})});
    },
    recordNonce(action,nonce) {
      if(store.pending()?.hash===action.hash && Number.isSafeInteger(nonce) && nonce>=0)return store.save({...action,nonce});
      return action;
    }
  };
}

async function checkTransaction(provider, action) {
  // Read the mined nonce first so a transaction mined during these reads can
  // still be identified by its original receipt.
  const minedNonce = action.nonce === null ? null : await provider.getTransactionCount(action.sender, 'latest').catch(() => null);
  const receipt = await provider.getTransactionReceipt(action.hash);
  if (!receipt) {
    if (action.nonce === null) return {state:'pending'};
    if (minedNonce === null) throw Error('Sender nonce unavailable.');
    if(minedNonce<=action.nonce)return {state:'pending'};
    // A mined transaction can be indexed ahead of its receipt.
    if(provider.getTransaction && await provider.getTransaction(action.hash))return {state:'pending'};
    return {state:'replaced'};
  }
  if (receipt.status !== 0 && receipt.status !== 1) throw Error('Receipt status unavailable.');
  return {state:receipt.status === 1 ? 'confirmed' : 'reverted', receipt};
}

// Check the original hash. Each caller validates its receipt evidence and updates its own view.
export function actionRecovery({controls, actions, status, receiptLine, tracker, provider, explorer, signal,
  receiptDetails, confirmed, retainConfirmed, identify, refresh}) {
  controls.innerHTML = '<button type="button" data-check>Check confirmation</button><div data-stop hidden><p>Stopping tracking only removes this reminder. The transaction can still confirm.</p><button type="button">Stop tracking</button></div>';
  const check = controls.querySelector('[data-check]'), stop = controls.querySelector('[data-stop]');
  let timer, expiry, checkingHash, finishedHash, identifyingHash;
  function stopTimers() { clearTimeout(timer); clearTimeout(expiry); }
  signal.addEventListener('abort', stopTimers, {once:true});

  function showLink(text, hash) {
    const link = document.createElement('a');
    link.href = explorer+'/tx/'+hash;
    link.textContent = hash;
    receiptLine.replaceChildren(text, link);
  }
  function pendingNotice(message) {
    status.textContent = tracker.savedInTab() ? message : message+' Save the hash before reloading. Browser storage is unavailable.';
  }
  function current(action) {
    return !signal.aborted && tracker.pending()?.hash === action.hash;
  }
  async function finish(action, state, receipt, details) {
    if (!current(action)) return;
    if (state === 'confirmed') confirmed?.(receipt, details);
    const retained=state==='confirmed' && retainConfirmed?.(action);
    if(!retained)tracker.clear(action);
    finishedHash=action.hash;
    stopTimers();
    controls.hidden = true;
    if(actions)actions.hidden = false;
    const messages = {
      reverted:'Transaction reverted. Review your position before trying again.',
      replaced:'This transaction may have been replaced or cancelled. Review your updated position.',
      stopped:'Tracking stopped. The transaction can still confirm.'
    };
    status.textContent = state === 'confirmed' ? (details?.message ?? action.label+' confirmed.') : messages[state];
    if(retained && !tracker.savedInTab())pendingNotice(status.textContent);
    showLink(details?.prefix ?? action.label+' · ', action.hash);
    await refresh(details, receipt, {state,action,message:status.textContent});
  }
  function identifyNonce(action) {
    if(!identify || action.nonce!==null || identifyingHash===action.hash)return;
    identifyingHash=action.hash;
    // Nonce discovery is optional. A slow transaction index cannot hold up the
    // original receipt check. recordNonce only updates the matching pending hash.
    Promise.resolve().then(()=>identify(action)).catch(()=>{}).finally(()=>{
      if(identifyingHash===action.hash)identifyingHash=null;
    });
  }
  async function reconcile(action) {
    if (!current(action) || checkingHash === action.hash) return;
    checkingHash = action.hash;
    check.disabled = true;
    clearTimeout(timer);
    try {
      tracker.retryStorage?.();
      const latest=tracker.pending();
      if(!latest || latest.hash!==action.hash)return;
      action=latest;
      identifyNonce(action);
      const {state, receipt} = await checkTransaction(provider, action);
      if (!current(action)) return;
      if (receipt && (receipt.hash?.toLowerCase()!==action.hash.toLowerCase() || receipt.from?.toLowerCase()!==action.sender.toLowerCase()))
        throw Error('Unexpected transaction receipt.');
      if (state === 'pending') pendingNotice(action.label+' is waiting for confirmation.');
      else {
        const details = receipt && await receiptDetails?.(receipt, action);
        await finish(action, state, receipt, details);
      }
    } catch {
      if (current(action)) pendingNotice('Could not verify the transaction. Check confirmation again.');
    } finally {
      if (checkingHash === action.hash) { checkingHash = null; check.disabled = false; }
      if (current(action) && finishedHash!==action.hash) timer = setTimeout(() => reconcile(action), 3000);
    }
  }
  function track(action) {
    if (signal.aborted) return;
    finishedHash=null;
    if(actions)actions.hidden = true;
    controls.hidden = false;
    showLink(action.label+' · ', action.hash);
    pendingNotice(action.label+' submitted.');
    const remaining = action.submittedAt + stopTrackingAfter - Date.now();
    stop.hidden = remaining > 0;
    stopTimers();
    if (remaining > 0) expiry = setTimeout(() => { stop.hidden = false; }, remaining);
    stop.querySelector('button').onclick = () => finish(action, 'stopped');
    check.onclick = () => reconcile(action);
    void reconcile(action);
  }
  return {track, showLink};
}
