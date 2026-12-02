import {Contract, getAddress, keccak256} from 'ethers';
import {launchAbi, vaultAbi} from '../sdk/index.mjs';
import splitVaultAbi from '../sdk/WellspringSplitVault.json' with {type:'json'};
import budgetVaultAbi from '../sdk/WellspringBudgetVault.json' with {type:'json'};

const versions = [
  'function treasury() view returns(address)',
  'function budgetVersion() view returns(uint256)',
  'function releaseVersion() view returns(uint256)'
];
async function optionalVersion(read) {
  try {return await read();}
  catch (error) {
    if (error.code === 'CALL_EXCEPTION' && error.data === '0x') return null;
    throw error;
  }
}

async function factoryGeneration(factory,rpc,blockTag) {
  const version = new Contract(factory.target,versions,rpc);
  const at = {blockTag};
  let abi = vaultAbi;
  if (await optionalVersion(()=>version.treasury(at)) !== null) {
    abi = await optionalVersion(()=>version.budgetVersion(at)) === 1n ? budgetVaultAbi : splitVaultAbi;
  }
  const release = await optionalVersion(()=>version.releaseVersion(at));
  if (release > 5n) throw Error('Unsupported factory generation');
  return abi;
}

export function vaultExecution(vault) {
  const split = vault.interface.hasFunction('runSplit');
  return {split, execute:split ? vault.runSplit : vault.run};
}

export async function discoverVaults({rpc,pad,signer,market,blockTag,pins}) {
  const at = {blockTag};
  const visible = pins?.filter(pin=>pin.block<=blockTag);
  if (!visible?.length || visible[0].factory!==pad.target ||
      new Set(visible.map(pin=>getAddress(pin.factory))).size!==visible.length)
    throw Error('Expected distinct factory pins');
  const factories = [];
  for (const pin of visible) {
    const code=await rpc.getCode(pin.factory,blockTag);
    if (code==='0x' || keccak256(code)!==pin.runtimeHash)
      throw Error('Unexpected factory deployment');
    if (!pin.blockHash || (await rpc.getBlock(pin.block))?.hash!==pin.blockHash)
      throw Error('Unexpected factory release anchor');
    const factory = new Contract(pin.factory,launchAbi,rpc);
    if (await factory.montra(at)!==market || await factory.keeper(at)!==signer.address)
      throw Error('Unexpected factory roles');
    factories.push(factory);
  }
  let count=0;
  const registry=[], ranges=[];
  for (const factory of factories) {
    const size=Number(await factory.vaultCount(at));
    registry.push({factory:factory.target,vaultCount:size});
    if (!size) continue;
    const abi=await factoryGeneration(factory,rpc,blockTag);
    ranges.push({factory,start:count,end:count+size,abi});
    count+=size;
  }
  return {
    count, registry,
    async *scan(cursor,limit) {
      for (let offset=0;offset<Math.min(limit,count);offset++) {
        const index=(cursor+offset)%count;
        const range=ranges.find(range=>index<range.end);
        const address=await range.factory.vaultAt(index-range.start,at);
        const vault=new Contract(address,range.abi,signer);
        yield {index,nextCursor:(index+1)%count,vault,execution:vaultExecution(vault)};
      }
    }
  };
}
