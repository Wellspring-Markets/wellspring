import {AbiCoder, Contract, ZeroHash, concat, getAddress, getCreate2Address, id, keccak256, zeroPadValue} from 'ethers';
import holderPayoutAbi from './HolderPayouts.json' with {type:'json'};
import bytecode from './holder-bytecode.json' with {type:'json'};
import mainnet from '../ops/elysium-mainnet.json' with {type:'json'};

export {holderPayoutAbi};
export const payoutDeployer = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const deployerCodeHash = '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989';
const launchTopic = id('Launched(address,address,address,bytes32)');
const releases = new Map([...(mainnet.previousFactories || []), mainnet].map(d => [getAddress(d.factory), d]));

function initCode(factory, token, creator) {
  const args = AbiCoder.defaultAbiCoder().encode(['address','address','address'], [factory,token,creator]);
  return concat([bytecode, args]);
}

// Exact input to the deterministic deployment proxy, including its CREATE2 salt.
export function holderDeploymentData(factory, token, creator) {
  return concat([ZeroHash,initCode(factory,token,creator)]);
}

export function holderPayoutAddress(factory, token, creator) {
  return getCreate2Address(payoutDeployer, ZeroHash, keccak256(initCode(factory,token,creator)));
}

async function verifyProxy(provider) {
  if ((await provider.getNetwork()).chainId !== BigInt(mainnet.chainId)) throw Error('Switch to Elysium.');
  if (keccak256(await provider.getCode(payoutDeployer)) !== deployerCodeHash) throw Error('Unexpected Elysium deployment proxy.');
}

// Verify the original wallet even for V1, where the only creator record is the launch event.
// The optional block is useful to callers that already have the original launch receipt.
async function verifyCreator(provider, release, token, creator, launchBlock) {
  const factory = release.factory;
  const from = launchBlock ?? release.block;
  const to = launchBlock ?? await provider.getBlockNumber();
  const topics = [launchTopic, zeroPadValue(creator,32), zeroPadValue(token,32)];
  async function hasLaunch(lo, hi) {
    try {
      const logs = await provider.getLogs({address:factory,topics,fromBlock:lo,toBlock:hi});
      return logs.some(log => !log.removed);
    } catch (error) {
      const message = error.error?.message || error.info?.error?.message || error.message;
      if (lo >= hi || !/block range|too many (results|logs)|response size|range.*limit|limit.*block/i.test(message)) throw error;
      const mid = lo + Math.floor((hi-lo)/2);
      return await hasLaunch(lo,mid) || await hasLaunch(mid+1,hi);
    }
  }
  if (!await hasLaunch(from,to)) throw Error('This wallet did not create that launch.');
}

export async function prepareHolderDeployment(provider, factory, token, creator, launchBlock) {
  const release = releases.get(getAddress(factory));
  if (!release) throw Error('Unknown Wellspring launch factory.');
  if (launchBlock != null && (!Number.isSafeInteger(launchBlock) || launchBlock < release.block)) {
    throw Error('Invalid Wellspring launch block.');
  }
  await verifyProxy(provider);
  if (keccak256(await provider.getCode(factory)) !== release.runtimeHash) throw Error('Unexpected Wellspring factory code.');
  await verifyCreator(provider, release, token, creator, launchBlock);
  return {to:payoutDeployer, data:holderDeploymentData(factory,token,creator)};
}

export async function deployHolderPayouts(signer, factory, token, creator, launchBlock) {
  if (getAddress(await signer.getAddress()) !== getAddress(creator)) throw Error('Reconnect your launch creator wallet.');
  const provider = signer.provider;
  const tx = await prepareHolderDeployment(provider, factory, token, creator, launchBlock);
  const address = holderPayoutAddress(factory, token, creator);
  const exists = async () => (await provider.getCode(address)) !== '0x';
  if (!await exists()) {
    try {
      const pending = await signer.sendTransaction(tx);
      const receipt = await pending.wait();
      if (!receipt || !receipt.status) throw Error('Payout contract deployment did not confirm.');
    } catch (error) {
      // A concurrent deployer can create this exact instance, but only the creator can activate it.
      if (error.code === 'ACTION_REJECTED' || !await exists()) throw error;
    }
  }
  return new Contract(address, holderPayoutAbi, signer);
}
