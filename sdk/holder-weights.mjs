// Replay transfers in chain order. Earlier balances enter at the start of the
// eligible interval, so the reader supplies that start time for pre-activation logs.
import {getAddress, ZeroAddress} from 'ethers';

export function weeklyHolderWeights({start, end, excluded}) {
  const holderKey = address => getAddress(address).toLowerCase();
  const custody = new Set(Array.from(excluded, holderKey));
  const balances = new Map();
  const weights = new Map();

  function transfer({from, to, value}, time) {
    if (!Number.isSafeInteger(time) || time < start || time >= end) throw Error('Invalid transfer timestamp.');
    const remaining = BigInt(end - time);
    for (const [address, delta] of [[from, -value], [to, value]]) {
      const holder = holderKey(address);
      if (holder === ZeroAddress) continue;
      const balance = (balances.get(holder) ?? 0n) + delta;
      if (balance < 0n) throw Error('Incomplete token transfer history.');
      balances.set(holder, balance);
      if (!custody.has(holder)) weights.set(holder, (weights.get(holder) ?? 0n) + delta * remaining);
    }
  }

  function finish(supply) {
    const replayed = [...balances.values()].reduce((sum, balance) => sum + balance, 0n);
    if (supply !== replayed) throw Error('Could not verify the weekly token history. Refresh and retry.');
    return weights;
  }

  return {transfer, finish};
}
