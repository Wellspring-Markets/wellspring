// Coinbase Exchange HYPE/USD. Each swap uses the closing price of the last
// completed hour, so a later exchange trade can never reprice an earlier swap.
const product = 'https://api.exchange.coinbase.com/products/HYPE-USD';
const hour = 3600;
const previousHour = time => Math.floor(time / hour) * hour - hour;
const closes = new Map();
const pending = new Map();
const rateKey = 'wellspring.hype-usd.hourly.v1';
// Completed hourly closes are shared by the chart and feed across reloads.
try {
  const saved = JSON.parse(localStorage.getItem(rateKey));
  if (Array.isArray(saved)) for (const [time,price] of saved.slice(-4096)) {
    if (Number.isSafeInteger(time) && Number.isFinite(price) && price > 0) closes.set(time,price);
  }
} catch {}

async function read(path) {
  const response = await fetch(product + path, {signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw Error('HYPE/USD unavailable');
  return response.json();
}

function loadWindow(start, end) {
  const key = start + '-' + end;
  if (pending.has(key)) return pending.get(key);
  const iso = seconds => new Date(seconds * 1000).toISOString();
  const params = new URLSearchParams({start:iso(start), end:iso(end + hour), granularity:String(hour)});
  const request = read('/candles?' + params).then(rows => {
    for (const [time, , , , close] of rows) {
      if (time >= start && time <= end && Number.isFinite(close) && close > 0) closes.set(time, close);
    }
    try { localStorage.setItem(rateKey, JSON.stringify(Array.from(closes).slice(-4096))); } catch {}
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function rateAt(time) {
  return closes.get(previousHour(time));
}

export async function loadRates(swaps) {
  const missing = [...new Set(swaps.map(swap => previousHour(swap.time)))].filter(t => !closes.has(t)).sort((a,b) => a-b);
  // The exchange accepts at most 300 candles per request. Skip inactive spans.
  for (let i = 0; i < missing.length;) {
    const start = missing[i++];
    while (i < missing.length && missing[i] - start < 298 * hour) i++;
    await loadWindow(start, missing[i-1]);
  }
  if (missing.some(time => !closes.has(time))) throw Error('Incomplete HYPE/USD history');
}

let spot, spotTime = 0, spotRequest;
const spotKey = 'wellspring.hype-usd.spot.v1';
try {
  const saved=JSON.parse(sessionStorage.getItem(spotKey));
  if (saved?.price>0 && Number.isFinite(saved.price) && saved.time<=Date.now()) {
    spot=saved.price;spotTime=saved.time;
  }
} catch {}
export function currentUsd() {
  if (Date.now() - spotTime < 60000) return Promise.resolve(spot);
  return spotRequest ??= read('/ticker').then(row => {
    const price = Number(row.price);
    if (!(price > 0 && Number.isFinite(price))) throw Error('Missing spot price');
    spotTime = Date.now();
    try { sessionStorage.setItem(spotKey,JSON.stringify({time:spotTime,price})); } catch {}
    return spot = price;
  }).finally(() => { spotRequest = null; });
}
