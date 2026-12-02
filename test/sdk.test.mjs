import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { builderSuffix, montra, prepareLaunch } from '../sdk/index.mjs';

test('matches the published ERC-8021 attribution example', () => {
  assert.equal(builderSuffix('my-terminal'), '0x6d792d7465726d696e616c0b0080218021802180218021802180218021');
  for (const code of ['', '-abc', 'ABC', '日aa', 'a'.repeat(33)]) assert.throws(() => builderSuffix(code));
});
test('uses the published launch selector', () => {
  assert.equal(new Interface(montra.LaunchFactory).getFunction('launch').selector, '0x579ba2d5');
});
test('refuses an unsupported wallet network before preparing a launch', async () => {
  await assert.rejects(prepareLaunch({getNetwork: async () => ({chainId: 4663n})}), /Switch to Elysium/);
});

test('launch disclosures match the tested Montra pools and each recipient’s fork credits', async () => {
  const { readFile } = await import('node:fs/promises');
  const { launchFeePolicy } = await import('../sdk/fee-policy.mjs');
  for (const [premium,file] of [[0,'split-fees-fork.json'],[100,'creator-fees-fork.json']]) {
    const policy = launchFeePolicy(premium);
    const report = JSON.parse(await readFile(new URL('../evidence/' + file,import.meta.url)));
    assert.equal(report.creatorPremiumBps,premium);
    assert.equal(policy.total,200+premium);
    for (const sample of report.samples) {
      const rates = sample.activeLpPips === '0' ? policy.before : policy.after;
      const volume = BigInt(sample.hypeVolume);
      const stream = BigInt(sample.hookCreator);
      const total = stream + BigInt(sample.seedHype);
      const streamRate = policy.total - rates.protocol - rates.lp;
      assert(Math.abs(Number(stream)*10000/Number(volume)-streamRate)<1e-9);
      for (const [slot,field] of [['treasury','treasuryDelta'],['creator','creatorDelta'],['vault','vaultDelta']]) {
        const measured = 10000 * Number(BigInt(sample[field])) / Number(total) * Number(stream) / Number(volume);
        assert(Math.abs(measured-rates[slot])<1e-9);
      }
    }
  }
  assert.throws(()=>launchFeePolicy(200),/Unsupported/);
});
