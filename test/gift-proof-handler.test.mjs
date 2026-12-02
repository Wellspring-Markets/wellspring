import test from 'node:test';
import assert from 'node:assert/strict';
import {Interface,Wallet,ZeroAddress} from 'ethers';
import {createGiftProofHandler,createGiftProofService} from '../scripts/gift-proof-handler.mjs';
import {verifyGiftInstruction,verifiedGiftDesignation} from '../sdk/gift-proof.mjs';

function response(){
  return {headers:{},setHeader(name,value){this.headers[name]=value},
    status(code){this.code=code;return this},json(body){this.body=body;return this}};
}

test('invalid requests stop before quota, RPC, X and signing',async()=>{
  const log=[];
  const handler=createGiftProofHandler({
    quota:()=>assert.fail('quota'),getService:()=>assert.fail('service'),log:event=>log.push(event)
  });
  const wallet=Wallet.createRandom().address,chamber=Wallet.createRandom().address;
  for(const body of [null,{action:'unknown_secret'},{action:'resolve',handle:'private/value'},
    {action:'attest',chamber,wallet,postId:'only-digits',expires:1000},
    {action:'attest',chamber,wallet,postId:'123',expires:'tomorrow'},
    {action:'instruction',chamber,wallet:chamber},{action:'instruction',chamber:ZeroAddress,wallet}]){
    const res=await handler({method:'POST',body},response());
    assert.equal(res.code,400);
    assert.equal(res.headers['Cache-Control'],'no-store');
  }
  const res=await handler({method:'GET'},response());
  assert.equal(res.code,405);
  assert.equal(res.headers.Allow,'POST');
  assert(!JSON.stringify(log).includes('private/value'));
  assert(!JSON.stringify(log).includes('unknown_secret'));
});

test('exhausted and unavailable quotas fail closed without initializing the service',async()=>{
  for(const [quota,status,reason] of [
    [async()=>({allowed:false,retryAfter:37}),429,'quota_exhausted'],
    [async()=>{throw Error('sensitive store diagnostic')},503,'quota_unavailable'],
    [async()=>({}),503,'quota_unavailable']
  ]){
    const events=[];
    const handler=createGiftProofHandler({quota,getService:()=>assert.fail('service'),log:event=>events.push(event)});
    const res=await handler({method:'POST',body:{action:'resolve',handle:'Artist'}},response());
    assert.equal(res.code,status);
    if(status===429)assert.equal(res.headers['Retry-After'],'37');
    assert.deepEqual(events,[{event:'gift_proof_request_failed',action:'resolve',status,reason}]);
    assert(!JSON.stringify(res.body).includes('sensitive'));
  }
});

test('the limiter sees the request before a valid normalized action reaches the service',async()=>{
  const req={method:'POST',body:{action:'resolve',handle:' @Artist ',ignored:'discard'}};
  const order=[];
  const handler=createGiftProofHandler({
    quota:async(actual,action)=>{assert.equal(actual,req);assert.equal(action,'resolve');order.push('quota');return {allowed:true}},
    getService:()=>{order.push('init');return async body=>{order.push('lookup');return body}},
    log:()=>assert.fail('failure log')
  });
  const res=await handler(req,response());
  assert.deepEqual(order,['quota','init','lookup']);
  assert.equal(res.code,200);
  assert.deepEqual(res.body,{action:'resolve',handle:'Artist'});
});

test('a provider exception returns a sanitized error and categorical event',async()=>{
  const logs=[];
  const handler=createGiftProofHandler({
    quota:async()=>({allowed:true}),getService:()=>async()=>{throw Error('sensitive upstream details')},
    log:event=>logs.push(event)
  });
  const res=await handler({method:'POST',body:{action:'resolve',handle:'PrivateHandle'}},response());
  assert.equal(res.code,503);
  assert.deepEqual(logs,[{event:'gift_proof_request_failed',action:'resolve',status:503,reason:'service_unavailable'}]);
  assert(!JSON.stringify(res.body).includes('sensitive'));
});

test('the signer and recipient agree on a registered Gift at one chain block',async()=>{
  const [signer,registry,verifier,gift,token,wallet]=Array.from({length:6},()=>Wallet.createRandom());
  const now=1900000000, head=987, expires=now+90;
  const abi=new Interface(['function token() view returns(address)','function verifier() view returns(address)',
    'function accountId() view returns(uint256)','function nonce() view returns(uint256)','function recipient() view returns(address)',
    'function deadline() view returns(uint256)','function generation() view returns(uint256)','function signer() view returns(address)',
    'function kindOf(address) view returns(uint8)','function chamberOf(address) view returns(address)']);
  const values={token:token.address,verifier:verifier.address,accountId:123n,nonce:0n,recipient:ZeroAddress,
    deadline:expires,generation:1n,signer:signer.address,kindOf:2n,chamberOf:gift.address};
  const calls=[];
  const provider={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:head,timestamp:now}),
    async call(tx){
      const method=abi.parseTransaction(tx).name;
      assert.equal(tx.blockTag,head);
      if(method==='token')assert.equal(tx.gasLimit,60000n);
      calls.push(method);
      return abi.encodeFunctionResult(method,[values[method]]);
    }};
  let post;
  const service=createGiftProofService({provider,registry:registry.address,verifier:verifier.address,signer,
    lookupPost:async()=>post,lookupUser:()=>assert.fail('lookup')});
  const base={chamber:gift.address,wallet:wallet.address};
  const terms={...base,accountId:123n,nonce:0n,generation:1n,chainId:99901n};
  const instruction=await service({...base,action:'instruction'});
  assert.equal(instruction.expires,expires);
  verifyGiftInstruction(instruction,terms,now);
  post={id:'24',author_id:'123',text:instruction.text,created_at:new Date(now*1000).toISOString()};
  const attestation=await service({...base,action:'attest',expires,postId:'24'});
  assert.deepEqual(verifiedGiftDesignation(instruction,attestation,terms,now,signer.address),[wallet.address,expires,attestation.signature]);
  values.kindOf=1n;
  calls.length=0;
  await assert.rejects(service({...base,action:'instruction'}),/Unregistered Tithe/);
  assert(!calls.includes('accountId'));
});
