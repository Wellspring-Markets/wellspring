# Wellspring

Wellspring is a lab for token design on Montra Markets on Elysium. Creators build Chambers to determine how a token uses trading fees. See the [release record](docs/releases.md) for the deployed V5 factory and evidence.

## Build and test

Install Git, Node 24, npm and Foundry Anvil. Run these commands from a fresh clone.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run check:website
```

Run `npm run preview:chambers` to start the studio on a disposable local fork. The preview uses test funds and needs an Elysium archive RPC for its pinned block. Open [the local studio](http://127.0.0.1:4278/launch/?chamber=choose). The [fork guide](docs/combined-chambers.md) describes the seeded Relics example.

## Follow a fee

Suppose a creator earns 10 HYPE, reserves 2 for liquidity and 1 for staking, and dedicates 50% to Tithe. Tithe receives 3.5 HYPE. The creator retains the remaining 3.5 HYPE. See [Chamber funding](contracts/VoluntaryChamberFunding.sol) and the [Tithe contract](contracts/GiftChamber.sol). The Wellspring launch factory, vault and creator budget implementations are excluded.

The [glossary](GLOSSARY.md) explains Tithe and Relics. Their historical ABI names are Gift and Edition. Start at the [SDK](sdk/index.mjs), [keeper planner](keeper/plan.mjs) or [Launch Chamber source](website/chambers/) to trace an individual operation.

See [contributing](CONTRIBUTING.md), [verification](docs/release-verification.md), [the code license](LICENSE) and [third-party notices](THIRD_PARTY.md).

## Independent deployments

The shipped website targets Elysium mainnet and applies the Wellspring Montra builder code in [the launch path](website/launch/transaction.js). Before deploying a fork, review that code, the public factory manifest, the site metadata and the OpenAPI server URL. The local Chamber preview uses a disposable fork. Store signing inputs, local databases and holder reports outside Git.
