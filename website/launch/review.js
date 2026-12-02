// prepareLaunch returns the factory, chain, HYPE value and encoded launch terms.
export function matchesLaunchReview(review, account, tx) {
  if (!review) return false;
  const previous = review.tx;
  return review.account.toLowerCase() === account.toLowerCase()
    && previous.chainId === tx.chainId
    && previous.to.toLowerCase() === tx.to.toLowerCase()
    && previous.value === tx.value
    && previous.data.toLowerCase() === tx.data.toLowerCase();
}
