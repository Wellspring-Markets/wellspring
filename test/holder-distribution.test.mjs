import assert from 'node:assert/strict';
import test from 'node:test';
import {AbiCoder, Interface, ZeroAddress, ZeroHash, concat, encodeRlp, getAddress, id, keccak256, toBeHex} from 'ethers';
import {giftDistribution} from '../sdk/gift-distribution.mjs';
import {launchAbi} from '../sdk/index.mjs';
import giftAbi from '../sdk/GiftChamber.json' with {type:'json'};
import {auditHistory} from '../scripts/gift-history.mjs';
import {rpcHeaders} from '../scripts/gift-headers.mjs';
import {checkedManifest} from '../scripts/gift-publication.mjs';
import {weeklyHolderWeights} from '../sdk/holder-weights.mjs';
import {buildHolderDistribution,holderTree} from '../sdk/holder-distribution.mjs';

const addr = n => getAddress('0x'+n.toString(16).padStart(40,'0'));
const [token,vault,sidecar,manager,reserve,hook,launcher,a,b,c] = Array.from({length:10},(_,i)=>addr(i+10));
const week=345600+604800*2500, end=week+604800;
const chainId=99901n;
const tx = new Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const reader = new Interface(['function token() view returns(address)','function reserve() view returns(address)',
  'function manager() view returns(address)','function hook() view returns(address)','function launcher() view returns(address)',
  'function creatorBudget() view returns(address)','function totalSupply() view returns(uint256)']);

const giftAddress=addr(40), creator=addr(41);
const giftContract=new Interface(giftAbi), factory=new Interface(launchAbi);
const bloom=toBeHex((1n<<2048n)-1n,256),nonce=toBeHex(0,8);
function fixtureHeader(number,timestamp,parentHash) {
  const numberField=number?toBeHex(number):'0x';
  const hash=keccak256(encodeRlp([parentHash,ZeroHash,ZeroAddress,ZeroHash,ZeroHash,ZeroHash,bloom,
    '0x',numberField,'0x01','0x',toBeHex(timestamp),'0x',ZeroHash,nonce]));
  return {number,timestamp,parentHash,hash,sha3Uncles:ZeroHash,miner:ZeroAddress,stateRoot:ZeroHash,
    transactionsRoot:ZeroHash,receiptsRoot:ZeroHash,logsBloom:bloom,difficulty:0,gasLimit:1,gasUsed:0,
    extraData:'0x',mixHash:ZeroHash,nonce,transactions:[id('tx'+number)]};
}

function fixture({funded=100n,custodyOnly=false}={}) {
  // B sells its entire two-token balance halfway through the eligible interval.
  const blocks=[];
  for(const time of [week-10,week+10,week+20,week+302410,end,end+1])
    blocks.push(fixtureHeader(blocks.length,time,blocks.at(-1)?.hash ?? ZeroHash));
  const logs=[];
  function move(n,from,to,value) {
    const {topics,data}=tx.encodeEventLog('Transfer',[from,to,value]);
    const header=blocks[n];
    logs.push({address:token,topics,data,blockHash:header.hash,blockNumber:n,
      transactionHash:header.transactions[0],transactionIndex:0,logIndex:logs.filter(log=>log.blockNumber===n).length});
  }
  move(0,ZeroAddress,manager,100n);
  if(!custodyOnly){
    move(0,manager,a,1n);
    move(0,manager,b,2n);
    move(3,b,manager,2n);
  }
  move(1,manager,reserve,40n);
  move(4,manager,c,20n); // Next week.
  const values={token,reserve,manager,hook,launcher,creatorBudget:ZeroAddress,totalSupply:100n};
  const provider={
    getNetwork:async()=>({chainId}),
    getBlock:async tag=>{
      return tag==='safe'?blocks.at(-1):typeof tag==='number'?blocks[tag]:blocks.find(block=>block.hash===tag);
    },
    call:async({to,data})=>{
      if(to===giftAddress){
        const method=giftContract.getFunction(data.slice(0,10)).name;
        const replies={token:[token],creator:[creator],deadline:[week+20],epochs:[funded,0n,ZeroHash,false]};
        return giftContract.encodeFunctionResult(method,replies[method]);
      }
      if(to===launcher)return factory.encodeFunctionResult('vaultOf',[vault]);
      const fn=reader.getFunction(data.slice(0,10));
      return reader.encodeFunctionResult(fn,[values[fn.name]]);
    },
    async getLogs({address,fromBlock,toBlock}){
      assert.equal(address,launcher);assert.equal(fromBlock,0);assert.equal(toBlock,0);
      return [{address,...factory.encodeEventLog('Launched',[creator,token,vault,ZeroHash]),blockNumber:0}];
    },
    async send(method,[arg]){
      if(method==='eth_getLogs')return readLogs(arg.address,arg.topics,Number(arg.fromBlock),Number(arg.toBlock));
      if(method==='eth_getBlockByNumber')return blocks[Number(arg)];
      assert.equal(method,'eth_getTransactionReceipt');
      const header=blocks.find(block=>block.transactions[0]===arg);
      return {blockHash:header.hash,blockNumber:header.number,transactionHash:arg,transactionIndex:0,
        logs:logs.filter(log=>log.blockNumber===header.number)};
    }
  };
  provider.provider=provider;
  const readLogs=async(_token,_topics,lo,hi)=>logs.filter(l=>l.blockNumber>=lo && l.blockNumber<=hi).reverse();
  return {token,vault,sidecar,provider,readLogs,chainId,week,activationTime:week+20,launchBlock:0,funded};
}

