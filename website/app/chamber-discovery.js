import {Contract, ZeroAddress} from 'ethers';
import registryAbi from '../../sdk/ChamberRegistry.json' with {type:'json'};
import {readTitheEvent} from '../token/gift-discovery.js';

// Each snapshot owns its reads, including in-flight requests. Release order in
// the manifest is oldest first. Registries deployed after this block cannot answer.
export function chamberSnapshot(provider, deployments, token, block) {
  const eligible = deployments.filter(release => release.chamberVersion === 1 && release.block <= block);
  const candidates = new Map();
  const registries = new Map();

  async function candidate(release) {
    const factory = new Contract(release.factory, ['function registry() view returns(address)'], provider);
    const address = await factory.registry({blockTag:block});
    if (!registries.has(address)) {
      const registry = new Contract(address, registryAbi, provider);
      registries.set(address, (async () => {
        const chamber = await registry.chamberOf(token, {blockTag:block});
        if (chamber === ZeroAddress) return null;
        const kind = Number(await registry.kindOf(token, {blockTag:block}));
        return {chamber, kind, registry:address};
      })());
    }
    const binding = await registries.get(address);
    return binding && {...binding, release};
  }

  // The dashboard asks both questions. A failure outside one caller's search
  // does not invalidate the other caller's already established result.
  function read(release) {
    if (!candidates.has(release)) candidates.set(release, candidate(release));
    return candidates.get(release);
  }

  return {
    async newest() {
      for (const release of [...eligible].reverse()) {
        const binding = await read(release);
        if (binding) return binding;
      }
      return null;
    },
    async tithe() {
      for (const release of eligible) {
        const binding = await read(release);
        if (binding?.kind !== 2) continue;
        const event = await readTitheEvent(provider, binding, token, block);
        if (event) return {...binding, event};
      }
      return null;
    }
  };
}
