import {getAddress,isAddress,ZeroAddress} from 'ethers';

const retirement='0x000000000000000000000000000000000000dEaD';

export function editionRecipient(input,chamber,payout=false){
  if(!isAddress(input.trim()))throw Error('Enter a valid recipient wallet.');
  const address=getAddress(input.trim());
  if([ZeroAddress,retirement,getAddress(chamber)].includes(address))
    throw Error(payout?'Choose a HYPE payout wallet other than the zero address, retirement address or Chamber.':
      'Choose a wallet that can receive and redeem this edition. The zero address, retirement address and Chamber cannot.');
  return address;
}

export function fundingDescription(funding,closed,outstanding,redemptionBps){
  if(closed)return 'Series closed. New creator fees go to the creator. Previously earned rewards remain claimable.';
  if(!funding)return 'Funding source unavailable. Refresh to verify how creator fees reach this Chamber.';
  const rate=Number(funding.dedicationBps)/100+'%';
  const source=funding.voluntary?'Voluntary funding. The creator chooses when to route available fees. Each routed claim dedicates '+rate+'.':
    'Fixed dedication. The Chamber receives '+rate+' of creator fees left after liquidity and staking allocations.';
  return source+(outstanding===0n?' With no outstanding editions, all Chamber funding goes to redemption.':
    ' Of each Chamber deposit, '+Number(redemptionBps)/100+'% funds redemption and '+Number(10000n-redemptionBps)/100+'% rewards outstanding editions. Rounding dust goes to redemption.');
}
