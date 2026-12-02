import {ready, sessionEvents, signedAddress, walletChainId} from '/app/session.js';

import network from '../../sdk/network.json';

const chambers=new Map();

// A detached view must not update its replacement. An already-open wallet
// request belongs to the Chamber and sender until the wallet answers.
export function mountChamberWalletPanel(container, mount, {key,signal}={}) {
  const chamberKey=key ?? container;
  const shared=chambers.get(chamberKey) ?? {submitting:new Set(),views:new Set()};
  chambers.set(chamberKey,shared);
  let owner, controller, initialized, failed;
  function release(){
    if(!shared.views.size && !shared.submitting.size && chambers.get(chamberKey)===shared)chambers.delete(chamberKey);
  }
  function render(force=false){
    if(signal?.aborted)return;
    const account=walletChainId()===BigInt(network.chainId)?signedAddress():null;
    if(!force && account===owner && controller)return initialized;
    controller?.abort();
    controller=new AbortController();
    const view=controller.signal;
    owner=account;failed=false;
    const root=document.createElement('div');
    container.replaceChildren(root);
    const reopen=()=>{
      if(signedAddress()===account)for(const update of shared.views)update(true);
      release();
    };
    initialized=mount(root,{account,signal:view,submitting:shared.submitting,reopen}).catch(error=>{
      if(view.aborted)return;
      failed=true;
      root.querySelector('[role=status]').textContent=error.shortMessage || error.message;
    });
    return initialized;
  }
  shared.views.add(render);
  signal?.addEventListener('abort',()=>{
    controller?.abort();shared.views.delete(render);release();
  },{once:true});
  const started=ready.then(()=>{
    if(signal?.aborted)return;
    for(const event of ['change','chainchange'])sessionEvents.addEventListener(event,()=>render(),{signal});
    return render();
  });
  return {ready:started,async refresh(){
    await started;
    const update=await initialized;
    if(failed)return render(true);
    await update?.();
  }};
}
