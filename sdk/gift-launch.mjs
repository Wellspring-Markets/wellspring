import { AbiCoder } from 'ethers';

export const giftKind = 2;
export function encodeGiftTerms({accountId,handle,expires,signature}) {
  return AbiCoder.defaultAbiCoder().encode(['uint256','string','uint256','bytes'],[accountId,handle,expires,signature]);
}

export function giftLaunchReview(identity, dedicationBps) {
  return [
    ['Tithe recipient','@'+identity.handle+' · X ID '+identity.accountId],
    ['Creator fees after liquidity and staking',Number(dedicationBps)/100+'% for @'+identity.handle+' · '+(10000-Number(dedicationBps))/100+'% left for you'],
    ['Acceptance deadline','7 days from the on-chain launch timestamp'],
    ['If unaccepted','Pending and future Tithe fees go to weekly holder payouts. Wellspring publishes the allocations.'],
    ['Recipient status','Awaiting acceptance. Naming this account conveys no endorsement.']
  ];
}
