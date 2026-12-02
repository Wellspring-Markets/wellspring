import {createHash,timingSafeEqual} from 'node:crypto';
import {requireGiftCapacity} from './gift-quota.mjs';
import {Contract,JsonRpcProvider,Wallet} from 'ethers';
import {network} from '../sdk/index.mjs';

const hash=value=>createHash('sha256').update(value).digest();

// The authenticated monitor checks the actual signer and reads the same action
// counters as the proof service. A successful paid X probe is cached for six hours.
export async function giftHealth(env=process.env,post=fetch) {
  const username = env.GIFT_MONITOR_X_USERNAME;
  const accountId = env.GIFT_MONITOR_X_ID;
  if (!username || !/^[a-zA-Z0-9_]{1,15}$/.test(username) ||
      !accountId || !/^[1-9][0-9]{0,19}$/.test(accountId)) throw Error('x_probe_configuration');
  const statusKey = 'gift-monitor:x:' + hash(username.toLowerCase() + ':' + accountId).toString('hex');
  const command=async (...args)=>{
    const response=await post(env.GIFT_KV_REST_API_URL,{method:'POST',headers:{authorization:'Bearer '+env.GIFT_KV_REST_API_TOKEN,'content-type':'application/json'},
      body:JSON.stringify(args),signal:AbortSignal.timeout(3500)});
    if(!response.ok)throw Error('store');
    const obj=await response.json();
    if(!Object.hasOwn(obj,'result') || obj.error)throw Error('store');
    return obj.result;
  };
  await requireGiftCapacity(command);
  const provider=new JsonRpcProvider(network.rpc);
  try {
    const verifier=new Contract(env.GIFT_VERIFIER,['function signer() view returns(address)'],provider);
    const [chain,block,signer]=await Promise.all([provider.getNetwork(),provider.getBlock('latest'),verifier.signer()]);
    if(chain.chainId!==99901n || !block || Date.now()/1000-block.timestamp>300 || signer!==new Wallet(env.GIFT_SIGNER_KEY).address)throw Error('chain_or_signer');
  } finally {provider.destroy();}
  const status=await command('GET',statusKey);
  if(status==='ready')return;
  if(status==='unavailable' || !await command('SET','gift-monitor:probe','1','NX','EX',60))throw Error('x_pending');
  const x=await post('https://api.x.com/2/users/by/username/'+username,{headers:{authorization:'Bearer '+env.X_BEARER_TOKEN},signal:AbortSignal.timeout(5000)});
  const good=x.ok && (await x.json()).data?.id===accountId;
  await command('SET',statusKey,good?'ready':'unavailable','EX',good?21600:900);
  if(!good)throw Error('x_unavailable');
}
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  const token=process.env.GIFT_MONITOR_TOKEN;
  if(req.method!=='GET' || !token || !timingSafeEqual(hash(String(req.headers.authorization || '')),hash('Bearer '+token)))return res.status(404).end();
  try {await giftHealth();return res.status(200).json({healthy:true});}
  catch {return res.status(503).json({healthy:false});}
}
