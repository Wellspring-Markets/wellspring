# Relics

Try minting a numbered edition in the [local studio](combined-chambers.md). The [verification guide](release-verification.md) explains which checks you can run.

## What a holder owns

To mint, the holder transfers the full token cost to `0x000000000000000000000000000000000000dEaD`. The contract checks that the balance there rose by that amount. The tokens remain in the total supply. Each mint creates a numbered ERC-721 whose metadata points to the launch artwork. A transfer settles rewards for both wallets. Redemption burns the NFT.

## Where the HYPE goes

The creator fixes the dedication rate at launch. The V5 budget applies it after reserving income for liquidity and weekly staking. The rate also applies when a liquidity reservation is released. The creator can still adjust eligible budgets and send their remaining income to an enabled holder payout contract. See [Chamber integration](chamber-integration.md) for the V4 opt-in.

While the Chamber stays open, it carries fractional units into the next booking. If no editions are outstanding, the entire deposit goes into the redemption pool. Otherwise, the Chamber rounds the redemption share down to whole wei and divides the rewards equally among outstanding editions. Any indivisible wei go into the pool.

The redemption price divides the pool by all remaining slots, including unminted ones. The final redemption empties the pool. After that, the creator keeps future income and holders can still claim rewards they already earned.
