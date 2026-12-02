import { formatEther } from 'ethers';
import { depositMetrics } from './deposit-metrics.js';
import { provider } from '../tokens/chain.js';

const el = id => document.getElementById(id);
const shortNumber = new Intl.NumberFormat('en-US',{maximumSignificantDigits:3});
const compactUnits = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
function lockedUnits(value) {
  if (value >= 10n**21n) return Number(value).toExponential(2);
  if (value >= 10n**18n) return shortNumber.format(Number(value)/1e18)+' quintillion';
  if (value >= 10n**15n) return shortNumber.format(Number(value)/1e15)+' quadrillion';
  return compactUnits.format(value);
}
function showHype(value) {
  const amount = Number(formatEther(value));
  if (value !== 0n && Math.abs(amount) < 1e-12) return shortNumber.format(value)+' wei';
  if (value !== 0n && Math.abs(amount) < 1e-6) return shortNumber.format(amount*1e9)+' nHYPE';
  return shortNumber.format(amount)+' HYPE';
}
function tokenAmount(value) {
  const amount=Number(formatEther(value));
  return amount < 1 ? shortNumber.format(amount) : amount.toLocaleString('en-US',{maximumFractionDigits:2});
}
function showEstimate(id,value,sign='') {
  const cell=el(id);
  cell.textContent=sign+showHype(value);
  cell.title=sign+formatEther(value)+' HYPE';
}
const href = new URL(location.href);
const requested = href.searchParams.get('cycle');
export const requestedSequence = /^[1-9]\d{0,19}$/.test(requested) ? BigInt(requested) - 1n : null;

let selected, market, rendered;
const receipts = new Map();

export function setDepositMarket(value) {
  market = value;
}
export function setDepositCycle(cycle, symbol) {
  selected = {cycle, symbol};
  renderDeposit();
}
export function clearDeposit() {
  selected = rendered = null;
  el('deposit-impact').hidden = true;
}

export async function renderDeposit() {
  if (!selected || !market || el('vault-view').hidden) return;
  const {cycle, symbol} = selected;
  const key = cycle.blockHash + ':' + cycle.transactionHash + ':' + cycle.index;
  if (rendered === key) return;
  rendered = key;
  el('deposit-impact').hidden = false;
  el('impact-title').textContent = 'Cycle ' + (cycle.args.sequence + 1n) + ' deposit';
  el('impact-units').textContent = '+' + lockedUnits(cycle.args.liquidityAdded) + ' locked position units';
  el('impact-units').title = cycle.args.liquidityAdded.toLocaleString('en-US')+' locked position units';
  el('impact-assets').textContent = '';
  el('impact-values').hidden = true;
  el('impact-example').textContent = 'Reading this deposit’s receipt…';
  const receiptLink = 'https://elysium.kinetiq.xyz/tx/' + cycle.transactionHash;
  el('impact-receipt').href = receiptLink;
  const url = new URL(location.href);
  url.searchParams.set('cycle', String(cycle.args.sequence + 1n));
  el('impact-share').href = url.href;
  el('impact-share').textContent = 'Copy cycle link';
  el('impact-share').onclick = async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !navigator.clipboard) return;
    event.preventDefault();
    try {
      await navigator.clipboard.writeText(url.href);
      if (rendered === key) el('impact-share').textContent = 'Link copied';
    } catch { location.assign(url.href); }
  };
  try {
    if (!receipts.has(key)) {
      if (receipts.size >= 32) receipts.delete(receipts.keys().next().value);
      receipts.set(key, provider.send('eth_getTransactionReceipt', [cycle.transactionHash]));
    }
    const receipt = await receipts.get(key);
    if (rendered !== key) return;
    const {hype,tokens,comparison} = depositMetrics(receipt, cycle, market);
    el('impact-assets').textContent = '≈ ' + showHype(hype) + ' + ' + tokenAmount(tokens) + ' ' + symbol + ' in added principal at the deposit price.';
    if (!comparison) {
      el('impact-example').textContent = 'A sell within this price range is too small to compare.';
      return;
    }
    const {amount, without, withDeposit} = comparison;
    el('impact-example').textContent = 'Estimated HYPE for selling ' + tokenAmount(amount) + ' ' + symbol + ' at the cycle’s pool price, before trading fees.';
    showEstimate('impact-without',without);
    showEstimate('impact-with',withDeposit);
    const delta = withDeposit - without;
    showEstimate('impact-delta',delta,delta > 0n ? '+' : '');
    el('impact-values').hidden = false;
  } catch {
    receipts.delete(key);
    if (rendered !== key) return;
    el('impact-example').textContent = 'The historical comparison is unavailable. Refresh to retry or open the receipt.';
    rendered = null;
  }
}
