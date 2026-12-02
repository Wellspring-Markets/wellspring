import { readFile, writeFile } from 'node:fs/promises';
import {websiteBundles} from './website-bundles.mjs';
import {join, relative} from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const deployment = JSON.parse(await readFile(new URL('../ops/elysium-mainnet.json', import.meta.url)));
// Browser indexing needs the factory and its start point, including earlier factories.
function publicFactory({factory, block, timestamp, feePolicyVersion, budgetVersion, stakingVersion, chamberVersion, chamberKinds}) {
  return {factory, block, timestamp, feePolicyVersion, budgetVersion, stakingVersion, chamberVersion, chamberKinds};
}
const network = JSON.stringify({
  ...publicFactory(deployment), previousFactories: deployment.previousFactories?.map(publicFactory) || []
}, null, 2) + '\n';

const output = join(root, 'website');
const manifest = join(output, 'app/network.json');
const check = process.argv.includes('--check');
async function verifyFile(path, expected) {
  const actual = await readFile(path);
  if (!actual.equals(Buffer.from(expected))) throw Error('Stale ' + relative(root, path) + '. Run npm run build:website.');
}

// Browser entries import this file. Verify it before comparing their compiled bytes.
if (check) await verifyFile(manifest, network);
else await writeFile(manifest, network);
const bundles = await websiteBundles(output, {functions:'all', write:!check});
if (check) {
  for (const file of bundles) await verifyFile(file.path, file.contents);
  console.log('Verified the public network manifest and ' + bundles.length + ' website bundles.');
}
