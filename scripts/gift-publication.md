# Review a closed Gift week

Set `ELYSIUM_RPC_URL` to the primary Elysium archive and `GIFT_RECEIPTS_RPC_URL` to an archive run by a separate operator. The second endpoint needs historical block headers, transaction receipts and contract state. Use the same chain and distinct endpoint origins.

```sh
umask 077
mkdir -p out
node scripts/gift-week.mjs CHAMBER VAULT ORIGINAL_TOKEN_LAUNCH_BLOCK WEEK_START > out/gift-week-review.json
```

A successful review writes the pinned origin, binding and launch transaction hashes, funding, canonical close block and hash, transfer count and SHA-256 digest, holder allocations in wei, proofs, and settlement calldata. Use the original token launch block for V4 attachments. Keep the manifest private. V5 uses the designated publisher address. This command prepares a report without signing or broadcasting. If the command fails or the report is incomplete, stop. Do not use the partial report.

The primary reconstructs token-seconds from indexed transfers and supplies the block headers. The witness recomputes each header’s canonical RLP hash and checks every height and parent link through the close hash independently read from its archive. This authenticates the bloom and timestamp before they can affect the final manifest. On every bloom-positive block the independent archive supplies the transaction list and every receipt. Each receipt and log must match its position. Both reconstructions must agree on the transfer digest, eligible interval, exclusions, total token-seconds, root and claims.

The primary still serves one header per block from token launch through the close. Independent-archive usage depends on bloom-positive blocks and their transaction counts. Exhausted capacity leaves the week pending. Accepting a Gift, booking fees and withdrawing an accepted Gift use the on-chain Chamber directly.

Run `node scripts/prove-gift-archive-week.mjs` with the two endpoint variables to reproduce the historical transport check. It compares an indexed asset with independently replayed receipts across Elysium’s first calendar week. Measure capacity for a busy funded week separately.

Set GIFT_PUBLISHER_ADDRESS privately to the expected publisher before verifying a funded week.
