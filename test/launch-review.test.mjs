import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {Interface, ZeroHash, id} from 'ethers';
import {launchAbi, montra, network} from '../sdk/index.mjs';
import factoryV2 from '../sdk/WellspringV2.json' with {type:'json'};
import {prepareWebsiteLaunch} from '../website/launch/transaction.js';
import {matchesLaunchReview} from '../website/launch/review.js';

const account = '0x'+'ab'.repeat(20);
const factory = '0x'+'cd'.repeat(20);
const tx = {chainId:99901, to:factory, value:12n, data:'0xabcdef'};
const reviewed = {account, tx};

test('only the reviewed wallet and the same prepared launch can proceed', () => {
  assert.equal(matchesLaunchReview(null, account, tx), false);
  assert.equal(matchesLaunchReview(reviewed, account, {...tx}), true);
  assert.equal(matchesLaunchReview(reviewed, factory, tx), false);
  for (const change of [{chainId:1}, {to:account}, {value:13n}, {data:'0xabcd00'}]) {
    assert.equal(matchesLaunchReview(reviewed, account, {...tx,...change}), false);
  }
});

test('equivalent hex casing preserves the reviewed addresses and calldata', () => {
  const upperHex = hex => '0x'+hex.slice(2).toUpperCase();
  assert.equal(matchesLaunchReview(reviewed, upperHex(account), {...tx,to:upperHex(factory),data:upperHex(tx.data)}), true);
});

// Resolve the browser's shared error class at its public URL when exercising the browser module in Node.
const browserPath = registerHooks({resolve(specifier, context, next) {
  const path = specifier === '/app/user-message.js' ? new URL('../website/app/user-message.js', import.meta.url).href : specifier;
  return next(path, context);
}});
const {prepareLaunchReview} = await import('../website/launch/quote.js');
browserPath.deregister();

const launch = new Interface(factoryV2);
const registry = new Interface(montra.LaunchpadRegistry);
const market = new Interface(montra.LaunchFactory);
const batch = new Interface(['function aggregate3Value((address target,bool allowFailure,uint256 value,bytes callData)[]) payable returns ((bool success, bytes returnData)[])']);
const token = new Interface(['function balanceOf(address) view returns(uint256)']);
const marketAddress = '0x'+'56'.repeat(20);
const asset = '0x'+'78'.repeat(20);
const multicall = '0xca11bde05977b3631167028862be2a173976ca11';
const wellspringSuffix = '77656c6c737072696e670a0080218021802180218021802180218021';
const request = {name:'Review',symbol:'REV',profile:{logo:'',description:'',socials:{website:'',twitter:'',telegram:'',discord:'',extra:''}},
  metadataURI:'',salt:ZeroHash,creatorPremiumBps:100,firstBuy:10n,minFirstBuy:0n};

function reviewProvider(estimatedTokens=101n) {
  const probes=[], calls=[], gas=[];
  const provider = {
    getCode:async()=> '0x01', getNetwork:async()=>({chainId:BigInt(network.chainId)}), getBlockNumber:async()=>42,
    async call(tx) {
      const to=tx.to.toLowerCase();
      if (to===network.registry.toLowerCase()) {
        const {name}=registry.parseTransaction(tx);
        return registry.encodeFunctionResult(name,[name==='get'?marketAddress:id(name)]);
      }
      if (to===marketAddress) return market.encodeFunctionResult('launchFee',[2n]);
      if (to===multicall) {
        probes.push(tx);
        const [items]=batch.decodeFunctionData('aggregate3Value',tx.data);
        const created=new Interface(launchAbi).encodeFunctionResult('launch',[asset,factory]);
        const results=[[true,created]];
        if (items.length===2) results.push([true,token.encodeFunctionResult('balanceOf',[estimatedTokens])]);
        assert.ok(items[0].callData.endsWith(wellspringSuffix));
        assert.equal(launch.parseTransaction({data:items[0].callData}).args[0].minFirstBuy,1n);
        return batch.encodeFunctionResult('aggregate3Value',[results]);
      }
      assert.equal(to,factory);
      const {name}=launch.parseTransaction(tx);
      if (name==='montra') return launch.encodeFunctionResult(name,[marketAddress]);
      if (name==='creatorConfigId') return launch.encodeFunctionResult(name,[2n]);
      assert.equal(name,'launchWithCreatorFees');
      calls.push(tx);
      return '0x';
    },
    async estimateGas(tx) {gas.push(tx);return 12345n;}
  };
  return {provider,probes,calls,gas};
}

test('the quote rounds the protection up and simulates and prices the final transaction from the reviewed account', async()=>{
  const {provider,probes,calls,gas}=reviewProvider();
  const quote=await prepareLaunchReview(provider,factory,request,account);
  const signingTx = await prepareWebsiteLaunch(provider, factory, {...request, minFirstBuy:quote.minimum});
  assert.ok(signingTx.data.endsWith(wellspringSuffix));
  assert.deepEqual(signingTx, quote.tx);
  assert.equal(quote.estimate,101n);
  assert.equal(quote.minimum,100n);
  assert.equal(quote.gas,12345n);
  assert.equal(quote.account,account);
  assert.equal(quote.tx.value,12n);
  assert.equal(launch.parseTransaction(quote.tx).args[0].minFirstBuy,100n);
  assert.equal(probes.length,2);
  for (const probe of probes) assert.equal(probe.from,account);
  assert.deepEqual(calls,[{...quote.tx,from:account}]);
  assert.deepEqual(gas,calls);
});

test('a zero first buy and an explicit classic minimum skip the estimate and keep the requested minimum',async()=>{
  for(const [firstBuy,minFirstBuy] of [[0n,0n],[10n,87n]]) {
    const {provider,probes,calls,gas}=reviewProvider();
    const quote=await prepareLaunchReview(provider,factory,{...request,firstBuy,minFirstBuy},account);
    assert.equal(quote.minimum,minFirstBuy);
    assert.equal(quote.estimate,undefined);
    assert.equal(quote.tx.value,2n+firstBuy);
    assert.equal(launch.parseTransaction(quote.tx).args[0].minFirstBuy,minFirstBuy);
    assert.equal(probes.length,0);
    assert.deepEqual(calls,[{...quote.tx,from:account}]);
    assert.deepEqual(gas,calls);
  }
});

test('a zero-token opening buy stops before the final launch and gas estimate',async()=>{
  const {provider,calls,gas}=reviewProvider(0n);
  await assert.rejects(prepareLaunchReview(provider,factory,request,account),/opening buy returned zero tokens/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(gas,[]);
});
