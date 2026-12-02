import assert from 'node:assert/strict';
import test from 'node:test';
import {Wallet,parseEther} from 'ethers';
import {Interface,id} from 'ethers';
import {launchAbi} from '../sdk/index.mjs';
import network from '../website/app/network.json' with {type:'json'};

const creator = Wallet.createRandom().address;
const tokenAddress = Wallet.createRandom().address;
const vault = Wallet.createRandom().address;
const event = new Interface(launchAbi).encodeEventLog('Launched',[creator, tokenAddress, vault, id('example pool')]);
const proof = {
  summary: {creator, token:tokenAddress, vault, launch:{hash:id('example launch'),block:100}},
  launchReceipt: {logs:[{address:network.factory,...event}]}
};
import {targetHandler,verifyLaunch} from '../scripts/liquidity-target-handler.mjs';
import {targetMessage} from '../sdk/liquidity-target.mjs';
import {newDepth,applyPoolEvent,advanceDepth,evaluateDepth,sqrtAtBoundary} from '../website/token/target-depth.js';

const Q96=1n<<96n;
const target={sellWei:parseEther('100').toString(),impactBps:5000,publishedAt:25};
const L=parseEther('100');
const init={name:'Initialize',args:{sqrtPriceX96:Q96,tick:0},time:10,blockNumber:1};
const change=(lo,hi,delta,time,blockNumber)=>({name:'ModifyLiquidity',time,blockNumber,args:{tickLower:lo,tickUpper:hi,liquidityDelta:delta}});

test('a full sell must clear the strict impact threshold',()=>{
  const state=newDepth();
  applyPoolEvent(state,init);
  applyPoolEvent(state,change(-200,200000,L,11,2));
  assert.deepEqual(evaluateDepth(state,target),{met:false,out:L/2n,impactPercent:50});
  assert.equal(evaluateDepth(state,{...target,impactBps:5001}).met,true);
});

test('sell traverses multiple ranges and stops if the rest cannot fill',()=>{
  const state=newDepth();
  for(const e of [init,change(-200,200,L,11,2),change(400,2000,L*2n,12,3)]) applyPoolEvent(state,e);
  const upper=sqrtAtBoundary(200), restart=sqrtAtBoundary(400);
  const firstCapacity=(L*(upper-Q96)+Q96-1n)/Q96;
  const nextInput=parseEther('0.25');
  const end=restart+nextInput*Q96/(2n*L);
  const expected=L*(upper-Q96)/upper+2n*L*(end-restart)*Q96/end/restart;
  assert.equal(evaluateDepth(state,{...target,sellWei:String(firstCapacity+nextInput)}).out,expected);
  assert.equal(evaluateDepth(state,target).reason,'depth');
  assert.equal(sqrtAtBoundary(-887200),4310618292n);
  assert.equal(sqrtAtBoundary(200),80024378775772204256025656563n);
  assert.equal(sqrtAtBoundary(-200),78439868342809377387252074393n);
});

test('streak starts at publication, ignores intrablock reversals and restarts after a failed close',()=>{
  const events=[init,change(-200,200000,L*2n,11,2),change(-200,200000,-L*2n,30,3),change(-200,200000,L*2n,30,3),change(-200,200000,-L*2n,40,4),change(-200,200000,L*2n,50,5)];
  const state=newDepth(),tracker={};
  advanceDepth(state,tracker,events.slice(0,4),target,34);
  assert.equal(tracker.first,25);assert.equal(tracker.since,25);
  advanceDepth(state,tracker,[events[4]],target,44);
  assert.equal(tracker.first,25);assert.equal(tracker.since,null);
  advanceDepth(state,tracker,[events[5]],target,54);
  const replay={};
  advanceDepth(newDepth(),replay,events,target,54);
  assert.deepEqual(replay,tracker);assert.equal(tracker.since,50);
  const edited={};
  advanceDepth(newDepth(),edited,events,{...target,publishedAt:52},54);
  assert.equal(edited.first,52);assert.equal(edited.since,52);
});

test('only a successful, safe factory receipt proves the creator',async()=>{
  const receipt={...proof.launchReceipt,status:1,blockNumber:proof.summary.launch.block};
  const rpc={getBlock:async()=>({number:receipt.blockNumber}),getTransactionReceipt:async()=>receipt};
  const verify=()=>verifyLaunch(proof.summary.token,proof.summary.launch.hash,rpc);
  assert.deepEqual(await verify(),{creator:proof.summary.creator});
  assert.equal(await verifyLaunch(proof.summary.vault,proof.summary.launch.hash,rpc),null);
  rpc.getBlock=async()=>({number:receipt.blockNumber-1});
  assert.equal(await verify(),null);
  rpc.getBlock=async()=>({number:receipt.blockNumber});receipt.status=0;
  assert.equal(await verify(),null);
});

test('signed creator targets are public, versioned and protected against concurrent edits',async()=>{
  const creator=Wallet.createRandom(),other=Wallet.createRandom();
  const token=proof.summary.token,origin='https://wellspring.example';
  let now=10000, saved=null;
  const store={get:()=>saved,save:(_,rev,value)=>{
    if((saved?.revision??0)!==rev) return false;
    saved=value;return true;
  }};
  const handler=targetHandler(store,async()=>({creator:creator.address}),()=>now);
  const input=(revision=0)=>({token,sellWei:target.sellWei,impactBps:200,launchHash:proof.summary.launch.hash,issued:now,revision});
  async function call(method,body){
    const res={setHeader(){},status(status){this.code=status;return this;},json(data){return {code:this.code,...data};}};
    return handler({method,query:{token},headers:{origin,host:'wellspring.example','content-type':'application/json'},body},res);
  }
  async function sign(data,wallet=creator){return {...data,signature:await wallet.signMessage(targetMessage(origin,data))};}
  assert.deepEqual(await call('GET'),{code:200,target:null});
  assert.equal((await call('POST',await sign(input(),other))).code,403);
  const signed=await sign(input());
  assert.equal((await call('POST',{...signed,impactBps:201})).code,403);
  assert.equal((await call('POST',signed)).target.revision,1);
  assert.equal((await call('POST',signed)).code,409);
  now+=20;
  assert.equal((await call('POST',await sign(input(1)))).target.publishedAt,10000);
  const changed=await sign({...input(1),impactBps:150});
  const edits=await Promise.all([call('POST',changed),call('POST',changed)]);
  assert.deepEqual(edits.map(e=>e.code).sort(),[200,409]);
  assert.equal((await call('GET')).target.publishedAt,10020);
  assert.equal((await call('GET')).target.revision,2);
  now+=600;
  assert.equal((await call('POST',changed)).code,400);
});
