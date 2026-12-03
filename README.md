# Wellspring

Run a token launch on a local copy of Elysium, then trace how a Chamber allocates the creator’s trading income. The example uses Montra Markets and the existing Wellspring V5 launch factory.

The repository includes the web app, SDK, Chamber contracts and [source for all five launch factory generations, their vaults and creator budgets](deployed/README.md). Run `npm run check:deployed` to rebuild the historical contracts and test V5 accounting locally. Run `npm run verify:deployed` to compare them with Elysium. See [what you can verify](docs/releases.md) for the limits of those checks.

## Run the local studio

Install Git, Node 24, npm and Foundry Anvil. The preview needs access to Elysium’s historical state. Use the preview’s test accounts and funds. **The standalone website connects to mainnet and attributes launches to Wellspring.**

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run check:website
npm run preview:chambers
```

Wait for `Ready`. Open the printed studio link to design a Chamber, or the `Seeded` link to inspect Iris and its numbered Relics. Stop with Ctrl+C. The [walkthrough](docs/combined-chambers.md) shows where to change the example.

## Follow 10 HYPE

A creator earns 10 HYPE and reserves 2 for liquidity and 1 for staking. That leaves 7 HYPE. With a 50% dedication to Tithe, the Chamber receives 3.5 HYPE and the creator keeps 3.5 HYPE.

Trace the split in [voluntary funding](contracts/VoluntaryChamberFunding.sol) and the [Tithe contract](contracts/GiftChamber.sol). In the contract interfaces, Gift means Tithe and Edition means Relics. See the [glossary](GLOSSARY.md) for the other terms.

## Adapt the app

Start with the [Launch Chamber](website/chambers/), [SDK](sdk/index.mjs) or [keeper planner](keeper/plan.mjs). The keeper endpoint is disabled. Before connecting your app to a live network, review the [builder attribution](website/launch/transaction.js), [factory addresses](ops/elysium-mainnet.json), site metadata and OpenAPI server URL. Keep signing keys, databases and holder reports outside Git.

[Contribute](CONTRIBUTING.md) · [Run release checks](docs/release-verification.md) · [Report a security concern](SECURITY.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY.md)
