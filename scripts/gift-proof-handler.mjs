import {Contract,JsonRpcProvider,Wallet,ZeroAddress,getAddress} from 'ethers';
import giftAbi from '../sdk/GiftChamber.json' with {type:'json'};
import verifierAbi from '../sdk/GiftVerifier.json' with {type:'json'};
import {network} from '../sdk/index.mjs';
import {giftInstruction,identityProof,normalizedHandle,proofLifetime,resolveIdentity,verifyPost,walletProof} from '../sdk/gift-proof.mjs';
import {checkGiftQuota} from './gift-quota.mjs';

class InputError extends Error {}
class ServiceError extends Error {}
const input = message => { throw new InputError(message); };
const address = value => {try {return getAddress(value)} catch {input('Invalid Elysium address.')}};
const publicTerms = terms => Object.fromEntries(Object.entries(terms).map(([k,v])=>[k,typeof v==='bigint'?v.toString():v]));
const actions = new Set(['resolve','instruction','attest']);

function validatedRequest(body) {
  if(!actions.has(body?.action))input('Unknown Tithe action.');
  const {action}=body;
  if(action==='resolve') {
    if(typeof body.handle!=='string' || body.handle.length>64)input('Enter a valid X handle.');
    try {return {action,handle:normalizedHandle(body.handle)}} catch {input('Enter a valid X handle.')}
  }
  const chamber=address(body.chamber),wallet=address(body.wallet);
  if(chamber===ZeroAddress || wallet===ZeroAddress || chamber===wallet)input('Invalid Tithe or payout wallet.');
  if(action==='instruction')return {action,chamber,wallet,wording:body.wording==='tithe'?'tithe':'legacy'};
  const {expires,postId}=body;
  if(!Number.isSafeInteger(expires) || expires<=0)input('Request a fresh instruction.');
  if(typeof postId!=='string' || !/^[1-9]\d{0,19}$/.test(postId))input('Enter the numeric X post ID.');
  return {action,chamber,wallet,expires,postId};
}

// Both adapters pass X evidence through the same verifier. Test signers only live in the fork harness.
export function createGiftProofService({provider,registry,verifier,signer,lookupUser,lookupPost}) {
  const authority=new Contract(verifier,verifierAbi,provider);
  const entries=new Contract(registry,[
    'function chamberOf(address) view returns(address)','function kindOf(address) view returns(uint8)'
  ],provider);
  async function sign(data) {return signer.signTypedData(data.domain,data.types,data.value);}
  return async body=>{
    const request=validatedRequest(body);
    const [chain,head]=await Promise.all([provider.getNetwork(),provider.getBlock('latest')]);
    if(chain.chainId!==BigInt(network.chainId) || !head)throw new ServiceError('chain_unavailable');
    const at={blockTag:head.number};
    const now=head.timestamp;
    if(request.action==='attest' && (request.expires<=now || request.expires>now+proofLifetime))input('Request a fresh instruction.');
    const [generation,active]=await Promise.all([authority.generation(at),authority.signer(at)]);
    if(active!==await signer.getAddress())throw new ServiceError('signer_mismatch');
    if(request.action==='resolve') {
      const identity=await resolveIdentity(request.handle,lookupUser);
      const terms={...identity,expires:now+proofLifetime,generation,verifier,chainId:chain.chainId};
      return {...publicTerms(terms),signature:await sign(identityProof(terms))};
    }
    const {chamber,wallet}=request;
    const gift=new Contract(chamber,giftAbi,provider);
    // Only the token lookup targets an unverified address. Bound its execution before consulting the registry.
    let token;
    try {token=await gift.token({...at,gasLimit:60000n})} catch(error) {
      if(['CALL_EXCEPTION','BAD_DATA'].includes(error.code))input('Unregistered Tithe.');
      throw error;
    }
    const [bound,kind]=await Promise.all([entries.chamberOf(token,at),entries.kindOf(token,at)]);
    if(bound!==chamber || kind!==2n)input('Unregistered Tithe.');
    const [actualVerifier,accountId,nonce,recipient,deadline]=await Promise.all([
      gift.verifier(at),gift.accountId(at),gift.nonce(at),gift.recipient(at),gift.deadline(at)
    ]);
    if(actualVerifier!==authority.target)input('Unregistered Tithe verifier.');
    if(recipient===ZeroAddress && now>=deadline)input('The acceptance deadline has passed.');
    let expires=request.expires;
    if(request.action==='instruction'){
      expires=now+proofLifetime;
      if(recipient===ZeroAddress)expires=Math.min(expires,Number(deadline));
    }
    const terms={chainId:chain.chainId,chamber,accountId,wallet,nonce,expires,generation};
    if(request.action==='instruction')return {text:giftInstruction(terms,request.wording),expires};
    const post=await lookupPost(request.postId);
    if(post?.id!==request.postId)input('Post unavailable.');
    try {verifyPost(post,terms,now)} catch {input('Publish the exact fresh instruction from the designated X account.')}
    return {wallet,expires,signature:await sign(walletProof(terms))};
  };
}

