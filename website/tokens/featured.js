import {formatUnits} from 'ethers';

export const featuredAddress = '0xfbb412467908c23225aced56c1b31fb4b9971c29';
export const featured = {
  address: featuredAddress, name: 'Wellspring', symbol: 'WELLSPRING',
  logo:'https://gateway.pinata.cloud/ipfs/bafkreierkmqwolwe3qmvop3uk3lj4nvwny2u4ufcgsijj5gd37yekchtcu'
};
export function marketURL(address) {
  const id = address.toLowerCase();
  return id === featuredAddress ? 'https://montramarkets.xyz/token/' + id : '/token/?address=' + id;
}

async function readFeaturedMarket() {
  const base='https://api.montramarkets.xyz/api/tokens/'+featuredAddress;
  const get=async path=>{
    const r=await fetch(base+path,{signal:AbortSignal.timeout(3500)});
    if (!r.ok) throw Error('Market unavailable');
    return r.json();
  };
  const [data,chart]=await Promise.all([get(''),get('/candles?interval=15m&limit=96').catch(()=>null)]);
  if (data.address?.toLowerCase()!==featuredAddress || data.quote?.symbol!=='HYPE') throw Error('Unknown market');
  const candles=(chart?.candles??[]).filter(c=>c.t>=Date.now()-86400000).sort((a,b)=>a.t-b.t);
  const price=data.price==null?null:Number(data.price),opening=data.launchedAt>Date.now()-86400000 && Number(candles[0]?.open);
  const rank=Number(data.launchBlock);
  return {...featured,price,supply:data.supply==null?null:Number(formatUnits(data.supply,18)),volume:data.volume24h,
    order:Number.isSafeInteger(rank) && rank>0 ? rank : 0,change:data.change24hPct==null?(opening?(price/opening-1)*100:null):Number(data.change24hPct),
    opening:Boolean(opening && data.change24hPct==null),samples:candles.map(c=>Number(c.close))};
}
export async function featuredMarket() {
  try { return await readFeaturedMarket(); }
  catch { return {...featured,order:0}; }
}
