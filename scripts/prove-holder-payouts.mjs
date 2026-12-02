// Run with node scripts/prove-holder-payouts.mjs. Every write targets a fresh loopback Anvil node.
import assert from 'node:assert/strict';
import {startFork} from './disposable-fork.mjs';
import {Contract, Wallet, ZeroAddress, ZeroHash, id, keccak256, parseEther, toQuantity} from 'ethers';
import release from '../ops/elysium-mainnet.json' with {type:'json'};
import {launchAbi, montra, network, prepareLaunch, resolveMontra, vaultAbi} from '../sdk/index.mjs';
import {deployHolderPayouts, holderPayoutAbi, holderPayoutAddress} from '../sdk/holder-contract.mjs';
import {buildHolderDistribution} from '../sdk/holder-distribution.mjs';

const weekLength = 7 * 86400;
const feeRate = 1250n;
const txOptions = {type: 0, gasPrice: 1000000000n};
const mined = async tx => (await tx).wait();
const splitAbi = ['function recipients() view returns(address[])','function shares() view returns(uint16[])',
  'function distribute() returns(uint256)','function owed(address) view returns(uint256)','function collect(address,uint256) returns(uint256)'];
const budgetAbi = ['function checkpoint()', 'function claimable() view returns(uint256)', 'function claim(address payable)',
  'function setBudget(uint16,uint256)', 'function rateBps() view returns(uint16)', 'function reserved() view returns(uint256)',
  'function setRewardRate(uint16)', 'function rewardBps() view returns(uint16)'];

