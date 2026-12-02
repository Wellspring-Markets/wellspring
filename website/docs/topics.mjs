// Worked examples from sdk/fee-policy.mjs. The static website also builds on its own.
function splitTable(percent) {
  const labels = ['Token vault', 'Coin creator', 'Wellspring treasury', 'Montra', 'Pool liquidity', 'Keeper'];
  const rows = percent === 3
    ? [[0.728, 0.588], [1.248, 1.008], [0.624, 0.504], [0.4, 0.4], [0, 0.5], [0, 0]]
    : [[0.96, 0.78], [0, 0], [0.64, 0.52], [0.4, 0.4], [0, 0.3], [0, 0]];
  return `<table><caption>${percent}% fee · HYPE per 100 HYPE traded</caption>
    <thead><tr><th scope="col">Recipient</th><th scope="col">At launch</th><th scope="col">Once pool fees start</th></tr></thead><tbody>
    ${rows.map(([before, after], i) => `<tr><th scope="row">${labels[i]}</th><td>${before}</td><td>${after}</td></tr>`).join('')}
    </tbody></table>`;
}

export const topics = [
  { id: 'launch', group: 'For creators', title: 'Launch a token', summary: 'Create a HYPE market and review your first buy.', body: `
    <p class="lead">You’ll need a token name, a ticker and a wallet with HYPE on Elysium. The wallet you use becomes the creator wallet.</p>
    <h2>Set up the token</h2>
    <ol><li>Sign in and open the <a href="/launch/">launch form</a>.</li>
    <li>Enter the name and ticker. You can add a description, social links and a logo. Paste an image link or upload a PNG, JPG, WebP or GIF up to 2 MB. Wellspring uses a still frame for animated files.</li>
    <li>Choose the trading fee. The 3% rate pays a creator share. The <a href="/docs/fees/">fee breakdown</a> shows what each recipient gets.</li></ol>
    <h2>Review the first buy</h2>
    <p>Leave <strong>First buy</strong> empty to launch without buying tokens. To buy in the launch transaction, enter the HYPE you want to spend. If you would receive less than 99% of the estimated tokens, the entire launch fails.</p>
    <p>Select <strong>Review launch</strong>. Check the name, ticker, fee split, first buy and total HYPE. Your wallet shows the network gas before you sign.</p>` },
  { id: 'fees', group: 'For creators', title: 'Trading fees', summary: 'See where the HYPE goes on each buy or sell.', body: `
    <p class="lead">On a 100 HYPE trade, a 3% fee generates 3 HYPE to split. At launch, the creator’s share is 1.248 HYPE. Once pool fees start, it is 1.008 HYPE.</p>
    ${splitTable(3)}
    <p>The vault uses its share to buy reserve tokens and add locked liquidity. The keeper submits those transactions and pays the gas. Montra and Wellspring each receive their own share.</p>
    <h2>What changes at 2%?</h2><p>The same trade generates 2 HYPE in fees. The vault and treasury receive shares, and the creator payout is zero.</p>
    ${splitTable(2)}
    <p>These examples use the Wellspring launch fee policy. On <strong>Review launch</strong>, switch between <strong>At launch</strong> and <strong>Pool fees active</strong> to see each recipient’s share. To collect a creator balance, see <a href="/docs/creator/">Claim creator fees</a>.</p>` },
  { id: 'creator', group: 'For creators', title: 'Claim creator fees', summary: 'Check what your wallet can claim in My launches.', body: `
    <p class="lead">Sign in with the wallet that launched the token. At the 3% trading fee, that wallet receives a creator share. The 2% rate has no creator payout.</p>
    <h2>Collect a balance</h2><ol><li>Open <a href="/my-launches/">My launches</a> and find your token.</li><li>Check the HYPE marked <strong>claimable</strong>. Where a liquidity budget or staking allocation is enabled, those allocations can reduce the amount available to claim.</li><li>Select <strong>Claim HYPE</strong> and confirm in your wallet. The app updates the balance after the transaction confirms.</li></ol>
    <h2>If you don’t see a claim</h2><p>If the token is missing, check the connected wallet address. If the token is listed, read its fee panel. Older launches can route their creator fees to the vault. For a launch with a creator payout, the claimable balance updates as fees are distributed.</p>
    <p>Each entry also shows reserve holdings, locked liquidity and completed <a href="/docs/vault/">vault cycles</a>.</p>` },
  { id: 'markets', group: 'Markets and vaults', title: 'Read a token chart', summary: 'Read price, market cap, volume and individual trades.', body: `
    <p class="lead">Find a token in <a href="/tokens/">Token markets</a> by name, ticker or contract address. If tokens share a ticker, use the full address.</p>
    <h2>Choose what to measure</h2><p>In <strong>Token Chart</strong>, select <strong>Price</strong> for the price of one token, or <strong>Market cap</strong> for the pool price multiplied by the total supply. Switch between HYPE and USD. Each candle shows the open, high, low and close for its interval.</p>
    <h2>Find a vault buy</h2><p>The bars under the candles split volume into regular buys, vault buys and sells. Turn off <strong>Regular buys</strong> and <strong>Sells</strong> in the legend to isolate vault buying.</p><p>Select a candle for its trades and volume in HYPE and USD. Vault buys count toward total buy volume. Select a trade to highlight its candle, or choose <strong>Back to full feed</strong> to see all trades again.</p>` },
  { id: 'trade', group: 'Markets and vaults', title: 'Buy or sell', summary: 'Read your quote and minimum before confirming a swap.', body: `
    <p class="lead">Open a Wellspring token from <a href="/tokens/">Token markets</a> and go to its <strong>Trade</strong> panel. Sign in with the wallet you’ll use for the swap.</p>
    <h2>Enter the amount</h2><p>Choose <strong>Buy</strong> to spend HYPE. The quick amounts fill in how much to spend. Choose <strong>Sell</strong> to enter a token amount or select a percentage of your token balance.</p>
    <h2>Check the quote</h2><p><strong>Estimated receive</strong> is the expected output. <strong>Minimum receive</strong> is the lowest amount your slippage setting allows. If the swap would return less, it fails.</p>
    <p>Review the quote and confirm in your wallet. If a sale requires a token approval, confirm the approval first, then review and sign the swap.</p>` },
  { id: 'vault', group: 'Markets and vaults', title: 'Follow a vault cycle', summary: 'Track the next cycle, reserve purchases and locked liquidity.', body: `
    <p class="lead">Open your token from <a href="/tokens/">Token markets</a> and select <strong>Vault Growth</strong>. The progress bar shows how much HYPE in fees is available for the next cycle.</p>
    <h2>When does a cycle run?</h2><p>The bar updates automatically while the tab is visible. Reaching the minimum makes a cycle eligible. The keeper also checks gas cost and the pool price before submitting it.</p>
    <h2>Where does the HYPE go?</h2><p>While the reserve is below target, the vault can use up to a quarter of the claimed HYPE to buy tokens for the reserve. It uses half of the remaining claim to buy tokens for liquidity and pairs them with HYPE in its locked pool position.</p>
    <h2>Inspect a completed cycle</h2><p>Select a cycle to see the reserve purchase and the deposit. The comparison estimates how much HYPE a seller would have received at the same pool price, with and without that deposit, before trading fees.</p><p><strong>Explorer</strong> opens the cycle transaction. <strong>Contract</strong> opens the vault address.</p>` },
  { id: 'api', group: 'Developer reference', title: 'Market data API', summary: 'Fetch the directory or a token’s swap history.', body: '' }
];
