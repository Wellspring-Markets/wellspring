import {FetchRequest, Interface, JsonRpcProvider, getAddress, verifyMessage} from 'ethers';
import deployment from '../website/app/network.json' with {type:'json'};
import {launchAbi, network} from '../sdk/index.mjs';
import {targetMessage, validTarget} from '../sdk/liquidity-target.mjs';

const launch = new Interface(launchAbi);
const factories = new Set([deployment,...deployment.previousFactories].map(d=>getAddress(d.factory)));
const endpoint = new FetchRequest(process.env.ELYSIUM_RPC_URL || network.rpc);
endpoint.timeout = 12000;
const provider = new JsonRpcProvider(endpoint,network.chainId,{batchMaxCount:1});
const namespace = 'wellspring:liquidity-target:99901:';

export async function verifyLaunch(token, hash, rpc = provider) {
  const [receipt,head] = await Promise.all([rpc.getTransactionReceipt(hash),rpc.getBlock('safe')]);
  if (!head || !receipt || receipt.status !== 1 || receipt.blockNumber > head.number) return null;
  for (const log of receipt.logs) {
    if (!factories.has(getAddress(log.address)) || log.topics[0] !== launch.getEvent('Launched').topicHash) continue;
    const event = launch.parseLog(log);
    if (event.args.token === token) return {creator:event.args.creator};
  }
  return null;
}

async function redis(...command) {
  const response = await fetch(process.env.LIQUIDITY_KV_REST_URL,{
    method:'POST',signal:AbortSignal.timeout(8000),
    headers:{Authorization:'Bearer '+process.env.LIQUIDITY_KV_REST_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify(command)
  });
  if (!response.ok) throw Error('Store unavailable');
  const body = await response.json();
  if (body.error) throw Error('Store unavailable');
  return body.result;
}
const storage = {
  async get(token) {return JSON.parse(await redis('GET',namespace+token));},
  async save(token,previous,value) {
    const cas = "local item=redis.call('GET',KEYS[1]); local rev=0; if item then rev=cjson.decode(item).revision end; if rev~=tonumber(ARGV[1]) then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
    return Boolean(await redis('EVAL',cas,1,namespace+token,previous,JSON.stringify(value)));
  }
};

export function targetHandler(store=storage, lookup=verifyLaunch, now=()=>Math.floor(Date.now()/1000)) {
  return async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    const fail=(status,error)=>res.status(status).json({error});
    let token;
    try { token=getAddress(req.query?.token); } catch {return fail(400,'Invalid token address.');}
    try {
      if (req.method==='GET') return res.status(200).json({target:await store.get(token)});
      if (req.method!=='POST') {res.setHeader('Allow','GET, POST');return fail(405,'Unsupported method.');}
      const origin=req.headers.origin;
      const host=req.headers.host;
      if (origin!=='https://'+host && !(process.env.NODE_ENV!=='production' && /^127\.0\.0\.1:\d+$/.test(host) && origin==='http://'+host)) return fail(403,'Invalid origin.');
      if (req.headers['content-type']?.split(';')[0]!=='application/json') return fail(415,'Expected JSON.');
      const t=req.body;
      if (!validTarget(t) || t.token!==token || !Number.isSafeInteger(t.revision) || t.revision<0 ||
          !Number.isSafeInteger(t.issued) || Math.abs(now()-t.issued)>300 || !/^0x[\da-f]{64}$/i.test(t.launchHash)) return fail(400,'Invalid or expired target. Please sign again.');
      let signer;
      try { signer=verifyMessage(targetMessage(origin,t),t.signature); } catch {return fail(403,'Invalid target signature.');}
      const originLaunch=await lookup(token,t.launchHash);
      if (originLaunch?.creator!==signer) return fail(403,'Only the verified launch creator can publish a target.');
      const current=await store.get(token);
      if ((current?.revision??0)!==t.revision) return fail(409,'The target changed. Reload it before publishing.');
      if (current?.sellWei===t.sellWei && current.impactBps===t.impactBps) return res.status(200).json({target:current});
      const target={token,creator:signer,sellWei:t.sellWei,impactBps:t.impactBps,revision:t.revision+1,publishedAt:now()};
      if (!await store.save(token,t.revision,target)) return fail(409,'The target changed. Reload it before publishing.');
      return res.status(200).json({target});
    } catch {return fail(503,'Public target storage or Elysium is unavailable. Please retry.');}
  };
}
export default targetHandler();
