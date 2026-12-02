import test from 'node:test';
import assert from 'node:assert/strict';
import {ZeroAddress,ZeroHash,encodeRlp,id,keccak256,toBeHex} from 'ethers';
import {independentArchives} from '../scripts/gift-archive-provider.mjs';
import {auditHistory} from '../scripts/gift-history.mjs';
import {checkedManifest,verifyGiftOrigin} from '../scripts/gift-publication.mjs';
import {holderTree} from '../sdk/holder-distribution.mjs';
import {v4,verifyV4} from '../scripts/v4-predecessor.mjs';

const token='0x0000000000000000000000000000000000000011';
const topic=id('Transfer(address,address,uint256)');
const tx=id('tx');
const header=(number,transactions=[],hit=false)=>({
  number,hash:id('block'+number),parentHash:id('block'+(number-1)),timestamp:number,
  transactions,logsBloom:toBeHex(hit?(1n<<2048n)-1n:0,256)
});
const blocks=[header(0),header(1,[tx],true),header(2)];
const transfer={address:token,topics:[topic],data:'0x',blockHash:blocks[1].hash,blockNumber:'0x1',transactionIndex:'0x0',transactionHash:tx,logIndex:'0x0'};
const receipt={transactionHash:tx,transactionIndex:'0x0',blockHash:blocks[1].hash,blockNumber:'0x1',logs:[transfer]};
const end={first:0,begin:0,last:2,closeHash:blocks[2].hash,excluded:[]};
function fixture(headers=blocks,receipts=receipt) {
  let reads=0;
  return {get reads(){return reads},async send(method,[arg]){
    if(method==='eth_getBlockByNumber')return headers[Number(arg)];
    assert.equal(method,'eth_getTransactionReceipt');assert.equal(arg,tx);
    reads++;return receipts;
  }};
}
async function audit(provider) {
  const history=auditHistory(provider);
  for await(const page of history.receiptPages(token,[topic],0,2))
    for(const log of page)history.observe(log,log.blockTimestamp);
  return history.finish(end);
}
test('independent header and receipt history matches each indexed transfer and skips bloom-negative blocks',async()=>{
  const source=fixture();
  const expected=auditHistory(null);
  expected.observe(transfer,1);
  assert.deepEqual(await audit(source),expected.finish(end));
  assert.equal(source.reads,1);
});
test('historical witness rejects gaps, orphaned headers and transaction or log-position mismatches',async()=>{
  await assert.rejects(audit(fixture([blocks[0],null,blocks[2]])),/Incomplete canonical/);
  await assert.rejects(audit(fixture([blocks[0],blocks[1],{...blocks[2],parentHash:id('other')}])),/ancestry/);
  await assert.rejects(audit(fixture(blocks,{...receipt,transactionHash:id('other')})),/receipt/);
  await assert.rejects(audit(fixture(blocks,{...receipt,logs:[{...transfer,logIndex:'0x4'}]})),/ordering/);
});
test('publisher withholds calldata on an omitted transfer, a changed field, accounting disagreement or missing proof',async()=>{
  const witness=await audit(fixture());
  const tree=holderTree(new Map([[token,9n]]),13n,99901n,token,345600);
  const verified={...tree,history:witness};
  for(const logs of [[],[{...transfer,data:'0x01'}],[{...transfer,transactionHash:id('other')}]]) {
    const history=auditHistory(null);
    for(const log of logs)history.observe(log,1);
    assert.throws(()=>checkedManifest([{...tree,history:history.finish(end)},verified],13n),/history differs/);
  }
  assert.throws(()=>checkedManifest([verified,verified],14n),/conserve/);
  assert.throws(()=>checkedManifest([verified,{...verified,entries:new Map()}],13n),/manifests differ/);
  assert.equal(checkedManifest([verified,verified],13n).claims[0].amountWei,'13');
  const empty={...holderTree(new Map(),13n,99901n,token,345600),history:witness};
  assert.deepEqual(checkedManifest([empty,empty],13n).claims,[]);
});
test('release origin and V4 regression checks fail closed on a different runtime or chain',async()=>{
  const fake={getNetwork:async()=>({chainId:99901n}),getBlock:async()=>({number:20000000,hash:v4.blockHash}),getCode:async()=>'0x'};
  await assert.rejects(verifyGiftOrigin(fake,{chamber:token,vault:ZeroAddress,launchBlock:1}),/anchor mismatch|runtime mismatch/);
  await assert.rejects(verifyV4(fake),/runtime pin/);
  assert(v4.stakingVersion===1 && !v4.chamberVersion);
});

test('bulk headers authenticate blooms, ancestry and the close anchor before returning a manifest',async()=>{
  const nonce='0x0000000000000000';
  function make(number,parentHash){
    const logsBloom=blocks[number].logsBloom,quantity=number?toBeHex(number):'0x';
    const fields=[parentHash,ZeroHash,ZeroAddress,ZeroHash,ZeroHash,ZeroHash,logsBloom,
      '0x',quantity,'0x01','0x',quantity,'0x',ZeroHash,nonce,'0x01'];
    return {number,parentHash,sha3Uncles:ZeroHash,miner:ZeroAddress,stateRoot:ZeroHash,
      transactionsRoot:ZeroHash,receiptsRoot:ZeroHash,logsBloom,difficulty:0,gasLimit:1,gasUsed:0,
      timestamp:number,extraData:'0x',mixHash:ZeroHash,nonce,baseFeePerGas:1,
      hash:keccak256(encodeRlp(fields)),transactions:[]};
  }
  const start=make(0,ZeroHash),middle=make(1,start.hash),close=make(2,middle.hash);
  const canonical={...middle,transactions:[tx]},reads=[];
  async function scan(pages,witnessBlock=canonical,anchor=close.hash){
    const witness={async send(method,[arg]){
      reads.push(method);
      if(method==='eth_getBlockByNumber'){assert.equal(Number(arg),1);return witnessBlock;}
      assert.equal(method,'eth_getTransactionReceipt');assert.equal(arg,tx);
      return {...receipt,blockHash:middle.hash,logs:[{...transfer,blockHash:middle.hash}]};
    }};
    const history=auditHistory(witness,async function*(){yield* pages;});
    for await(const page of history.receiptPages(token,[topic],0,2))
      for(const log of page)history.observe(log,log.blockTimestamp);
    return history.finish({...end,closeHash:anchor});
  }
  assert.equal((await scan([[start],[middle,close]])).transfers,1);
  assert.deepEqual(reads,['eth_getBlockByNumber','eth_getTransactionReceipt']);
  for(const override of [{logsBloom:start.logsBloom},{timestamp:2}]){
    await assert.rejects(scan([[start,{...middle,...override},close]]),/hash mismatch/);
  }
  await assert.rejects(scan([[start],[make(1,ZeroHash),close]]),/ancestry/);
  await assert.rejects(scan([[start],[close]]),/Incomplete canonical/);
  await assert.rejects(scan([[start,middle]]),/Incomplete canonical header range/);
  await assert.rejects(scan([[start,middle,close]],{...canonical,hash:ZeroHash}),/does not match/);
  await assert.rejects(scan([[start,middle,close]],canonical,ZeroHash),/anchor/);
});

test('archive configuration errors omit private endpoints',()=>{
  for(const witness of ['private-setting','https://example.org/private-setting','file:///private-setting']){
    assert.throws(()=>independentArchives('https://example.org',witness,99901),error=>
      error.message.includes('distinct origins') && !error.message.includes('private-setting') && !error.cause);
  }
});
