import test from 'node:test';
import assert from 'node:assert/strict';
import {Interface,ZeroAddress,getAddress,toBeHex} from 'ethers';
import registryAbi from '../sdk/ChamberRegistry.json' with {type:'json'};
import {chamberSnapshot} from '../website/app/chamber-discovery.js';

const address=n=>getAddress(toBeHex(n,20)), token=address(1), creator=address(2), funder=address(3);
const abi=new Interface([...registryAbi,'function registry() view returns(address)','function launchBlock() view returns(uint256)']);
const releases=[{factory:address(10),block:100,chamberVersion:1},{factory:address(20),block:200,chamberVersion:1}];
function fixture(kinds,{missing=[],faulty=[]}={}){
  const calls=[];
  const runner={
    async call({to,data,blockTag}){
      const name=abi.parseTransaction({data}).name;
      const id=Number(BigInt(to)),index=Math.floor(id/10)-1;
      assert(blockTag>=releases[index].block);
      calls.push({name,index,blockTag});
      if(name==='registry' && faulty.includes(index))throw Error('unavailable');
      const kind=kinds[index];
      const value={registry:address((index+1)*10+1),chamberOf:kind?address((index+1)*10+2):ZeroAddress,
        kindOf:kind,launchBlock:releases[index].block};
      return abi.encodeFunctionResult(name,[value[name]]);
    },
    async getLogs({address:registry,fromBlock,toBlock,topics}){
      const index=registry===address(11)?0:1;
      assert.equal(fromBlock,releases[index].block);assert.equal(toBlock,fromBlock);
      const {topics:actual,data}=abi.encodeEventLog('ChamberBound',[token,creator,address((index+1)*10+2),2,3000,funder,false]);
      assert.equal(topics[1],actual[1]);assert.equal(topics[3],actual[3]);
      return missing.includes(index)?[]:[{address:registry,data,topics:actual,blockNumber:fromBlock}];
    }
  };
  runner.provider=runner;
  return {calls,at:block=>chamberSnapshot(runner,releases,token,block)};
}

test('a dashboard snapshot selects newest binding and oldest event-backed Tithe with one read per candidate',async()=>{
  for(const kinds of [[2,1],[2,2],[2,0]]){
    const {at,calls}=fixture(kinds), snapshot=at(250);
    const [current,tithe]=await Promise.all([snapshot.newest(),snapshot.tithe()]);
    assert.equal(current.release,kinds[1]?releases[1]:releases[0]);
    assert.equal(tithe.release,releases[0]);assert.equal(tithe.event.funder,funder);
    assert.equal(tithe.event.dedicationBps,3000n);
    for(const index of [0,1])for(const name of ['registry','chamberOf'])
      assert.equal(calls.filter(c=>c.index===index && c.name===name).length,1);
    assert(calls.every(c=>c.blockTag===250));
  }
});

test('absence, missing Tithe evidence and a release deployed after the selected block',async()=>{
  const {at,calls}=fixture([2,2],{missing:[0]});
  const early=at(99);
  assert.deepEqual(await Promise.all([early.newest(),early.tithe()]),[null,null]);assert.equal(calls.length,0);
  assert.equal(await at(150).tithe(),null);
  assert.equal((await at(250).tithe()).release,releases[1]);
  const none=fixture([0,0]).at(250);
  assert.deepEqual(await Promise.all([none.newest(),none.tithe()]),[null,null]);
});

test('an older registry failure cannot displace a newer valid Relics binding and a new snapshot retries',async()=>{
  const faulty=[0], {at}=fixture([2,1],{faulty});
  const first=at(250);
  assert.equal((await first.newest()).kind,1);
  await assert.rejects(first.tithe(),/unavailable/);
  faulty.pop();
  assert.equal((await at(251).tithe()).kind,2);
});
