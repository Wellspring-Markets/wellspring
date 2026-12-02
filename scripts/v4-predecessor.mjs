import {keccak256} from 'ethers';
import manifest from '../ops/elysium-mainnet.json' with {type:'json'};

const factory='0x44b7969a12083f086e93D6c7De5B90d75bCb1b1B';
export const v4=[...(manifest.previousFactories || []),manifest].find(entry=>entry.factory===factory);
if (!v4 || v4.stakingVersion!==1 || v4.chamberVersion) throw Error('V4 predecessor missing from the release manifest.');

export async function verifyV4(provider) {
  const [chain,block,code]=await Promise.all([provider.getNetwork(),provider.getBlock(v4.block),provider.getCode(v4.factory)]);
  if (chain.chainId!==BigInt(v4.chainId) || block?.hash!==v4.blockHash || keccak256(code)!==v4.runtimeHash)
    throw Error('V4 predecessor failed its chain, block or runtime pin.');
}
