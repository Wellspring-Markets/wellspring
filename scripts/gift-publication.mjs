import {strict as assert} from 'node:assert';
import {Contract,ZeroAddress,ZeroHash,getAddress,keccak256} from 'ethers';
import mainnet from '../ops/elysium-mainnet.json' with {type:'json'};
import registryAbi from '../sdk/ChamberRegistry.json' with {type:'json'};
import giftAbi from '../sdk/GiftChamber.json' with {type:'json'};
import {launchAbi} from '../sdk/index.mjs';
import {giftDistribution} from '../sdk/gift-distribution.mjs';
import {v4} from './v4-predecessor.mjs';
import {auditHistory} from './gift-history.mjs';
import {rpcHeaders} from './gift-headers.mjs';

assert.equal(mainnet.adapterPin.address,mainnet.giftFactory);
const production = mainnet;
export const verifyGiftOrigin=(provider,input)=>verifyOrigin(provider,input,production);

async function verifyOrigin(provider,{chamber,vault,launchBlock},release) {
  const [network,safe]=await Promise.all([provider.getNetwork(),provider.getBlock('safe')]);
  assert.equal(network.chainId,BigInt(release.chainId),'Incorrect publication chain');
  assert(safe && safe.number>=release.block,'V5 release is not safe');
  const at={blockTag:safe.number};
  const gift=new Contract(chamber,giftAbi,provider);
  const registry=new Contract(release.registry,registryAbi,provider);
  const factory=new Contract(release.factory,['function registry() view returns(address)'],provider);
  const pins=[{address:release.factory,...release},release.adapterPin];
  await Promise.all(pins.map(async pin=>{
    const [anchor,code]=await Promise.all([provider.getBlock(pin.block),provider.getCode(pin.address,safe.number)]);
    assert.equal(anchor?.hash,pin.blockHash,'Release anchor mismatch');
    assert.equal(keccak256(code),pin.runtimeHash,'Release runtime mismatch');
  }));
  const [registryAddress,registryOwner,adapter,legacy,token,creator,funder,publisher,verifier,giftBlock,expired,recipient]=await Promise.all([
    factory.registry(at),registry.launcher(at),registry.factories(2,at),registry.legacyFactory(at),gift.token(at),
    gift.creator(at),gift.budget(at),gift.publisher(at),gift.verifier(at),gift.launchBlock(at),gift.expired(at),gift.recipient(at)
  ]);
  assert.equal(registryAddress,release.registry);assert.equal(registryOwner,release.factory);
  assert.equal(adapter,release.giftFactory);assert.equal(legacy,v4.factory);
  assert.equal(publisher,getAddress(process.env.GIFT_PUBLISHER_ADDRESS));assert.equal(verifier,release.giftVerifier);
  assert(expired && recipient===ZeroAddress,'Gift is not in permanent holder fallback');
  assert.equal(await registry.chamberOf(token,at),chamber,'Unregistered Gift');
  assert.equal(await registry.kindOf(token,at),2n,'Wrong Chamber kind');
  const boundBlock=Number(giftBlock);
  assert(Number.isSafeInteger(boundBlock) && boundBlock>=release.block && boundBlock<=safe.number);
  const bindings=await registry.queryFilter(registry.filters.ChamberBound(token,creator,chamber),boundBlock,boundBlock);
  assert.equal(bindings.length,1,'Expected a unique registered binding');
  const binding=bindings[0],args=binding.args;
  assert(!binding.removed && args.kind===2n && args.funder===funder && args.dedicationBps>0n && args.dedicationBps<=10000n);
  const origin=args.voluntary?v4:release;
  assert(Number.isSafeInteger(launchBlock) && launchBlock>=origin.block && launchBlock<=boundBlock);
  const pad=new Contract(origin.factory,launchAbi,provider);
  const strategy=new Contract(vault,['function launcher() view returns(address)','function creatorBudget() view returns(address)','function token() view returns(address)'],provider);
  const [code,registered,strategyOwner,asset,budget,launches,originAnchor]=await Promise.all([
    provider.getCode(origin.factory,safe.number),pad.vaultOf(token,at),strategy.launcher(at),strategy.token(at),strategy.creatorBudget(at),
    pad.queryFilter(pad.filters.Launched(creator,token,vault),launchBlock,launchBlock),provider.getBlock(origin.block)
  ]);
  assert.equal(keccak256(code),origin.runtimeHash);assert.equal(originAnchor?.hash,origin.blockHash);
  assert.equal(registered,vault);assert.equal(strategyOwner,origin.factory);assert.equal(asset,token);
  assert.equal(launches.length,1,'Expected a unique original launch');
  assert(!launches[0].removed);
  if(args.voluntary){
    const source=new Contract(funder,['function registry() view returns(address)','function budget() view returns(address)','function creator() view returns(address)','function chamber() view returns(address)'],provider);
    assert.deepEqual(await Promise.all([source.registry(at),source.budget(at),source.creator(at),source.chamber(at)]),[release.registry,budget,creator,chamber]);
  }else{
    assert.equal(funder,budget);assert.equal(boundBlock,launchBlock);assert.equal(binding.transactionHash,launches[0].transactionHash);
  }
  for(const event of [binding,launches[0]]){
    const [block,receipt]=await Promise.all([provider.getBlock(event.blockNumber),provider.getTransactionReceipt(event.transactionHash)]);
    assert.equal(block?.hash,event.blockHash);assert.equal(receipt?.blockHash,event.blockHash);
    assert(receipt.status===1 && receipt.logs.some(log=>log.index===event.index && log.address===event.address &&
      log.data===event.data && JSON.stringify(log.topics)===JSON.stringify(event.topics)),'Event missing from canonical receipt');
  }
  return {chainId:release.chainId,factory:release.factory,registry:release.registry,adapter,originFactory:origin.factory,
    token,creator,vault,chamber,funder,publisher,verifier,voluntary:args.voluntary,launchBlock,
    launchHash:launches[0].transactionHash,boundBlock,bindingHash:binding.transactionHash};
}

