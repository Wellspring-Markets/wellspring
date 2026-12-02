import {UserMessage} from '/app/user-message.js';
import {Contract, formatEther, ZeroAddress} from 'ethers';
import {launchAbi, montra} from '../../sdk/index.mjs';
import {launchFeePolicy} from '../../sdk/fee-policy.mjs';
import deployment from '../app/network.json';

function splitPolicy(config,premium) {
  const {vaultWeight,treasuryWeight,creatorWeight}=launchFeePolicy(premium);
  return {config,weights:[vaultWeight,treasuryWeight,creatorWeight],premium};
}

export async function readPolicy(provider) {
  const blockTag = await provider.getBlockNumber();
  const opts = {blockTag};
  const pad = new Contract(deployment.factory,launchAbi,provider);
  const [id,marketAddress] = await Promise.all([pad.configId(opts),pad.montra(opts)]);
  const market = new Contract(marketAddress,montra.LaunchFactory,provider);
  const [config,fee] = await Promise.all([market.getConfig(id,opts),market.launchFee(opts)]);
  if (!config.enabled || config.quote !== ZeroAddress) throw new UserMessage('This HYPE market is currently unavailable.');
  const policies = new Map();
  const isLegacy=id===0n && deployment.feePolicyVersion!==2;
  let treasury;
  if (isLegacy) {
    policies.set('legacy',{config,weights:[10000,0,0]});
  } else if (id===1n && deployment.feePolicyVersion===2) {
    const split=new Contract(deployment.factory,[
      'function creatorConfigId() view returns(uint256)','function treasury() view returns(address)'
    ],provider);
    const [paidId,recipient]=await Promise.all([split.creatorConfigId(opts),split.treasury(opts)]);
    if (paidId!==2n || recipient===ZeroAddress) throw new UserMessage('Unrecognized Wellspring fee policy.');
    treasury=recipient;
  } else throw new UserMessage('Unrecognized Wellspring fee policy.');

  const tiers=await Promise.all([1,2].map(async tier=>{
    if(tier===1 && !isLegacy)return config;
    return market.getConfig(tier,opts).catch(()=>null);
  }));
  for(const [i,tier] of tiers.entries()){
    if(!tier?.enabled || tier.quote!==ZeroAddress || tier.totalFeePips!==BigInt(20000+i*10000))continue;
    policies.set(i?'creator':'standard',{...splitPolicy(tier,i*100),preview:isLegacy});
  }
  if(!policies.size)throw new UserMessage('No supported Wellspring fee policy is available.');
  return {policies,fee,treasury,marketAddress};
}

export const percent = pips => (Number(pips)/10000).toLocaleString('en-US',{maximumFractionDigits:4})+'%';
export function feeShares({config,weights},mature) {
  const lp = mature ? Number(config.lpFeePips) : 0;
  const protocol = Number(config.protocolFeePips);
  const stream = Number(config.totalFeePips)-protocol-lp;
  return [['Token vault',stream*weights[0]/10000],['Montra fee',protocol],['Creator fees',stream*weights[2]/10000],
    ['Wellspring treasury',stream*weights[1]/10000],['Pool liquidity',lp],['Keeper',0]];
}

export const hype = amount => formatEther(amount).replace(/\.0$/,'')+' HYPE';
