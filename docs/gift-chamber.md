# Tithe

The contracts and SDK call this Chamber Gift.

A creator chooses an X account and a fixed share of available creator HYPE during launch. The Gift stores the resolved account ID and the handle observed at lookup. The V5 launch receipt binds the token, creator, funding contract, Gift and dedication rate. Its seven-day acceptance window starts in that transaction. The public token page shows the actual deadline and current chain timestamp. A later handle change preserves the account's rights.

## Funding and custody

V5 registers kind 2 and binds its budget in the same transaction as the Montra launch. A checkpoint books fees, reserves liquidity and eligible staking rewards, then calculates the Gift share of the remaining HYPE. The same deduction applies to released liquidity reservations. The budget carries fractional basis points into the next booking. Only the authorized funding contract can deposit, and Gift accounts for the whole deposit. The creator may withdraw the residual to their chosen address, including an optional holder pot. Anyone can checkpoint.

An existing V4 creator-fee launch can use the shared registry's voluntary attachment. The creator must call the V4 budget's claim with the voluntary funding address. Each such claim passes the gross available HYPE to the funder, which pays the dedication to Gift and credits the rest to the creator. An attachment starts its own seven-day window. The existing V4 creator retains control of future claim destinations.

Pending HYPE becomes credit when an attestation first designates a wallet. Later deposits credit the current wallet. A fresh proof can change that wallet after acceptance, including after day seven. Previously credited HYPE remains withdrawable by its original wallet. A failed transfer restores the credit through transaction rollback. The recipient can choose a different withdrawal destination.

If nobody has accepted the Gift by the deadline, the contract stops accepting initial proofs. Anyone may finalize after that point. The next deposit also finalizes if needed. Pending and future allocations permanently fund weekly holder payouts. The Gift continues accepting deposits.

## Identity and proof authority

The Wellspring verifier signs two EIP-712 message types. At launch, a ten-minute signed identity lookup binds the immutable X account ID and observed handle to the Elysium chain, verifier contract and signer generation. The Gift constructor checks this signature. The creator reviews both identity fields before signing the launch.

For acceptance or wallet rotation, the recipient connects their chosen wallet, requests an instruction and publishes its exact text from the named X account. The evidence service reads the post ID from X, checks author ID, exact text, posting time and expiry, and rejects referenced posts. Text includes the wallet, Chamber, chain, stable X ID, nonce, signer generation and expiry. The service reads these values from the registered Gift. Its EIP-712 signature binds the same fields with the Chamber as verifying contract. Anyone can relay it. The contract checks the single-use sequential nonce and the current signer generation, even when the caller is a different wallet.

The verifier administrator can change the signing key. Every rotation increments the generation, invalidating outstanding wallet proofs and identity lookups, even if an old key is reinstated. A compromised verifier key or administrator can misidentify an account and authorize future payouts. Already withdrawn HYPE and prior wallet credits stay with their respective owners. A signer outage blocks acceptance. The deadline still applies.

The production adapter uses server-only X_BEARER_TOKEN, GIFT_SIGNER_KEY, GIFT_VERIFIER and GIFT_REGISTRY. The registry and verifier must belong to the same Elysium release. Source reads and proof signing use the configured registry and active signer. Missing configuration returns HTTP 503. The public unit tests use synthetic identities. The browser recovery fixtures and historical holder replay cover separate parts of the flow. This release does not include a complete Tithe launch fork proof or verify live X access and signer custody.

## Holder payouts

The Gift contract funds Monday-based UTC epochs. The eligibility calculation starts at the later of the epoch start and the Gift deadline. It reconstructs balances from the original token launch, includes eligible token-seconds up to the weekly close, and excludes the custody and infrastructure addresses enumerated by sdk/holder-distribution.mjs. Integer largest-remainder allocation distributes every funded wei, with address order breaking ties.

The adapter fixes the publisher address at deployment. Holders must trust that publisher. Only it can authorize a closed epoch's root or attest to an empty week and carry that pot into the current week. It can publish an incorrect root or delay settlement. The contract limits claims to the epoch's funding, prevents repeat settlement and duplicate claims, and leaves funds in custody while the publisher is offline. Repeated zero-weight weeks can carry forward. If the publisher loses access, settlement waits until it regains control of the same address. No creator signature is required.

The operator and holder page both validate the original token launch receipt, replay the original transfer history against a safe weekly close, and compute the same tree. The holder page checks its reconstructed root against the published root before offering a claim. The publisher CLI also prints the individual proofs and unsigned publication calldata. No private key is required to calculate or inspect them.

```sh
node scripts/gift-week.mjs CHAMBER VAULT TOKEN_LAUNCH_BLOCK WEEK_START_UNIX
```

## Integration

The shared SDK's prepareLaunch accepts creatorPremiumBps 100 and chamber containing kind 2, dedicationBps and encoded terms. sdk/gift-launch.mjs exports encodeGiftTerms, giftKind and giftLaunchReview. website/chambers/gift-fields.js exports mountGiftFields. See [the editor source](../website/chambers/gift-fields.js) for its callbacks. Register the deployed GiftChamberFactory with the V5 registry, then include 2 in the deployment manifest's chamberKinds and set chamberVersion to 1. The public release manifest enables both Chamber kinds on V5 and retains V1–V4 for historical discovery.

| Function | Selector |
| --- | --- |
| V5 launchWithChamber(request,uint8,uint16,bytes) | 0x37ee9fd0 |
| Gift adapter create(address,address,address,bytes) | 0x649b2b95 |
| isOpen() | 0x47535d7b |
| deposit() | 0xd0e30db0 |
| designate(address,uint256,bytes) | 0x08d07b48 |
| withdraw(address) | 0x51cff8d9 |
| finalizeExpiry() | 0x3938640f |
| settleWeek(uint256,bytes32) | 0xa178bada |
| claim(uint256,uint256,bytes32[],address) | 0x09ed28f1 |

scripts/build.mjs registers GiftChamber.sol and outputs SDK ABIs and deployment bytecode for GiftVerifier, GiftChamberFactory and GiftChamber. scripts/build-website.mjs bundles the launch and token entry points and website/api/gift-proof.mjs. The shared editor displays kind 2 on an enabled deployment. The public token page reads the registry's kind and binding event at the Chamber's creation block. A confirmed launch receipt links directly to the Gift tab.

## Verification

Run `npm test` after building. See [verification](release-verification.md) for the browser and archive checks.

The authenticated health monitor requires GIFT_MONITOR_X_USERNAME (without @) and GIFT_MONITOR_X_ID (a decimal string) in its server environment. Configure both before enabling the monitor. Missing or invalid settings return HTTP 503. The cached result is scoped to the configured identity.
