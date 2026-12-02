import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {JsonRpcProvider} from 'ethers';
import {network} from '../sdk/index.mjs';

async function forkAnchor(source, block, hash) {
  if (hash) return {number:block, hash};
  const upstream = new JsonRpcProvider(source, undefined, {batchMaxCount:1});
  try {
    assert.equal((await upstream.getNetwork()).chainId, BigInt(network.chainId), 'Wrong upstream chain');
    const anchor = await upstream.getBlock(block);
    assert(anchor, 'Requested fork block is unavailable');
    return {number:anchor.number, hash:anchor.hash};
  } finally {
    upstream.destroy();
  }
}

// Each proof owns this resource with “await using”. Anvil chooses its bound port.
// Fork readiness includes a real chain ID read and a matching block number and hash.
export async function startFork({source=process.env.ELYSIUM_RPC_URL || network.rpc, block='latest',
  blockHash, fixedFees=false, noCors=false, pollingInterval=50} = {}) {
  const anchor = await forkAnchor(source, block, blockHash);
  const child = spawn('anvil', ['--host','127.0.0.1','--port','0','--chain-id',String(network.chainId),
    '--fork-url',source,'--fork-block-number',String(anchor.number),'--hardfork','cancun',
    ...(noCors ? ['--no-cors'] : []),
    ...(fixedFees ? ['--disable-min-priority-fee','--gas-price','500000000','--block-base-fee-per-gas','500000000'] : [])
  ], {stdio:['ignore','pipe','pipe']});
  // “close” follows spawn failures as well as exits, after stderr has drained.
  const closed = new Promise(resolve=>child.once('close',(code,signal)=>resolve(signal ?? code)));
  let stderr='', output='', rpc, url, readyTimer;
  child.stderr.on('data',chunk=>{ stderr=(stderr+chunk).slice(-4096); });
  async function dispose() {
    rpc?.destroy();
    if (child.pid && child.exitCode===null && child.signalCode===null) child.kill('SIGTERM');
    const killTimer = setTimeout(()=>child.kill('SIGKILL'),3000);
    try {
      const outcome = await closed;
      console.error('Anvil closed',child.pid ?? 'before spawn',outcome);
    } finally { clearTimeout(killTimer); }
  }
  try {
    const endpoint = new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.stdout.on('data',chunk=>{
        if (url) return;
        output=(output+chunk).slice(-4096);
        const match=output.match(/Listening on (127\.0\.0\.1:\d+)\s/);
        if (match) { url='http://'+match[1]; resolve(url); }
      });
    });
    const ready = async()=>{
      await endpoint;
      rpc = new JsonRpcProvider(url, network.chainId, {staticNetwork:true,cacheTimeout:-1,batchMaxCount:1});
      rpc.pollingInterval=pollingInterval;
      const [client,chainId,head] = await Promise.all([
        rpc.send('web3_clientVersion',[]),rpc.send('eth_chainId',[]),rpc.send('eth_getBlockByNumber',['latest',false])
      ]);
      assert.match(client,/anvil/i,'Expected a disposable Anvil client');
      assert.equal(BigInt(chainId),BigInt(network.chainId),'Unexpected fork chain ID');
      assert.equal(Number(head?.number),anchor.number,'Unexpected fork block number');
      assert.equal(head.hash,anchor.hash,'Unexpected fork block hash');
    };
    const stopped = closed.then(outcome=>{
      throw Error('Anvil exited before readiness ('+outcome+'): '+(source===network.rpc ? stderr.trim() : 'private fork diagnostics withheld'));
    });
    const timeout = new Promise((_,reject)=>{
      readyTimer=setTimeout(()=>reject(Error('Timed out waiting for the Anvil fork to be ready')),60000);
    });
    await Promise.race([ready(),stopped,timeout]);
    console.error('Anvil ready',child.pid,url,'chain',network.chainId,'block',anchor.number,anchor.hash);
    return {rpc,url,anchor,[Symbol.asyncDispose]:dispose};
  } catch (error) {
    await dispose();
    throw error;
  } finally { clearTimeout(readyTimer); }
}
