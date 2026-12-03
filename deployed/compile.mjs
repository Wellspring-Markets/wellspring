import solc from 'solc';
import {readFileSync} from 'node:fs';

export const factories = ['Wellspring','WellspringV2','WellspringV3','WellspringV4','WellspringV5'];
const groups = {
  'v1-v2': { 'v1-v2': factories.slice(0,2) },
  'v3-v4': { 'v3-v4': [...factories.slice(0,4),'WeeklyStaking'] },
  'v5': { 'v3-v4': ['Wellspring','WeeklyStaking'], v5: ['WellspringV2','WellspringV4','WellspringV5'] }
};
export function compile(group) {
  if (!solc.version().startsWith('0.8.30+commit.73712a01')) throw Error('Unexpected compiler');
  const sources = {};
  for (const [dir,names] of Object.entries(groups[group])) for (const name of names) {
    const file = name + '.sol';
    sources[file] = {content: readFileSync(new URL(dir + '/' + file, import.meta.url), 'utf8')};
  }
  const settings = {
    viaIR:true, evmVersion:'cancun', optimizer:{enabled:true, runs:200},
    outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}
  };
  const output = JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings})));
  for (const error of output.errors ?? []) if (error.severity === 'error') throw Error(error.formattedMessage);
  return Object.assign({}, ...Object.values(output.contracts));
}
