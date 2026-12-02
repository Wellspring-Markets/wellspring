import {Contract, Interface, formatEther, parseEther} from 'ethers';
import {network} from '../../sdk/index.mjs';
import {provider, call, readBatch, vault} from '../tokens/chain.js';

const split = new Interface(['function distributeFees() returns (uint256)']);
const lens = new Interface(['function creatorClaimable(address,bytes32) view returns (uint256)']);
const registry = new Contract(network.registry, ['function LENS() view returns (bytes32)', 'function get(bytes32) view returns (address)'], provider);
// The deployed keeper's minimum claim. It also checks gas cost and pool price before execution.
const minimum = parseEther('0.005');
const cadence = 15000;
const amountFormat = new Intl.NumberFormat(undefined, {maximumSignificantDigits: 9});
const amount = value => amountFormat.format(Number(formatEther(value)));

export function cycleProgress(onCycleChange) {
  const panel = document.getElementById('vault-view');
  const meter = document.getElementById('cycle-meter');
  const value = document.getElementById('cycle-amount');
  const status = document.getElementById('cycle-status');
  const minimumLabel = formatEther(minimum) + ' HYPE';
  let market, timer, busy = false, lensKey;

  function visible() { return market && !panel.hidden && !document.hidden; }
  async function update() {
    clearTimeout(timer);
    if (!visible() || busy) return;
    busy = true;
    const current = market;
    try {
      // eth_call simulates the split, including accrued fees owed to this vault.
      let fees;
      if (current.split) fees = call(current.address, split, 'distributeFees');
      else {
        lensKey ??= await registry.LENS();
        const reader = await registry.get(lensKey);
        fees = call(reader, lens, 'creatorClaimable', [current.hook, current.poolId]);
      }
      const [owed, sequence] = await readBatch([fees, call(current.address, vault, 'sequence')], 'latest');
      if (market !== current) return;
      const percent = Math.min(100, Number(owed) / Number(minimum) * 100);
      const shown = percent > 0 && percent < 0.01 ? '<0.01' :
        owed < minimum && percent > 99.99 ? '>99.99' : percent.toLocaleString(undefined, {maximumFractionDigits:2});
      value.textContent = amount(owed) + ' / ' + minimumLabel;
      meter.hidden = false;
      meter.value = percent;
      meter.setAttribute('aria-valuetext', amount(owed) + ' HYPE of ' + minimumLabel);
      status.textContent = shown + '% · ' + (owed >= minimum ? 'Minimum reached. The keeper checks gas and pool price before running.' : 'Vault fees available for the next cycle.');
      if (sequence !== current.sequence) onCycleChange();
    } catch {
      if (market === current) status.textContent = meter.hidden ? 'Fees unavailable. Retrying automatically.' : 'Showing the last reading. Retrying automatically.';
    } finally {
      busy = false;
      if (visible()) timer = setTimeout(update, market === current ? cadence : 0);
    }
  }
  document.addEventListener('visibilitychange', update);
  window.addEventListener('pageshow', update);
  window.addEventListener('pagehide', () => clearTimeout(timer));
  return {
    viewChanged: update,
    setMarket(next) { market = next; update(); }
  };
}
