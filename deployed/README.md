# Rebuild the Wellspring launch contracts

These source sets reproduce the five [pinned Elysium factories](../ops/elysium-mainnet.json). Each factory creates a different vault. Creator budgets first appear in V3 and depend on the launch terms.

| Factory | Source set | Vault | Creator budget |
|---|---|---|---|
| Wellspring | v1-v2 | WellspringVault | None |
| WellspringV2 | v1-v2 | WellspringSplitVault | None |
| WellspringV3 | v3-v4 | WellspringBudgetVault | CreatorLiquidityBudget |
| WellspringV4 | v3-v4 | WellspringStakingVault | CreatorFeeBudget |
| WellspringV5 | v5 | ChamberVault | ChamberBudget |

## Build locally

Install Node 24 and Anvil. From the repository root run

```sh
npm ci --ignore-scripts
npm run check:deployed
```

The [compiler](compile.mjs) uses Solidity 0.8.30 (73712a01), the IR pipeline, the Cancun target and 200 optimizer runs. It preserves the original source unit names and default metadata. V5 reuses Wellspring.sol and WeeklyStaking.sol from v3-v4. The earlier V2 source was reconstructed from a later revision and confirmed against the creation bytes, including metadata.

Keep these files separate from the app build. Even a comment edit can change a metadata hash. The standalone funding and staking files under the root contracts directory serve the app build.

The offline check compares the five creation code hashes with [the recorded hashes](creation-hashes.json), in generation order. These exclude constructor arguments. The [accounting test](accounting.mjs) deploys the V5 vault and its budget on a disposable local chain. A synthetic market supplies 1,000 wei. The budget reserves 200 and splits the remaining 800 equally. Releasing the reservation increases each share to 500. The test checks the creator's claim. ExampleMarket is a test fixture only.

## Compare with the chain

```sh
npm run verify:deployed
```

Use a trusted Elysium archive RPC. Set ELYSIUM_RPC_URL to override the default. The verifier reads public deployment inputs and role addresses in memory. It sends read-only requests, including a constructor simulation, to that provider. It needs no wallet or key and sends no transactions.

For each factory it checks the pinned block and successful creation receipt, compares the entire compiled creation code with the transaction input before the arguments, and replays the constructor with the original input at the preceding block. The returned runtime must equal the deployed bytes, including immutables and metadata. Its hash must match the manifest. The verifier also checks that the code at the reported snapshot is unchanged.

For every listed vault and nonzero creator budget at the snapshot, it compares the runtime with the compiled template. Only compiler-declared immutable slots vary. Repeated slots for a single immutable must agree. This check does not establish that the instance was initialized with the intended values.

## Observed coverage

At Elysium block 15,869,205 all five factories matched exactly. V1 through V4 each listed one vault. V3 and V4 each listed one budget. All six child runtime templates matched. V5 listed no vaults, so its child accounting was exercised locally. Counts can change on later runs.

Matching bytes establishes which source reproduces the code. It does not certify the contracts, external market, operator roles or fund safety. This release contains no independent audit opinion.