let live;
function liveService() {
  const {GIFT_VERIFIER,GIFT_REGISTRY,GIFT_SIGNER_KEY,X_BEARER_TOKEN}=process.env;
  if(!GIFT_VERIFIER || !GIFT_REGISTRY || !GIFT_SIGNER_KEY || !X_BEARER_TOKEN)throw new ServiceError('configuration_missing');
  async function x(path) {
    let response;
    try {
      response=await fetch('https://api.x.com/2/'+path,{headers:{Authorization:'Bearer '+X_BEARER_TOKEN},signal:AbortSignal.timeout(10000)});
    } catch {throw new ServiceError('x_unavailable')}
    if(response.status===404)input('X account or post could not be found.');
    if(!response.ok)throw new ServiceError('x_http_'+response.status);
    const {data}=await response.json();
    if(!data)input('X account or post could not be found.');
    return data;
  }
  return createGiftProofService({provider:new JsonRpcProvider(network.rpc),registry:getAddress(GIFT_REGISTRY),verifier:getAddress(GIFT_VERIFIER),
    signer:new Wallet(GIFT_SIGNER_KEY),lookupUser:handle=>x('users/by/username/'+encodeURIComponent(handle)+'?user.fields=profile_image_url'),
    lookupPost:id=>x('tweets/'+id+'?tweet.fields=author_id,created_at,referenced_tweets')});
}

export function createGiftProofHandler({
  quota=checkGiftQuota, getService=()=>live ??= liveService(), log=event=>console.warn(JSON.stringify(event))
}={}) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control','no-store');
    let action='unknown',stage='validation';
    function reject(status,reason,message) {
      log({event:'gift_proof_request_failed',action,status,reason});
      return res.status(status).json({error:message});
    }
    if(req.method!=='POST'){
      res.setHeader('Allow','POST');
      return reject(405,'method','POST required.');
    }
    try {
      if(actions.has(req.body?.action))action=req.body.action;
      const request=validatedRequest(req.body);
      stage='quota';
      const limit=await quota(req,action);
      if(limit?.allowed===false && Number.isSafeInteger(limit.retryAfter) && limit.retryAfter>0) {
        res.setHeader('Retry-After',String(limit.retryAfter));
        return reject(429,'quota_exhausted','Too many Tithe requests. Try again later.');
      }
      if(limit?.allowed!==true)throw new ServiceError('quota_unavailable');
      stage='service';
      return res.status(200).json(await getService()(request));
    } catch(error) {
      if(error instanceof InputError)return reject(400,'invalid_request',error.message);
      const reason=error instanceof ServiceError?error.message:stage==='quota'?'quota_unavailable':'service_unavailable';
      return reject(503,reason,'Tithe identity service unavailable. Try again later.');
    }
  };
}

export default createGiftProofHandler();
