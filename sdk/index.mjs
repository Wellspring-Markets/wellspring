import { Contract, Interface, concat, hexlify, toBeHex, toUtf8Bytes } from 'ethers';
import launchAbi from './Wellspring.json' with { type: 'json' };
import vaultAbi from './WellspringVault.json' with { type: 'json' };
import splitLaunchAbi from './WellspringV2.json' with { type: 'json' };
import {chamberCalldata} from './chamber.mjs';
import montra from './montra-abi.json' with { type: 'json' };

export { launchAbi, vaultAbi, montra };
import chain from './network.json' with {type:'json'};
export const network = Object.freeze(chain);
export async function resolveMontra(provider) {
  const registry = new Contract(network.registry, montra.LaunchpadRegistry, provider);
  const entries = await Promise.all(['FACTORY', 'POOL_MANAGER', 'LENS', 'ROUTER'].map(async name => {
    const address = await registry.get(await registry[name]());
    if (await provider.getCode(address) === '0x') throw Error(name + ' has no deployed code');
    return [name, address];
  }));
  return Object.fromEntries(entries);
}
export function builderSuffix(code) {
  if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(code)) throw Error('Invalid Montra builder code');
  const bytes = toUtf8Bytes(code);
  return concat([hexlify(bytes), toBeHex(bytes.length, 1), '0x00', '0x' + '8021'.repeat(8)]);
}
// Returns unsigned calldata. The owner supplies the independently deployed Wellspring address.
export async function prepareLaunch(provider, address, request, registeredCode) {
  if ((await provider.getNetwork()).chainId !== BigInt(network.chainId)) throw Error('Switch to Elysium');
  if (await provider.getCode(address) === '0x') throw Error('Wellspring launcher is not deployed');
  const pad = new Contract(address, launchAbi, provider);
  const addresses = await resolveMontra(provider);
  if (await pad.montra() !== addresses.FACTORY) throw Error('Montra factory changed');
  const factory = new Contract(addresses.FACTORY, montra.LaunchFactory, provider);
  const premium = request.creatorPremiumBps ?? 0;
  if (premium !== 0 && premium !== 100) throw Error('Choose a creator premium of 0 or 100 basis points');
  let data;
  if (request.chamber) {
    data = await chamberCalldata(pad,request);
  } else if (request.creatorPremiumBps !== undefined) {
    const splitFactory = new Contract(address, splitLaunchAbi, provider);
    if (await splitFactory.creatorConfigId() !== 2n) throw Error('Factory does not support Wellspring fee selection');
    data = splitFactory.interface.encodeFunctionData(premium === 100 ? 'launchWithCreatorFees' : 'launch', [request]);
  } else {
    data = pad.interface.encodeFunctionData('launch', [request]);
  }
  return {
    to: address, chainId: network.chainId,
    value: await factory.launchFee() + BigInt(request.firstBuy),
    data: registeredCode ? concat([data, builderSuffix(registeredCode)]) : data
  };
}
