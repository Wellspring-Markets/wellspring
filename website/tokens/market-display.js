const currencyKey = 'wellspring.market.currency';
const number = new Intl.NumberFormat('en-US',{maximumSignificantDigits:4});
const compact = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
const dollars = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});

export function preferredCurrency() {
  try { return localStorage.getItem(currencyKey)==='HYPE' ? 'HYPE' : 'USD'; }
  catch { return 'USD'; }
}

export function rememberCurrency(currency) {
  try { localStorage.setItem(currencyKey,currency); } catch {}
}

export function marketCap(price,supply) {
  return Number.isFinite(price) && Number.isFinite(supply) ? price*supply : null;
}

export const formatAmount = value => Math.abs(value)>=1000 ? compact.format(value) : number.format(value);

export function formatMoney(amount,currency) {
  if (!Number.isFinite(amount)) return '—';
  if (currency==='HYPE') return formatAmount(amount);
  if (amount>0 && amount<0.01) return '<$0.01';
  return '$'+(amount>=1000 || !amount ? formatAmount(amount) : dollars.format(amount));
}