test('replays legacy balances at opt-in, pays an exited holder, excludes custody and next-week transfers',async()=>{
  const result=await buildHolderDistribution(fixture());
  assert.deepEqual([...result.entries.keys()], [a,b].map(x=>x.toLowerCase()));
  assert.equal(result.totalWeight,2n*BigInt(end-week-20));
  assert.equal(result.entries.get(a.toLowerCase()).amount,50n);
  assert.equal(result.entries.get(b.toLowerCase()).amount,50n);
});

test('closed allocations require the safe chain and replayed token supply',async()=>{
  let input=fixture();
  const get=input.provider.getBlock;
  input.provider.getBlock=tag=>get(tag==='safe'?3:tag);
  await assert.rejects(buildHolderDistribution(input),/safe Elysium/);
  input=fixture();
  const read=input.readLogs;
  input.readLogs=async(...args)=>(await read(...args)).filter(l=>l.blockNumber!==0 || l.logIndex!==0);
  await assert.rejects(buildHolderDistribution(input),/Incomplete token transfer history/);
});

test('payout roots conserve wei, are reproducible and bind each proof to the contract, week, chain and holder',()=>{
  const accounts=Array.from({length:7},(_,i)=>addr(100+i).toLowerCase());
  const weights=accounts.map((account,i)=>[account,BigInt(i+1)]);
  const result=holderTree(new Map(weights),19n,chainId,sidecar,week);
  assert.equal(holderTree(new Map([...weights].reverse()),19n,chainId,sidecar,week).root,result.root);
  assert.equal([...result.entries.values()].reduce((s,e)=>s+e.amount,0n),19n);
  for(const [account,{amount,proof}] of result.entries) {
    const data=AbiCoder.defaultAbiCoder().encode(['uint256','address','uint256','address','uint256'],[chainId,sidecar,week,account,amount]);
    const root=proof.reduce((value,sibling)=>keccak256(concat([value,sibling].sort())),keccak256(keccak256(data)));
    assert.equal(root,result.root);
  }
  const tiny=holderTree(new Map(accounts.map(x=>[x,1n])),1n,chainId,sidecar,week);
  assert.deepEqual([...tiny.entries.keys()],[accounts[0]]);
  assert.equal(holderTree(new Map(),19n,chainId,sidecar,week).root,ZeroHash);
});

test('dense transfer blocks use full receipts when the log endpoint truncates its response',async()=>{
  const input=fixture();
  const original=input.readLogs;
  const expected=await buildHolderDistribution(input);
  input.readLogs=async(...args)=>{
    const [, ,from,to]=args;
    if (from<=3 && to>=3) throw Error('too many results');
    return original(...args);
  };
  const getBlock=input.provider.getBlock;
  input.provider.getBlock=async tag=>({...await getBlock(tag),transactions:['tx']});
  input.provider.getTransactionReceipt=async()=>({blockHash:(await getBlock(3)).hash,logs:await original(token,[],3,3)});
  assert.equal((await buildHolderDistribution(input)).root,expected.root);
});


