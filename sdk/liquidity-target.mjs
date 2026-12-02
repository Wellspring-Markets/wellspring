import {formatEther, getAddress} from 'ethers';

export function validTarget(t) {
  return typeof t?.sellWei === 'string' && /^[1-9]\d{0,35}$/.test(t.sellWei) &&
    Number.isInteger(t.impactBps) && t.impactBps > 0 && t.impactBps < 10000;
}
export function targetMessage(origin, t) {
  return [origin + ' requests a public Wellspring liquidity target.',
    'Network: Elysium (99901)', 'Token: ' + getAddress(t.token),
    'Sell value: ' + formatEther(t.sellWei) + ' HYPE', 'Price impact below: ' + t.impactBps + ' basis points',
    'Previous revision: ' + t.revision, 'Issued (Unix seconds): ' + t.issued,
    'Publishing this target starts a new tracking period.'].join('\n');
}
