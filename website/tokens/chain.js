import { Contract, Interface, FetchRequest, JsonRpcProvider } from 'ethers';
import { network, launchAbi, vaultAbi } from '../../sdk/index.mjs';
import active from '../app/network.json';
export const deployments=[...(active.previousFactories || []),active];
export const deployment=deployments[0]; // Earliest indexed block for historical pricing.

const endpoint = new FetchRequest(network.rpc);
endpoint.timeout = 12000;
const provider = new JsonRpcProvider(endpoint, network.chainId, {staticNetwork:true, batchMaxCount:1});
const factory = new Interface(launchAbi);
const vault = new Interface(vaultAbi);
const token = new Interface([
  'function name() view returns (string)',
  'function totalSupply() view returns (uint256)',
  'function symbol() view returns (string)',
  'function balanceOf(address) view returns (uint256)'
]);
const multicall = new Contract('0xcA11bde05977b3631167028862bE2a173976CA11', [
  'function aggregate3((address target,bool allowFailure,bytes callData)[]) view returns ((bool success,bytes returnData)[])'
], provider);
function call(target, abi, method, args = [], optional = false) {
  return {target, abi, method, callData:abi.encodeFunctionData(method,args), allowFailure:optional};
}

async function readBatch(calls, blockTag) {
  // Batch a whole page into one RPC request per dependency, including optional metadata.
  for (let attempt = 0; ; attempt++) {
    try {
      const results = await multicall.aggregate3(calls, {blockTag});
      return results.map(({success,returnData},i) => {
        if (!success) return null;
        const {abi,method} = calls[i];
        const decoded=abi.decodeFunctionResult(method,returnData);
        return decoded.length ? decoded[0] : undefined;
      });
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 900 * (attempt + 1)));
    }
  }
}


export {provider,factory,vault,token,readBatch,call};
