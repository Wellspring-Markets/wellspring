import test from 'node:test';
import assert from 'node:assert/strict';
import {Interface,JsonRpcProvider,Wallet,ZeroHash,toBeHex} from 'ethers';
import handler from '../api/keeper.mjs';
import config from '../vercel.json' with {type:'json'};
import {planCycle} from '../keeper/plan.mjs';
import {checkSignerNonce,reconcile,tick} from '../keeper/tick.mjs';

const Q96=1n<<96n;
test('the deployment example is inert for every method and has no schedule', async()=>{
  assert(!config.crons && !config.functions);
  for(const method of ['GET','POST']){
    const res={headers:{},setHeader(name,value){this.headers[name]=value},end(value){this.body=JSON.parse(value)}};
    await handler({method,headers:{}},res);
    assert.equal(res.statusCode,503);
    assert.equal(res.headers['Cache-Control'],'no-store');
    assert.deepEqual(res.body,{status:'disabled'});
  }
  await assert.rejects(tick({}),/Explicit keeper configuration/);
});

test('default observation keeps pending state private and cannot rebroadcast it',async t=>{
  const wallet=Wallet.createRandom();
  const env={ELYSIUM_RPC_URL:'http://127.0.0.1',KEEPER_MIN_CLAIM_HYPE:'1',KEEPER_MAX_TX_HYPE:'1'};
  const proto=JsonRpcProvider.prototype;
  t.mock.method(proto,'getNetwork',async()=>({chainId:99901n}));
  t.mock.method(proto,'call',async()=>toBeHex(wallet.address,32));
  t.mock.method(proto,'getBlock',async()=>({number:20,timestamp:100}));
  t.mock.method(proto,'send',()=>assert.fail('unexpected RPC request'));
  const state=Object.freeze({pending:Object.freeze({raw:'private-envelope'})});
  const stateStore=async(_env,_namespace,run)=>run(state,()=>assert.fail('unexpected write'));
  assert.deepEqual(await tick(env,{wallet,stateStore}),{status:'pending'});
  await assert.rejects(tick(env,{wallet,stateStore,observe:null}),/Explicit keeper configuration/);
});

test('the planner rejects a moved price and estimates a bounded split cycle',async()=>{
  const [token,manager,vaultAddress]=Array.from({length:3},()=>Wallet.createRandom().address);
  const abi=new Interface(['function extsload(bytes32) view returns(bytes32)','function balanceOf(address) view returns(uint256)']);
  let price=Q96;
  const provider={getBlock:async()=>({number:100,timestamp:1000}),getBalance:async()=>0n,
    async call(tx){
      const {name}=abi.parseTransaction(tx);
      if(name==='extsload'){
        assert(tx.blockTag===100 || tx.blockTag===80);
        return abi.encodeFunctionResult(name,[toBeHex(tx.blockTag===100?price:Q96,32)]);
      }
      assert.equal(name,'balanceOf');
      return abi.encodeFunctionResult(name,[0n]);
    }};
  const vault={target:vaultAddress,poolId:async()=>ZeroHash,hook:async()=>manager,manager:async()=>manager,token:async()=>token,
    sequence:async()=>1n,interface:{hasFunction:name=>name==='runSplit'||name==='previewExtra'},
    distributeFees:{staticCall:async()=>1000n},previewExtra:{staticCall:async()=>0n},
    runSplit:{staticCall:async()=>[25n,500n,100n]}};
  const plan=()=>planCycle(vault,{},provider,{minClaim:10n,anchorBlock:80});
  const valid=await plan();
  assert(valid.liquidity>0n);
  assert.equal(valid.deadline,1090);
  assert.equal(valid.priceLimit,Q96*99n/100n);
  price=Q96*2n;
  assert.equal(await plan(),null);
});

test('expired tracked nonces retain the exact outbox even when a node stops reporting the transaction',async()=>{
  const signer={address:Wallet.createRandom().address},p={nonce:5,raw:'private-envelope',hash:ZeroHash,vault:signer.address,deadline:100};
  const state={pending:p};
  for(const [latest,pending,status] of [[5,5,'expired-nonce-review'],[5,6,'expired-in-mempool'],[6,6,'awaiting-receipt']]){
    const rpc={getTransactionReceipt:async()=>null,getTransactionCount:async(_,tag)=>({safe:5,latest,pending})[tag],
      broadcastTransaction:async()=>assert.fail('expired broadcast')};
    const result=await reconcile(rpc,signer,{number:123,timestamp:110},state,()=>assert.fail('outbox cleared'));
    assert.equal(result.status,status);
    assert.equal(result.operatorAlert.nonce,5);
    assert.equal(state.pending,p);
    assert(!JSON.stringify(result).includes('private-envelope'));
  }
  let saved=false;
  const result=await reconcile({getTransactionReceipt:async()=>null,getTransactionCount:async()=>6},signer,
    {number:125,timestamp:120},state,async()=>{saved=true});
  assert.equal(result.status,'nonce-consumed');assert(saved);assert.equal(state.pending,null);
});


test('an externally occupied nonce stays quarantined after it disappears from a single RPC',async()=>{
  const signer={address:Wallet.createRandom().address},state={pending:null};
  let safe=5,saves=0;
  const rpc={getTransactionCount:async(_,tag)=>{assert.equal(tag,'safe');return safe}};
  const check=(latest,pending)=>checkSignerNonce(rpc,signer,state,async()=>{saves++},latest,pending);
  assert.equal((await check(5,7)).operatorAlert.nonce,6);
  assert.equal(saves,1);
  assert.equal((await check(5,5)).status,'signer-pending');
  safe=6;
  assert.equal((await check(6,6)).status,'signer-pending');
  safe=7;
  assert.equal((await check(7,7)).status,'untracked-nonce-consumed');
  assert.equal(state.untrackedNonce,undefined);
  assert.equal(await check(7,7),null);
});
