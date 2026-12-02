import test from 'node:test';
import assert from 'node:assert/strict';
import {getAddress,Interface,parseEther,ZeroAddress} from 'ethers';
import {resolveChamberFunding} from '../website/edition/funding.js';
import {fundingDescription,editionRecipient} from '../website/edition/terms.js';
import {budgetReview} from '../website/my-launches/fee-review.js';

const address=id=>getAddress('0x'+String(id).padStart(40,'0'));
const binding={chamber:address(1),registry:address(2),release:{factory:address(3)}};
const token=address(4),vault=address(5),budgetAddress=address(6),wrapper=address(7),legacy=address(8);
const abi=new Interface(['function vaultOf(address) view returns(address)','function funder() view returns(address)','function isOpen() view returns(bool)',
  'function dedicationBps() view returns(uint16)','function chamber() view returns(address)','function registry() view returns(address)',
  'function budget() view returns(address)','function creatorBudget() view returns(address)','function legacyFactory() view returns(address)']);
function fundingReader(voluntary,failLegacyRead=false,kind=1){
  return {async call({to,data}){
    const method=abi.parseTransaction({data}).name;
    const responses={
      [binding.release.factory]:{vaultOf:voluntary?ZeroAddress:vault},[legacy]:{vaultOf:vault},
      [binding.registry]:{legacyFactory:legacy},[binding.chamber]:{isOpen:true,[kind===2?'budget':'funder']:voluntary?wrapper:budgetAddress},
      [vault]:{creatorBudget:budgetAddress},[budgetAddress]:{chamber:binding.chamber,dedicationBps:5000},
      [wrapper]:{chamber:binding.chamber,dedicationBps:5000,registry:binding.registry,budget:budgetAddress}
    };
    if(failLegacyRead && method==='budget')throw Error('temporary RPC error');
    assert(Object.hasOwn(responses[to],method));
    return abi.encodeFunctionResult(method,[responses[to][method]]);
  }};
}
test('both funding modes require matching registry, launch budget and Chamber identities',async()=>{
  for(const voluntary of [false,true]){
    const terms=await resolveChamberFunding(fundingReader(voluntary),binding,token,123);
    assert.equal(terms.voluntary,voluntary);assert.equal(terms.budget,budgetAddress);
    assert.equal(terms.sourceAddress,voluntary?wrapper:budgetAddress);
  }
  await assert.rejects(resolveChamberFunding(fundingReader(true,true),binding,token,123),/temporary RPC error/);
  assert.match(fundingDescription(null,false,2n,8000n),/Funding source unavailable/);
});
test('native and voluntary Tithe funding match the event and the Tithe budget getter',async()=>{
  for(const voluntary of [true,false]){
    const reader=fundingReader(voluntary,false,2);
    const event={voluntary,funder:voluntary?wrapper:budgetAddress,dedicationBps:5000n};
    const tithe={...binding,kind:2,event};
    const funding=await resolveChamberFunding(reader,tithe,token,123);
    assert.equal(funding.sourceAddress,event.funder);
    for(const replacement of [{voluntary:!voluntary},{funder:legacy},{dedicationBps:100n}]){
      await assert.rejects(resolveChamberFunding(reader,{...tithe,event:{...event,...replacement}},token,123),/Tithe funding event/);
    }
  }
});
test('the public terms describe effective zero-holder and closed-series routing',()=>{
  const funding={voluntary:true,dedicationBps:5000n};
  assert.match(fundingDescription(funding,false,0n,8000n),/all Chamber funding goes to redemption/);
  assert.match(fundingDescription(funding,false,1n,8000n),/20% rewards/);
  const closed=fundingDescription(funding,true,0n,8000n);
  assert.match(closed,/New creator fees go to the creator/);
  assert.doesNotMatch(closed,/50%/);
});
test('the Edition transfer form excludes the zero address, retirement address and series',()=>{
  for(const sink of [ZeroAddress,'0x000000000000000000000000000000000000dead',binding.chamber])
    assert.throws(()=>editionRecipient(sink,binding.chamber),/cannot/);
  assert.equal(editionRecipient(' '+address(9)+' ',binding.chamber),address(9));
});
const fixed={open:true,voluntary:false,dedicationBps:5000n};
const budget={rate:2500n,rewardRate:2000n,cap:parseEther('1000'),spent:0n,queued:parseEther('10')};
test('budget confirmation shows changed fee shares, zero residual and released reservations',()=>{
  const update=budgetReview(budget,fixed,'setRewardRate',[7500n]);
  assert.match(update,/Current split — liquidity 25.0 HYPE, staking 20.0 HYPE, Chamber 27.5 HYPE, creator 27.5 HYPE/);
  assert.match(update,/Proposed split — liquidity 25.0 HYPE, staking 75.0 HYPE, Chamber 0.0 HYPE, creator 0.0 HYPE/);
  assert.match(update,/Chamber receives zero/);
  const pause=budgetReview(budget,fixed,'setBudget',[0n,budget.cap]);
  assert.match(pause,/10.0 HYPE of queued liquidity, including 5.0 HYPE for the Chamber/);
});
test('direct V4 claiming and closure have distinct funding terms',()=>{
  const voluntary={...fixed,voluntary:true};
  assert.match(budgetReview(budget,voluntary,'claim',[]),/receive zero/);
  assert.equal(budgetReview(budget,fixed,'claim',[]),'');
  assert.equal(budgetReview(budget,{...voluntary,open:false},'claim',[]),'');
  assert.match(budgetReview(budget,{...fixed,open:false},'setRewardRate',[5000n]),/Chamber is closed/);
});
