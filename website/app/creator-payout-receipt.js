import {Interface} from 'ethers';
import {holderPayoutAbi,holderDeploymentData,payoutDeployer} from '../../sdk/holder-contract.mjs';
import {network} from '../../sdk/index.mjs';

const sidecarAbi=new Interface(holderPayoutAbi);
export const feeClaimAbi=new Interface([
  'function claim(address payable to)', 'function distribute() returns(uint256)',
  'function owed(address) view returns(uint256)', 'function collect(address,uint256)',
  'event FeesClaimed(address indexed to,uint256 hype)',
  'event Collected(address indexed recipient,address indexed to,uint256 amount)'
]);
export const payoutLabels={
  deploy:'Payout contract deployment',activate:'Holder payout activation',setRate:'Holder fee share',
  sponsor:'Weekly funding',publish:'Payout publication',rollover:'Weekly rollover',
  withdrawCreator:'Creator withdrawal',claim:'Creator fee routing',collect:'Creator fee collection',distribute:'Fee distribution'
};

function requireEvidence(ok){
  if(!ok)throw Error('The original holder payout operation could not be verified.');
}
const same=(a,b)=>typeof a==='string' && typeof b==='string' && a.toLowerCase()===b.toLowerCase();
function events(receipt,contract,abi){
  return receipt.logs.filter(log=>same(log.address,contract)).map(log=>abi.parseLog(log)).filter(Boolean);
}

// Reconstruct the wallet instruction from the saved operation. The receipt alone
// does not identify the called method, its arguments or the attached HYPE.
export async function creatorPayoutReceipt(provider,pool,market,receipt,action){
  const {method,args,target,value}=action.data;
  requireEvidence(Object.hasOwn(payoutLabels,method) && action.label===payoutLabels[method] && same(action.sender,market.creator) &&
    same(receipt.hash,action.hash) && same(receipt.from,market.creator) && same(receipt.to,target));
  const tx=await provider.getTransaction(action.hash);
  requireEvidence(tx && same(tx.hash,action.hash) && tx.chainId===BigInt(network.chainId) &&
    same(tx.from,action.sender) && same(tx.to,target) && tx.value===BigInt(value));
  const at={blockTag:receipt.blockNumber};
  const address=pool.target;
  if(method==='deploy'){
    requireEvidence(same(target,payoutDeployer) && tx.value===0n &&
      same(tx.data,holderDeploymentData(market.factory,market.token,market.creator)));
    if(receipt.status===1){
      const [factory,token,creator,vault]=await Promise.all([pool.factory(at),pool.token(at),pool.creator(at),pool.vault(at)]);
      requireEvidence(same(factory,market.factory) && same(token,market.token) && same(creator,market.creator) && same(vault,market.vault));
    }
    return;
  }
  const routesFees=['claim','collect','distribute'].includes(method);
  const abi=routesFees?feeClaimAbi:sidecarAbi;
  const expectedTarget=routesFees?await pool.feeSource(at):address;
  requireEvidence(same(target,expectedTarget) && same(tx.data,abi.encodeFunctionData(method,args)));
  requireEvidence(method==='sponsor'?tx.value>0n:tx.value===0n);
  if(method==='claim' || method==='collect')requireEvidence(same(args[0],address));
  if(method==='withdrawCreator')requireEvidence(same(args[0],market.creator));
  if(receipt.status===0)return;
  const logged=events(receipt,address,sidecarAbi);
  const has=(name,test)=>logged.some(event=>event.name===name && test(event.args));
  switch(method){
    case 'activate':
    case 'setRate':
      if(method==='activate')requireEvidence(has('Activated',a=>a.timestamp>0n));
      requireEvidence(has('RateSet',a=>a.bps===BigInt(args[0])));break;
    case 'sponsor':
      requireEvidence(has('Funded',a=>a.amount===tx.value));break;
    case 'publish':
      requireEvidence(has('Published',a=>a.week===BigInt(args[0]) && same(a.root,args[1])));break;
    case 'rollover':
      requireEvidence(has('Rolled',a=>a.week===BigInt(args[0]) && a.destinationWeek>a.week && a.amount>0n &&
        has('Funded',b=>b.week===a.destinationWeek && b.amount===a.amount)));break;
    case 'withdrawCreator':
      requireEvidence(has('CreatorWithdrawal',a=>same(a.to,args[0]) && a.amount>0n));break;
    case 'claim':
      requireEvidence(events(receipt,target,feeClaimAbi).some(e=>e.name==='FeesClaimed' && same(e.args.to,address) && e.args.hype>0n));break;
    case 'collect':
      requireEvidence(events(receipt,target,feeClaimAbi).some(e=>e.name==='Collected' && same(e.args.recipient,market.creator) &&
        same(e.args.to,address) && e.args.amount>0n && e.args.amount<=BigInt(args[1])));break;
    // distribute() can complete with no new fees. Its exact signed call and a
    // successful receipt establish execution; this panel does not promise an amount.
  }
}
