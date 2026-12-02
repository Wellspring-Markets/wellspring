# Relics

See the [local studio](combined-chambers.md) and [verification guide](release-verification.md).

## Rights and funding

The 18-decimal Montra token transfers to 0x000000000000000000000000000000000000dEaD. Minting requires the dead address balance to rise by the full cost. The fork checks that totalSupply does not change. Each mint creates an ERC-721 with a unique edition number and an on-chain metadata document pointing at the launch artwork. Transferring an edition settles both wallets. Redemption burns the NFT.

The V5 budget applies the immutable dedication to newly available creator income after its LP and weekly staking reservations. Releasing an LP reservation also passes through the dedication. The creator may still change LP and staking budgets under their existing rules. The fixed percentage applies only to what is available. The creator can withdraw their residual to an enabled holder-payout contract. Registry discovery and the legacy V4 contract-level opt-in are described in chamber-integration.md.

While open, gross dedication carries its fractional basis-point remainder between bookings. With zero outstanding editions the full Chamber deposit goes to redemption. With holders, the redemption calculation rounds down to whole wei, then rewards are divided equally into whole wei per NFT. Any leftover wei move into redemption. Redemption divides by all remaining lifetime slots, including unminted ones. The last redemption receives the full remaining pool. Future creator income stays with the creator, and past individual reward credits remain payable. The reference bBroker manual uses a buyback queue for no-holder rewards. Wellspring discloses its redemption-pool treatment in checkout.
