# Optional Chamber integration

`WellspringV5.launchWithChamber(request, uint8 kind, uint16 dedicationBps, bytes terms)` launches a creator-fee token and binds one Chamber atomically. Kind 1 is Relics (Edition). Kind 2 is Tithe (Gift). The ordinary launch entry points remain available. V5 accepts immutable adapter factory addresses at deployment. A zero address disables that kind.

Each adapter factory implements `create(address token,address creator,address funder,bytes calldata terms) external returns(address chamber)`. The adapter receives the real Montra token, signing creator, authorized funding contract, and the kind-specific ABI payload. The factory may be called by anyone. Only receipts from the configured Wellspring factory or its registry establish provenance. No mutable bind step is needed.

Each Chamber implements `isOpen() external view returns(bool)` and `deposit() external payable`. Only funder may call deposit. `msg.value` is already the Chamber allocation in native HYPE. Do not multiply by `dedicationBps` again. Return false from isOpen only when future income should revert to the creator. A Gift fallback that still collects income stays open.

## Find the Chamber

`V5.registry()` returns the registry. `registry.chamberOf(token)` returns the Chamber. `registry.ChamberBound(address indexed token,address indexed creator,address indexed chamber,uint8 kind,uint16 dedicationBps,address funder,bool voluntary)` is emitted in the launch receipt.

## Route creator income

The V5 budget applies the dedication to income remaining after LP and staking, including released LP reservations. Optional holder payouts apply to the creator's remainder when routed there. Existing registered V4 creator-fee tokens can use creator-signed `registry.attachVoluntary(token,kind,dedicationBps,terms)`, then `budget.claim(funder)`. Each voluntary claim sends gross available income to that funder. It forwards the dedicated share and credits the creator with the rest.

## Enable an adapter in the studio

For browser discovery the registry also exposes `kindOf(token)`. A release manifest with `chamberVersion` 1 and `chamberKinds` [1], [2], or [1,2] enables only the installed adapters in the launch studio. Leave those fields absent for V1–V4. Gift supplies `website/chambers/gift-fields.js` and `sdk/gift-launch.mjs`. See [Tithe integration](gift-chamber.md) for the token page, verifier and weekly publication flow.

Edition terms are ABI-encoded (uint256 lifetimeCap,uint256 tokenCost,uint16 redemptionBps,string artworkURI). The mint cost uses the launch token's 18-decimal base units. The on-chain cap times cost cannot exceed the token's total supply. The release advertises the Chamber only after its registry, trusted adapters and launch factory have been deployed together.
