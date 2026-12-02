import {formatEther,parseEther} from 'ethers';

const hundred=parseEther('100');
const hype=value=>formatEther(value)+' HYPE';

function split(budget,funding){
  const room=budget.cap-budget.spent-budget.queued;
  const requested=hundred*budget.rate/10000n;
  const liquidity=room<requested?room:requested;
  const staking=hundred*(budget.rewardRate??0n)/10000n;
  const available=hundred-liquidity-staking;
  const chamber=funding.open && !funding.voluntary?available*funding.dedicationBps/10000n:0n;
  return 'liquidity '+hype(liquidity)+', staking '+hype(staking)+', Chamber '+hype(chamber)+', creator '+hype(available-chamber);
}

export function budgetReview(budget,funding,method,args){
  if(!funding)return '';
  if(method==='claim'){
    if(!funding.voluntary || !funding.open)return '';
    const notice='This V4 withdrawal sends the entire available balance to your wallet. The Chamber and weekly token-holder payouts receive zero from this withdrawal.';
    return funding.kind===2?notice:notice+' To fund the Chamber, use Route available fees in its panel.';
  }
  const next={...budget};
  if(method==='setBudget'){
    [next.rate,next.cap]=args;
    if(next.cap<next.spent)throw Error('Liquidity contributions now exceed the proposed cap. Refresh your launches.');
  }else if(method==='setRewardRate'){
    [next.rewardRate]=args;
  }else return '';
  const room=next.rate===0n?0n:next.cap-next.spent;
  const released=next.queued>room?next.queued-room:0n;
  next.queued-=released;
  const parts=['For 100 HYPE of new creator fees, assuming eligible staking weight and the current cap room.',
    'Current split — '+split(budget,funding)+'.','Proposed split — '+split(next,funding)+'.'];
  if(released){
    const share=funding.open && !funding.voluntary?released*funding.dedicationBps/10000n:0n;
    parts.push('This change also releases about '+hype(released)+' of queued liquidity, including '+hype(share)+' for the Chamber and '+hype(released-share)+' for the creator.');
  }
  if(funding.voluntary)parts.push('On this V4 launch, the creator chooses whether to send the available balance to the Chamber funder.');
  if(!funding.open)parts.push('The Chamber is closed. New fees stay with the creator after liquidity and staking.');
  if(funding.open && !funding.voluntary && next.rate+(next.rewardRate??0n)===10000n)
    parts.push('When liquidity and staking take their full shares, the Chamber receives zero.');
  return parts.join(' ');
}
