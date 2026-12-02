import {AbiCoder,Contract,Interface} from 'ethers';
import v5 from './WellspringV5.json' with {type:'json'};
import registryABI from './ChamberRegistry.json' with {type:'json'};

export function editionTerms(cap,cost,redemptionBps,artwork) {
  return AbiCoder.defaultAbiCoder().encode(['uint256','uint256','uint16','string'],[cap,cost,redemptionBps,artwork]);
}
export async function chamberCalldata(pad,request) {
  if(request.creatorPremiumBps!==100) throw Error('Chambers require the creator-fee tier.');
  const factory=new Contract(pad.target,v5,pad.runner);
  if(await factory.chamberVersion()!==1n) throw Error('Unsupported Chamber factory.');
  const {kind,dedicationBps,terms}=request.chamber;
  return factory.interface.encodeFunctionData('launchWithChamber',[request,kind,dedicationBps,terms]);
}
export async function chamberReceipt(provider,factoryAddress,receipt,token) {
  const registry=await new Contract(factoryAddress,['function registry() view returns(address)'],provider).registry();
  return receipt.logs.filter(l=>l.address.toLowerCase()===registry.toLowerCase())
    .map(l=>new Interface(registryABI).parseLog(l)).find(e=>e?.name==='ChamberBound'&&e.args.token.toLowerCase()===token.toLowerCase())?.args;
}
