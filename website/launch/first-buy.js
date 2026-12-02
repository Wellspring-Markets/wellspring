import {Contract, formatEther, parseEther} from 'ethers';
import {network, montra} from '../../sdk/index.mjs';
import {currentUsd} from '../token/chart-usd.js';

const supply = 1_000_000_000;
const compact = new Intl.NumberFormat('en', {notation:'compact', maximumSignificantDigits:3});
const currency = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'});
const lensAbi = ['function seedPreview(address factory,uint256 configId,uint256 supply) view returns (int24 startTick,(int24 tickLower,int24 tickUpper,uint128 liquidity) seed)'];

export function firstBuyPreview(provider, form, address) {
  const note = document.getElementById('buy-estimate');
  const balance = document.getElementById('buy-balance');
  const registry = new Contract(network.registry, montra.LaunchpadRegistry, provider);
  const seeds = new Map();
  let revision = 0, timer, balanceOwner, balanceRevision = 0;

  async function readSeed(factory, configId) {
    const key = factory + '/' + configId;
    if (!seeds.has(key)) {
      const request = registry.LENS().then(id => registry.get(id)).then(lens =>
        new Contract(lens, lensAbi, provider).seedPreview(factory, configId, parseEther(String(supply))));
      seeds.set(key, request);
      request.catch(() => seeds.delete(key));
    }
    return seeds.get(key);
  }
  async function readBalance(owner) {
    const current = ++balanceRevision;
    balanceOwner = owner;
    balance.textContent = '';
    if (!owner) return;
    try {
      const amount = Number(formatEther(await provider.getBalance(owner)));
      if (current === balanceRevision) balance.textContent = 'Balance ' + amount.toLocaleString('en', {maximumSignificantDigits:5});
    } catch { if (current === balanceRevision) balanceOwner = undefined; }
  }
  return function refresh(visible, market, selected, configId) {
    clearTimeout(timer);
    const current = ++revision;
    if (!visible) return;
    const owner = address();
    if (owner !== balanceOwner) readBalance(owner);
    let raw;
    try { raw = parseEther(form.elements.firstBuy.value.trim() || '0'); }
    catch { note.textContent = 'Enter a HYPE amount with up to 18 decimal places.'; return; }
    if (raw <= 0n) {
      note.textContent = raw < 0n ? 'Enter a positive amount or leave this empty.' : 'Leave empty to launch without buying.';
      return;
    }
    note.textContent = 'Estimating your first buy…';
    if (!market || !selected) {note.textContent = market ? 'Choose a trading fee to estimate your first buy.' : 'Waiting for market pricing.'; return;}
    timer = setTimeout(async () => {
      try {
        const {startTick, seed} = await readSeed(market.marketAddress, configId);
        if (current !== revision) return;
        // HYPE is native currency0. Compute the exact-input move through the opening seed range.
        const start = 1.0001 ** (Number(startTick) / 2);
        const liquidity = Number(seed.liquidity);
        const input = Number(raw) * (1 - Number(selected.config.totalFeePips) / 1e6);
        const ratio = input * start / liquidity;
        if (!liquidity || start / (1 + ratio) < 1.0001 ** (Number(seed.tickLower) / 2)) {
          note.textContent = 'This amount exceeds the opening liquidity. Try a smaller buy.'; return;
        }
        const tokens = input * start * start / (1 + ratio) / 1e18;
        const share = tokens / supply * 100;
        const ticker = form.elements.ticker.value.trim() || 'tokens';
        const estimate = 'About ' + compact.format(tokens) + ' ' + ticker + ' · ' +
          (share < .01 ? 'under 0.01%' : share.toLocaleString('en', {maximumFractionDigits:2}) + '%') + ' of supply';
        note.textContent = estimate;
        const usd = await currentUsd().catch(() => null);
        if (current === revision && usd) note.textContent = estimate + ' · ' + currency.format(Number(formatEther(raw)) * usd);
      } catch {
        if (current === revision) note.textContent = 'Estimate unavailable. Your wallet will check the buy before you launch.';
      }
    }, 240);
  };
}
