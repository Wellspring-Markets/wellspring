# Change a local launch

After the [build](../README.md), run `npm run preview:chambers`. Anvil copies Elysium at the V5 block listed in the network manifest. If the public endpoint can’t serve that block, set `ELYSIUM_RPC_URL` to a trusted archive endpoint. Use only the local test wallets.

Open the printed `Seeded` link. Find the same token in [the seed request](../local/edition-preview.mjs). Follow `prepareLaunch` to see how the SDK builds the transaction and `chamberReceipt` to see how it identifies the Relics series.

Stop with Ctrl+C. Change the name and symbol in the Iris request, restart the preview and open the new link. Compare the token name and Relics terms with the first run. Stopping Anvil discards your local chain changes.

The preview seeds Relics. See the [verification guide](release-verification.md) for the Tithe and Relics browser fixtures.
