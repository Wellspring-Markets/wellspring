import {vault,provider} from '../tokens/chain.js';
import deployment from '../app/network.json';
import {pricePoints} from './chart-data.js';
import {isVaultBuy} from './candles.js';
import {marketHistoryAt,sameMarket} from '../../sdk/market-history.mjs';

// Keep exact BigInt volumes in IndexedDB. A checkpoint and its new trades commit
// together, including checkpoints for blocks containing no swaps.
const storeName = 'checkpoints';
let database;
function openDatabase() {
  return database ??= new Promise((resolve,reject) => {
    const req = indexedDB.open('wellspring.trades.v1.' + deployment.factory, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(storeName);
      req.result.createObjectStore('trades');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = req.onblocked = () => reject(Error('History storage unavailable'));
  });
}
const chunks = key => IDBKeyRange.bound([key,0],[key,Number.MAX_SAFE_INTEGER]);
const read = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function restoreHistory(key) {
  try {
    const db = await openDatabase();
    const tx = db.transaction([storeName,'trades']);
    const [head, batches] = await Promise.all([
      read(tx.objectStore(storeName).get(key)),read(tx.objectStore('trades').getAll(chunks(key)))
    ]);
    if (!head) return null;
    const cycles = head.cycles?.map(log => ({...log,args:vault.parseLog(log).args})) ?? null;
    return {...head,cycles,points:batches.flat()};
  } catch { return null; }
}

async function storeHistory(key,state,previous,added) {
  try {
    const db = await openDatabase();
    const tx = db.transaction([storeName,'trades'],'readwrite');
    const heads = tx.objectStore(storeName), trades = tx.objectStore('trades');
    const request = heads.get(key);
    request.onsuccess = () => {
      const head = request.result;
      // Another tab may have committed a later checkpoint while this one read the chain.
      if (head && head.block > state.block) return;
      const append = previous && head?.hash === previous.hash && sameMarket(head,previous);
      if (!append) trades.delete(chunks(key));
      const batch = append ? added : state.points;
      if (batch.length) trades.put(batch.map(({cycle,...point})=>point),[key,state.block]);
      const {points,cycles,...meta} = state;
      heads.put({...meta,cycles:cycles?.map(({args,...log})=>log) ?? null},key);
    };
    await new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onerror=tx.onabort=()=>reject(tx.error);
    });
  } catch {} // Quota limits and private browsing must not interrupt live reads.
}

const readBlock = number => provider.getBlock(number);

// Cached checkpoints may improve the first paint until this page has observed
// live history. Only a canonical parent can contribute trades to the next head.
export function tokenTradeHistory(key, {render, notice, retryRates, identify}) {
  let current, lastFailure, live = false, acceptingSeeds = true, rebuildFromLaunch = false;

  function seed(saved) {
    if (!acceptingSeeds || live || !Array.isArray(saved?.points) || !Number.isSafeInteger(saved.block) ||
        (current && current.block >= saved.block)) return;
    render(saved);
    current = saved;
    notice(lastFailure ?? 'Trades through block '+saved.block.toLocaleString()+' · Checking for updates…');
    if (saved.name) identify(saved);
  }

  async function shared(url) {
    const response = await fetch(url);
    if (!response.ok) return;
    const data = await response.json();
    if (data.address?.toLowerCase() !== key) return;
    seed({...data,points:data.points.map(p=>({...p,volume:BigInt(p.volume)})),
      cycles:data.cycles.map(log=>({...log,args:vault.parseLog(log).args}))});
    return data;
  }

  async function advance(header, previous, {points, added}, terms, redraw) {
    const next = {...terms,points,block:header.number,hash:header.hash,time:header.timestamp};
    if (redraw) render(next);
    else retryRates();
    current = next;
    rebuildFromLaunch = false;
    lastFailure = null;
    live = true;
    notice('');
    await storeHistory(key,next,previous,added);
  }

  return {
    get cached() { return Boolean(current && (!live || rebuildFromLaunch)); },
    get live() { return live && !rebuildFromLaunch; },
    failed(message) {
      lastFailure = message;
      if (current) notice(message);
      return Boolean(current);
    },
    clear() { current = null; live = false; acceptingSeeds = false; },
    async restore() {
      try {
        const saved = await restoreHistory(key);
        if (saved) { seed(saved); return; }
        const first = await shared('/market-snapshots/'+key+'.json');
        if (!live && acceptingSeeds && (!first || Date.now()/1000-first.time>3600))
          await shared('/api/markets?address='+key);
      } catch {} // The live read proceeds even if a local or shared checkpoint is unreadable.
    },
    async at(market, header) {
      const range = await marketHistoryAt({market,header,saved:rebuildFromLaunch?null:current,readBlock});
      const previous = range.parent;
      return {
        cycles:previous?.cycles,
        async refresh(launch, cycles, terms) {
          const points = previous ? range.trades(null,pricePoints) :
            launch.then(origin=>range.trades(origin.blockNumber,pricePoints));
          const [trades,all,launchTime] = await Promise.all([points,cycles.catch(()=>null),
            previous?.launchTime ?? launch.then(origin=>origin.time)]);
          await advance(header,previous,trades,{...market,...terms,cycles:all,launchTime,
            price:terms.price ?? trades.points.at(-1)?.price},true);
        }
      };
    },
    async poll(header) {
      if (!live) return false;
      const previous = current;
      const range = await marketHistoryAt({market:previous,header,saved:previous,readBlock});
      if (range.atHead) { retryRates(); return false; }
      if (!range.parent) {
        // Keep the displayed trades until the full reload can replace them.
        rebuildFromLaunch = true;
        return true;
      }
      const trades = await range.trades(null,pricePoints);
      await advance(header,previous,trades,{...previous,price:trades.added.at(-1)?.price ?? previous.price},trades.added.length>0);
      return trades.added.some(point=>isVaultBuy(point,previous.vault));
    }
  };
}
