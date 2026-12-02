import {Contract,ZeroAddress} from 'ethers';
import {readTitheEvent} from '../token/gift-discovery.js';

const vaultOf=['function vaultOf(address) view returns(address)'];
const sourceAbi=['function dedicationBps() view returns(uint16)','function chamber() view returns(address)',
  'function registry() view returns(address)','function budget() view returns(address)'];

// Verify the launch factory and the authorized funder positively for both paths.
export async function resolveChamberFunding(reader,binding,token,blockTag){
  const opts={blockTag};
  const launcher=new Contract(binding.release.factory,vaultOf,reader);
  const series=new Contract(binding.chamber,['function funder() view returns(address)','function budget() view returns(address)','function isOpen() view returns(bool)'],reader);
  const [nativeVault,sourceAddress,open]=await Promise.all([launcher.vaultOf(token,opts),(binding.kind===2?series.budget(opts):series.funder(opts)),series.isOpen(opts)]);
  const source=new Contract(sourceAddress,sourceAbi,reader);
  const voluntary=nativeVault===ZeroAddress;
  let vault=nativeVault;
  if(voluntary){
    const registry=new Contract(binding.registry,['function legacyFactory() view returns(address)'],reader);
    const legacy=new Contract(await registry.legacyFactory(opts),vaultOf,reader);
    vault=await legacy.vaultOf(token,opts);
  }
  if(vault===ZeroAddress)throw Error('The token has no registered funding vault.');
  const strategy=new Contract(vault,['function creatorBudget() view returns(address)'],reader);
  const [budget,dedicationBps,bound]=await Promise.all([strategy.creatorBudget(opts),source.dedicationBps(opts),source.chamber(opts)]);
  if(bound!==binding.chamber)throw Error('The funder binding could not be confirmed.');
  if(voluntary){
    const [registry,legacyBudget]=await Promise.all([source.registry(opts),source.budget(opts)]);
    if(registry!==binding.registry || legacyBudget!==budget)throw Error('The voluntary funding source could not be confirmed.');
  }else if(sourceAddress!==budget)throw Error('The fixed funding source could not be confirmed.');
  if(binding.kind===2){
    const event=binding.event ?? await readTitheEvent(reader,binding,token,blockTag);
    if(!event || event.funder!==sourceAddress || event.voluntary!==voluntary || event.dedicationBps!==dedicationBps)
      throw Error('The Tithe funding event could not be confirmed.');
  }
  return {kind:binding.kind,voluntary,sourceAddress,budget,dedicationBps,open};
}
