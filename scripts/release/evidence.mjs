import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';

const hash=/^0x[0-9a-f]{64}$/i;
const address=/^0x[0-9a-f]{40}$/i;

export async function verifyRegression(name,directory,stdout) {
  const broadcasts={
    'tithe-discovery':['chamber-discovery-fork.json',['Book Tithe fees']],
    'relics-launch':['edition-fork.json',['Token approval','Edition mint']],
    'creator-claim':['creator-claim-browser.json',['Claim']],
    'creator-budget':['creator-budget-browser.json',['Liquidity budget update','Staking reward share','Liquidity budget pause','Creator fee claim']]
  };
  if (Object.hasOwn(broadcasts,name)) {
    const [file,expected]=broadcasts[name];
    const {walletBroadcast}=JSON.parse(await readFile(path.join(directory,'evidence',file),'utf8'));
    assert.equal(walletBroadcast.lookupWithheld,true);
    assert.deepEqual(walletBroadcast.transactions.map(tx=>tx.kind),expected);
    for (const tx of walletBroadcast.transactions) {
      assert.match(tx.hash,hash);
      assert.equal(tx.status,1);
      assert.equal(tx.additionalSendsOnReloadAndCheck,0);
    }
    assert.equal(new Set(walletBroadcast.transactions.map(tx=>tx.hash)).size,expected.length);
    return [];
  }
  if (name==='trade-history') {
    const {scenarios,changedClose}=JSON.parse(stdout);
    const labels=['cold launch','same hash warm hit','verified empty block','same-height replacement','ordered append',
      'different market identity','unreadable prior anchor','retry after changed close'];
    assert.deepEqual(scenarios.map(s=>s.label),labels,'Expected shared server and browser history coverage');
    assert.equal(changedClose.handlerStatus,503);
    assert.equal(changedClose.browserRetainedBlock+1,scenarios.at(-1).block);
    const artifact=path.join(directory,'evidence','market-history.json');
    await writeFile(artifact,JSON.stringify({scenarios,changedClose},null,2)+'\n');
    return [];
  }
  if (name==='swap-recovery') {
    const artifact=path.join(directory,'out','recovery','swap.json');
    const proof=JSON.parse(await readFile(artifact,'utf8'));
    assert.equal(Number(proof.chainId),99901);
    assert.match(proof.forkHash,hash);
    assert.equal(proof.walletSends,3);
    assert.equal(proof.additionalSendsFromRecovery,0);
    assert.deepEqual(proof.transactions.map(tx=>tx.kind),['Buy','Approval','Sell']);
    for (const tx of proof.transactions) {
      assert.match(tx.hash,hash);
      assert.equal(tx.status,1);
      assert(tx.blockNumber>proof.forkBlock);
    }
    assert.equal(new Set(proof.transactions.map(tx=>tx.hash)).size,3);
    assert.equal(proof.storageFailureHash,proof.transactions[0].hash);
    return [artifact];
  }
  if (!['staking-recovery','holder-recovery'].includes(name)) return [];
  const isStake=name==='staking-recovery';
  const artifact=path.join(directory,'out','recovery',isStake?'staking.json':'holder-payout.json');
  const proof=JSON.parse(await readFile(artifact,'utf8'));
  assert.equal(Number(proof.chainId),99901);
  assert.match(proof.token,address);
  assert.match(proof.pool,address);
  if (isStake) {
    assert.match(proof.forkHash,hash);
    assert(BigInt(proof.reward)>0n);
    assert.equal(proof.sends.length,8);
    assert.deepEqual(proof.records.map(r=>r.stage),['Approval','Stake','Unstake','Reward claim','Reward claim','Stake reverted','Stake replaced','Stake']);
    for (const record of proof.records) {
      assert.match(record.hash,hash);
      if (record.stage==='Stake replaced') assert.match(record.replacement,hash);
      else if (record.stage!=='Stake reverted') assert.equal(record.additionalSendsOnReloadAndCheck,0);
    }
  } else {
    assert.match(proof.holder,address);
    assert.match(proof.destination,address);
    assert.match(proof.hash,hash);
    assert(Number(proof.block)>0 && BigInt(proof.amount)>0n);
    assert.equal(proof.submissionCount,1);
    assert.equal(proof.additionalSendsOnReload,0);
    const creatorArtifact=path.join(directory,'out','recovery','creator-holder-payouts.json');
    const creator=JSON.parse(await readFile(creatorArtifact,'utf8'));
    assert.equal(Number(creator.chainId),99901);
    for (const key of ['factory','token','sidecar','creator']) assert.match(creator[key],address);
    assert.match(creator.root,hash);
    const {deploy,activate,sponsor,publish}=creator.transactions;
    const sequence=[deploy,activate,sponsor,publish];
    for (const tx of sequence) {
      assert.match(tx.hash,hash);
      assert.equal(tx.from.toLowerCase(),creator.creator.toLowerCase());
      const expectedTarget=tx===deploy?'0x4e59b44847b379578588920ca78fbf26c0b4956c':creator.sidecar.toLowerCase();
      assert.equal(tx.to.toLowerCase(),expectedTarget);
      assert(Number.isSafeInteger(tx.block) && tx.block>0);
      assert.equal(tx.submissionCount,1);
      assert.equal(tx.additionalSendsOnReload,0);
    }
    assert.equal(new Set(sequence.map(tx=>tx.hash)).size,sequence.length);
    assert(sequence.every((tx,i)=>i===0 || tx.block>sequence[i-1].block));
    assert.equal(BigInt(sponsor.valueWei),40000000000000000n);
    assert(Number.isSafeInteger(sponsor.fundedWeek) && sponsor.fundedWeek>0);
    assert.equal(BigInt(publish.week),BigInt(creator.week));
    assert.equal(publish.root,creator.root);
    assert.equal(creator.lateReadIsolated,true);
    assert.equal(creator.wrongCalldataRetained,true);
    return [artifact,creatorArtifact];
  }
  return [artifact];
}
