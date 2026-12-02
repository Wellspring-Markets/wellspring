import fs from 'node:fs';
import solc from 'solc';
import {keccak256} from 'ethers';

const files = ["EditionChamber.sol", "EditionChamberV2.sol", "GiftChamber.sol", "GiftChamberFactoryV2.sol", "HolderPayouts.sol", "VoluntaryChamberFunding.sol", "WeeklyStaking.sol"];
const input = {
  language: 'Solidity',
  sources: Object.fromEntries(files.map(file => [file, { content: fs.readFileSync('contracts/' + file, 'utf8') }])),
  settings: {
    viaIR: true, evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 },
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } }
  }
};
input.sources['test/EditionTestToken.sol'] = {content:fs.readFileSync('test/contracts/EditionTestToken.sol','utf8')};
input.sources['test/EditionPayoutWallet.sol'] = {content:fs.readFileSync('test/contracts/EditionPayoutWallet.sol','utf8')};
const result = JSON.parse(solc.compile(JSON.stringify(input), {import(path) {
  if (path.startsWith('@openzeppelin/contracts/')) return {contents:fs.readFileSync('node_modules/'+path,'utf8')};
  return {error:'Unknown contract import '+path};
}}));
for (const error of result.errors || []) {
  if (error.severity === 'error') throw Error(error.formattedMessage);
}
fs.mkdirSync('out', { recursive: true });
for (const name of ['WeeklyStaking','HolderPayouts','GiftVerifier','GiftChamber','GiftChamberFactory','EditionChamber','EditionFactory','EditionTestToken','EditionPayoutWallet','VoluntaryChamberFunding','EditionChamberV2','EditionFactoryV2','GiftChamberFactoryV2']) {
  const artifact = Object.values(result.contracts).map(file=>file[name]).find(Boolean);
  // CREATE2 includes the init code in each token's payout address. A future version
  // must retain this artifact and its address resolver for already-enabled launches.
  if (name === 'HolderPayouts') {
    const initCode = '0x' + artifact.evm.bytecode.object;
    if (keccak256(initCode) !== '0x7da9652a99e361eb0cae7209d3e14ce3c98a5ba5f2da1f5c5c966c544355f465') {
      throw Error('Holder payout v1 bytecode changed. Version the new contract and preserve v1 discovery and claims.');
    }
    fs.writeFileSync('sdk/holder-bytecode.json', JSON.stringify(initCode) + '\n');
  }
  fs.writeFileSync((['EditionTestToken','EditionPayoutWallet'].includes(name) ? 'out/' : 'sdk/') + name + '.json', JSON.stringify(artifact.abi, null, 2) + '\n');
  fs.writeFileSync('out/' + name + '.bin', artifact.evm.bytecode.object);
}
