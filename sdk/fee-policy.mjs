// Rates in basis points of the HYPE leg. Splitter weights are basis points of the creator stream.
export function launchFeePolicy(creatorPremiumBps) {
  if (![0,100].includes(creatorPremiumBps)) throw Error('Unsupported creator premium');
  const paid = creatorPremiumBps === 100;
  const total = 200 + creatorPremiumBps;
  const protocol = 40;
  const activeLp = paid ? 50 : 30;
  const weights = paid ? [4800,2400,2800] : [0,4000,6000];
  function stage(lp) {
    const stream = total - protocol - lp;
    const [creator,treasury,vault] = weights.map(weight => stream * weight / 10000);
    return {creator,treasury,vault,protocol,lp};
  }
  return {total, creatorWeight:weights[0], treasuryWeight:weights[1], vaultWeight:weights[2], before:stage(0), after:stage(activeLp)};
}
