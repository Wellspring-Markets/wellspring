import {Contract,ZeroHash} from 'ethers';
import {buildHolderDistribution} from './holder-distribution.mjs';
import {launchAbi} from './index.mjs';
import abi from './GiftChamber.json' with {type:'json'};

// The original token launch block is required for legacy voluntary attachments as well.
export async function giftDistribution({provider,chamber,vault,launchBlock,week,history}) {
  const gift=new Contract(chamber,abi,provider);
  const [token,activationTime,epoch,network]=await Promise.all([
    gift.token(),gift.deadline(),gift.epochs(week),provider.getNetwork()
  ]);
  if(!Number.isSafeInteger(launchBlock) || launchBlock<0)throw Error('Invalid original token launch block.');
  const strategy=new Contract(vault,['function launcher() view returns(address)'],provider);
  const factory=new Contract(await strategy.launcher(),launchAbi,provider);
  if((await factory.vaultOf(token)).toLowerCase()!==vault.toLowerCase())throw Error('Unregistered token vault.');
  const filter=factory.filters.Launched(await gift.creator(),token,vault);
  if((await factory.queryFilter(filter,launchBlock,launchBlock)).length!==1)throw Error('Original token launch receipt required.');
  const tree=await buildHolderDistribution({provider,token,vault,launchBlock,sidecar:chamber,week,
    activationTime:Number(activationTime),funded:epoch.funded,chainId:network.chainId,history});
  if(epoch.root!==ZeroHash && epoch.root!==tree.root)throw Error('Published allocation differs from the reconstructed token history.');
  return tree;
}
