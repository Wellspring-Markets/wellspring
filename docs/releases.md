# What this release lets you verify

The [network manifest](../ops/elysium-mainnet.json) lists five public Wellspring launch factories on Elysium. Their SDK interfaces describe calls and events. The [deployment source](../deployed/README.md) includes the launch factories, vaults and creator budgets, with separate compiler inputs for each generation. The live check reads receipts and constructor arguments from the chain without storing them in Git. Public addresses, calls and events can identify operators and vaults onchain.

The [contracts directory](../contracts/) includes the Tithe and Relics Chamber factories and contracts, voluntary funding, weekly staking and holder payouts. The [verification suite](release-verification.md) checks this source and its bundles, tests selected flows and replays historical holder data. It does not attest to the code running on a hosted site or certify custody, live service settings or any deployment. Historical site copies and their original hashes are excluded.

Run `python3 scripts/verify-public-scope.py` to check the five address pins and selected export exclusions. This check cannot establish wallet ownership or guarantee that future contributions contain no sensitive data.

The keeper endpoint is a disabled example with no schedule. The planner is available for review. The website queries public markets at runtime and can display live vault and wallet information. Static builds omit live market records. Keep publisher settings, credentials and generated reports private.

## Runtime data

The optional keeper library defaults to observation. It requires a supplied wallet, state store, RPC endpoint and explicit thresholds. Keep its results and durable outbox private. The disabled HTTP handler does not invoke it. The optional liquidity target handler uses LIQUIDITY_KV_REST_URL and LIQUIDITY_KV_REST_TOKEN for a Redis-compatible REST service.

Sign-in state is stored in the browser tab for up to 12 hours. Market and identity lookups contact external services. Launch artwork and profile uploads go to Montra. The directory includes a public featured token and its artwork link. Avoid real identities and live credentials when reviewing the application.

## Boundary pricing

The depth calculator generates Q128 multipliers from the tick ratio using integer bounds. The boundary test compares the ordered Q96 prices for every supported tick with a frozen sequence digest. This verifies compatibility at those ticks. It does not verify executable quotes or prices in a live market.
