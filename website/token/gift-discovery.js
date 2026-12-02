import {Contract} from 'ethers';
import registryAbi from '../../sdk/ChamberRegistry.json' with {type:'json'};

// The registry event records both the dedication and the authorized funder.
export async function readTitheEvent(provider, binding, token, block) {
  const gift = new Contract(binding.chamber, ['function launchBlock() view returns(uint256)'], provider);
  const created = Number(await gift.launchBlock({blockTag:block}));
  if (created > block) return null;
  const registry = new Contract(binding.registry, registryAbi, provider);
  const filter = registry.filters.ChamberBound(token, null, binding.chamber);
  const logs = await registry.queryFilter(filter, created, created);
  return logs.find(record => record.args?.kind === 2n)?.args ?? null;
}