export function checkedManifest(trees,funded) {
  const [primary,witness]=trees;
  assert.deepEqual(primary.history,witness.history,'Canonical receipt history differs from indexed transfers');
  assert.equal(primary.root,witness.root,'Allocation roots differ');
  assert.equal(primary.totalWeight,witness.totalWeight,'Token-seconds disagree');
  const rows=tree=>[...tree.entries].map(([holder,{amount,proof}])=>({holder,amountWei:String(amount),proof}));
  const claims=rows(primary);
  assert.deepEqual(claims,rows(witness),'Allocation manifests differ');
  const payable=claims.reduce((sum,row)=>sum+BigInt(row.amountWei),0n);
  assert(funded>0n && (primary.totalWeight>0n ? payable===funded && primary.root!==ZeroHash :
    payable===0n && primary.root===ZeroHash),'Allocation does not conserve funding');
  return {history:primary.history,totalTokenSeconds:String(primary.totalWeight),root:primary.root,claims};
}

export const publication=(primary,witness,input,headers=rpcHeaders(primary))=>reviewWeek(primary,witness,input,production,headers);

async function reviewWeek(primary,witness,input,release,headers=rpcHeaders(primary)) {
  const config={...input,chamber:getAddress(input.chamber),vault:getAddress(input.vault)};
  const providers=[primary,witness];
  const origins=await Promise.all(providers.map(provider=>verifyOrigin(provider,config,release)));
  assert.deepEqual(origins[0],origins[1],'Independent archives disagree on the Gift binding');
  const trees=await Promise.all(providers.map((provider,i)=>giftDistribution({provider,...config,history:auditHistory(i===1?provider:null,i===1?headers:undefined)})));
  const gifts=providers.map(provider=>new Contract(config.chamber,giftAbi,provider));
  const epochs=await Promise.all(gifts.map(gift=>gift.epochs(config.week)));
  for(const epoch of epochs)assert(epoch.funded>0n && epoch.paid===0n && epoch.root===ZeroHash && !epoch.rolled,'Unfunded or already settled week');
  assert.equal(epochs[0].funded,epochs[1].funded,'Epoch funding disagreement');
  const manifest=checkedManifest(trees,epochs[0].funded);
  return {format:'wellspring-gift-week-v2',...origins[0],week:String(config.week),fundedWei:String(epochs[0].funded),...manifest,
    action:trees[0].totalWeight?'publish':'rollover',to:config.chamber,value:'0',
    calldata:gifts[0].interface.encodeFunctionData('settleWeek',[config.week,manifest.root])};
}
