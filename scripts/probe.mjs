import { Contract, JsonRpcProvider, ZeroAddress, formatEther } from 'ethers';
import { montra, network, resolveMontra } from '../sdk/index.mjs';
const rpc = new JsonRpcProvider(process.env.ELYSIUM_RPC_URL || network.rpc, undefined, {batchMaxCount:1});
try {
  if ((await rpc.getNetwork()).chainId !== BigInt(network.chainId)) throw Error('Unexpected chain');
  const addresses = await resolveMontra(rpc);
  const factory = new Contract(addresses.FACTORY, montra.LaunchFactory, rpc);
  const tier = await factory.getConfig(0);
  if (tier.quote !== ZeroAddress || !tier.enabled || tier.liquidityPolicy !== ZeroAddress || tier.liquiditySealed) throw Error('Tier 0 incompatible');
  console.log({block: await rpc.getBlockNumber(), addresses, feeHype:formatEther(await factory.launchFee()), launchEnabled:await factory.launchEnabled(), totalFeePips:String(tier.totalFeePips)});
} finally {rpc.destroy();}