async function proveVersion({rpc, url, deployment, addresses, wallets, creatorShare}) {
  const [creator, alice, bob, destination] = wallets;
  const split = deployment.feePolicyVersion === 2;
  const version = deployment.stakingVersion ? 4 : deployment.budgetVersion ? 3 : split ? 2 : 1;
  const routable = creatorShare;
  const title = 'PayoutV'+version+(creatorShare ? 'Fees' : 'Sponsored');
  const factory = new Contract(deployment.factory,launchAbi,creator);
  assert.equal(keccak256(await rpc.getCode(factory.target)), deployment.runtimeHash);
  const request = {name:title, symbol:title, metadataURI:'', profile:{logo:'',description:'',socials:{telegram:'',twitter:'',discord:'',website:'',extra:''}},
    salt:id(title), firstBuy:parseEther('0.15'), minFirstBuy:1n, ...(split && {creatorPremiumBps:creatorShare ? 100 : 0})};
  const receipt = await mined(creator.sendTransaction({...await prepareLaunch(rpc,factory.target,request), ...txOptions}));
  const event = receipt.logs.filter(l => l.address===factory.target).map(l=>factory.interface.parseLog(l)).find(l=>l?.name==='Launched');
  const {token, vault, poolId} = event.args;
  assert.equal(event.args.creator,creator.address);
  const asset = new Contract(token,['function transfer(address,uint256) returns(bool)','function balanceOf(address) view returns(uint256)',
    'function allowance(address,address) view returns(uint256)'],creator);
  const strategy = new Contract(vault,[...vaultAbi,'function splitter() view returns(address)','function creatorBudget() view returns(address)'],rpc);
  const hook = new Contract(await strategy.hook(),[...montra.LaunchHook,'function recipientOf(bytes32) view returns(address)'],rpc);
  const lens = new Contract(addresses.LENS,['function feeBreakdown(address,bytes32) view returns(uint24,uint24,uint24,uint24,uint256)'],rpc);
  const splitter = split ? new Contract(await strategy.splitter(),splitAbi,creator) : null;
  const budget = creatorShare && version>=3 ? new Contract(await strategy.creatorBudget(),budgetAbi,creator) : null;
  if (budget) await mined(budget.setBudget(2500,parseEther('10'),txOptions));
  if (budget && version===4) await mined(budget.setRewardRate(1000,txOptions));
  async function feePolicy() {
    const [recipient,curve,key] = await Promise.all([hook.recipientOf(poolId),lens.feeBreakdown(hook.target,poolId),hook.poolKey(poolId)]);
    return {recipient, curve:Array.from(curve), key:Array.from(key), vault:await factory.vaultOf(token),
      recipients:splitter ? Array.from(await splitter.recipients()) : [vault],
      shares:splitter ? Array.from(await splitter.shares()) : [10000n],
      liquidityRate:budget && await budget.rateBps(), stakingRate:budget && version===4 ? await budget.rewardBps() : 0n};
  }
  const original = await feePolicy();
  const address = holderPayoutAddress(factory.target,token,creator.address);
  async function checkBrowser(stage,week=null,distribution=null) {
    if (version!==1 || !process.env.HOLDER_PAYOUT_BROWSER) return;
    const snapshot=await rpc.send('evm_snapshot',[]);
    try {
      const {checkHolderPayoutBrowser}=await import(process.env.HOLDER_PAYOUT_BROWSER);
      await checkHolderPayoutBrowser({stage,rpc,url,factory:factory.target,token,vault,
        creator,holder:alice,bob,week,launchBlock:receipt.blockNumber,sidecar:address,distribution});
    } finally {assert(await rpc.send('evm_revert',[snapshot]));}
  }
  await checkBrowser('opt-in');
  await deployHolderPayouts(creator,factory.target,token,creator.address,receipt.blockNumber);
  const pool = new Contract(address,holderPayoutAbi,creator);
  assert.equal(await pool.creator(),creator.address);
  assert.equal(await pool.token(),token);
  assert.equal(await pool.activatedAt(),0n);
  assert.equal(await pool.feeSource(),budget?.target ?? (routable ? splitter.target : ZeroAddress));
  await assert.rejects(pool.connect(bob).activate.staticCall(0));
  if (!routable) await assert.rejects(pool.activate.staticCall(1));
  await mined(pool.activate(routable ? feeRate : 0,txOptions));
  if (!routable) await assert.rejects(pool.setRate.staticCall(1));
  assert.deepEqual(await feePolicy(),original);

  // Both wallets have held the same amount for half a week when Alice exits entirely.
  const allTokens = await asset.balanceOf(creator.address);
  assert(allTokens>0n);
  await mined(asset.transfer(alice.address,allTokens,txOptions));
  const period = Number(await pool.weekStart())+weekLength;
  await rpc.send('evm_setNextBlockTimestamp',[period]);
  await rpc.send('evm_mine',[]);
  if (routable) {
    // A real Montra trade accrues creator fees under the original policy. The first buy on its
    // own may have been distributed already when the creator configured a liquidity budget.
    const router = new Contract(addresses.ROUTER,montra.LaunchRouter,creator);
    const input=parseEther('0.15');
    await mined(router.swapExactIn([original.key,true,input,1,creator.address,period+300],{value:input,...txOptions}));
    let claimable;
    if (budget) {
      await mined(budget.checkpoint(txOptions));
      claimable=await budget.claimable();
      const reserved=await budget.reserved();
      assert(reserved>0n);
      await mined(budget.claim(address,txOptions));
      assert.equal(await budget.reserved(),reserved);
    } else {
      await mined(splitter.distribute(txOptions));
      claimable=await splitter.owed(creator.address);
      await mined(splitter.collect(address,claimable,txOptions));
    }
    assert(claimable>0n);
    const holderShare=claimable*feeRate/10000n;
    assert.equal((await pool.epochs(period)).funded,holderShare);
    assert.equal(await pool.creatorCredit(),claimable-holderShare);
    await mined(pool.withdrawCreator(destination.address,txOptions));
    assert.equal(await pool.creatorCredit(),0n);
  } else {
    await mined(pool.sponsor({value:parseEther('0.12'),...txOptions}));
    assert.equal((await pool.epochs(period)).funded,parseEther('0.12'));
  }
  await rpc.send('evm_setNextBlockTimestamp',[period+weekLength/2]);
  await mined(asset.connect(alice).transfer(bob.address,allTokens,txOptions));
  assert.equal(await asset.balanceOf(alice.address),0n);
  assert.equal(await asset.allowance(alice.address,address),0n);
  await assert.rejects(pool.publish.staticCall(period,id('open period')));
  await rpc.send('evm_setNextBlockTimestamp',[period+weekLength]);
  await rpc.send('evm_mine',[]);
  // Mature the snapshot on the disposable fork before obtaining a safely closed week.
  await rpc.send('anvil_mine',['0x50','0x1']);
  const {funded}=await pool.epochs(period);
  const distribution=await buildHolderDistribution({provider:rpc, token, vault, launchBlock:receipt.blockNumber,
    sidecar:address,week:period,activationTime:Number(await pool.activatedAt()),funded,chainId:network.chainId});
  assert.notEqual(distribution.root,ZeroHash);
  const a=distribution.entries.get(alice.address.toLowerCase()), b=distribution.entries.get(bob.address.toLowerCase());
  assert(a.amount>0n && b.amount>0n && a.amount-b.amount<=1n && b.amount-a.amount<=1n);
  assert.equal([...distribution.entries.values()].reduce((sum,wallet)=>sum+wallet.amount,0n),funded);
  assert(!distribution.entries.has(addresses.POOL_MANAGER.toLowerCase()));
  await checkBrowser('publish',period,distribution);
  await mined(pool.publish(period,distribution.root,txOptions));
  await checkBrowser('claim',period,distribution);
  await assert.rejects(pool.publish.staticCall(period,distribution.root));
  await assert.rejects(pool.connect(alice).claim.staticCall(period,a.amount+1n,a.proof,destination.address));
  const balanceBefore=await rpc.getBalance(destination.address);
  const claimReceipt=await mined(pool.connect(alice).claim(period,a.amount,a.proof,destination.address,txOptions));
  await mined(pool.connect(bob).claim(period,b.amount,b.proof,destination.address,txOptions));
  assert.equal(await rpc.getBalance(destination.address)-balanceBefore,a.amount+b.amount);
  await assert.rejects(pool.connect(alice).claim.staticCall(period,a.amount,a.proof,destination.address));
  assert.equal((await pool.epochs(period)).paid,a.amount+b.amount);
  assert.deepEqual(await feePolicy(),original);
  console.log(title,'holder claim',claimReceipt.hash);
  console.log(`${title}: verified funding, time-weighted payout to an exited holder, replay rejection and original fees.`);
}

{
  await using fork = await startFork({block:release.block,blockHash:release.blockHash,fixedFees:true,pollingInterval:40});
  const {rpc,url} = fork;
  const wallets=Array.from({length:4},()=>Wallet.createRandom().connect(rpc));
  for (const wallet of wallets) await rpc.send('anvil_setBalance',[wallet.address,toQuantity(parseEther('100'))]);
  const addresses=await resolveMontra(rpc);
  const releases=[...release.previousFactories,release];
  for(const deployment of releases) await proveVersion({rpc,url,deployment,addresses,wallets,creatorShare:deployment.feePolicyVersion===2});
  await proveVersion({rpc,url,deployment:release,addresses,wallets,creatorShare:false});
}