// Captured from the existing public entry points on cdb6fdb before extracting the fold.
// Both holders have 604780 token-seconds. Address order awards the 101st wei to A.
const examples=[
  {name:'holder payouts',build:input=>buildHolderDistribution(input),
    root:'0x6e83e6c5f387c0d51a61bd23163e0430daa86e840bed58506179ad54c371cee9',
    proofA:'0xd3dc5522c0e8da67c8d7f5482af071e6bea610e5711642a91b307bb9eadd7e65',
    proofB:'0xcf55f91fa78a151ba4993e268c87301a367cd6408edd54f706ffe774610efb12'},
  {name:'Tithe',build:input=>giftDistribution({...input,chamber:giftAddress}),
    root:'0x1e3f6aece94d4e0804022b7d71503c04534dc505c86f2737dd1b778e0249cf83',
    proofA:'0xda77da8ae36a76478c009b6a22790fa924b146c38970a4e36770baef40a16d98',
    proofB:'0x02e58fb29b0caf2edcfa6039969d93d831090332ecac90eca06684c7393efd9a'}
];
for(const {name,build,root,proofA,proofB} of examples){
  test(name+' reproduces the recorded claims from indexed logs and independent receipts',async()=>{
    for(const custodyOnly of [false,true]){
      const primary=fixture({funded:101n,custodyOnly}), witness=fixture({funded:101n,custodyOnly});
      const indexed=await build({...primary,history:auditHistory(null)});
      const receipts=await build({...witness,history:auditHistory(witness.provider,rpcHeaders(primary.provider))});
      const manifest=checkedManifest([indexed,receipts],101n);
      assert.equal(manifest.root,custodyOnly?ZeroHash:root);
      assert.equal(manifest.totalTokenSeconds,custodyOnly?'0':'1209560');
      assert.deepEqual(manifest.claims,custodyOnly?[]:[
        {holder:a.toLowerCase(),amountWei:'51',proof:[proofA]},
        {holder:b.toLowerCase(),amountWei:'50',proof:[proofB]}
      ]);
      if(!custodyOnly){
        const omitted=fixture({funded:101n});
        const [logs,rpc]=[omitted.readLogs,omitted.provider.send];
        // Drop an excluded-to-excluded transfer: claims and supply still match.
        const withoutCustody=rows=>rows.filter(log=>log.blockNumber!==1);
        omitted.readLogs=async(...args)=>withoutCustody(await logs(...args));
        omitted.provider.send=async(method,args)=>method==='eth_getLogs'?withoutCustody(await rpc(method,args)):rpc(method,args);
        const wrong=await build({...omitted,history:auditHistory(null)});
        assert.equal(wrong.root,root);
        assert.throws(()=>checkedManifest([wrong,receipts],101n),/history differs/);
      }
    }
  });
}


test('weekly weights account for an exited holder, pre-activation balances and custody without RPC',()=>{
  const start=week+20, ledger=weeklyHolderWeights({start,end,excluded:[manager,reserve]});
  ledger.transfer({from:ZeroAddress,to:manager,value:100n},start);
  ledger.transfer({from:manager,to:a,value:1n},start);
  ledger.transfer({from:manager,to:b,value:2n},start);
  ledger.transfer({from:manager,to:reserve,value:40n},start);
  ledger.transfer({from:b,to:manager,value:2n},start+302390);
  assert.deepEqual([...ledger.finish(100n)],[[a.toLowerCase(),604780n],[b.toLowerCase(),604780n]]);
});

test('both callers reject a changed close or a mismatched historical supply',async()=>{
  for(const {build} of examples){
    const reorg=fixture(),getBlock=reorg.provider.getBlock;
    let historyRead=false;
    reorg.provider.getBlock=async tag=>{
      const block=await getBlock(tag);
      // Binary search and the initial anchor also read the close. Switch after replay.
      return tag===3 && historyRead?{...block,hash:id('changed close')}:block;
    };
    // Mark completion of transfer acquisition before the close is re-checked.
    const logReader=reorg.readLogs,send=reorg.provider.send;
    reorg.readLogs=async(...args)=>{const rows=await logReader(...args);historyRead=true;return rows;};
    reorg.provider.send=async(method,args)=>{
      const rows=await send(method,args);
      if(method==='eth_getLogs')historyRead=true;
      return rows;
    };
    await assert.rejects(build(reorg),/verify the weekly token history/);
    const wrongSupply=fixture(),read=wrongSupply.provider.call;
    wrongSupply.provider.call=tx=>tx.to===token && tx.data===reader.getFunction('totalSupply').selector?
      reader.encodeFunctionResult('totalSupply',[101n]):read(tx);
    await assert.rejects(build(wrongSupply),/verify the weekly token history/);
  }
});

test('production dust ties use lowercase address ordering even when checksum strings sort differently',()=>{
  const first=addr(160), second=addr(161), ledger=weeklyHolderWeights({start:0,end:1,excluded:[]});
  assert(first>second);
  ledger.transfer({from:ZeroAddress,to:second,value:1n},0);
  ledger.transfer({from:ZeroAddress,to:first,value:1n},0);
  const tree=holderTree(ledger.finish(2n),1n,chainId,sidecar,week);
  assert.deepEqual([...tree.entries.keys()],[first.toLowerCase()]);
});
