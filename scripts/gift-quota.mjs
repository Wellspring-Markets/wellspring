import {createHash} from 'node:crypto';
import {isIP} from 'node:net';

// A single atomic decision charges both counters or neither. Each action has
// its own daily pool so paid lookups cannot consume attestation capacity.
const giftLimits = Object.freeze({
  resolve: {minute: 6, day: 60},
  instruction: {minute: 12, day: 240},
  attest: {minute: 5, day: 40}
});

function countersFor(action) {
  const prefix = '{gift-v1-' + action + '}';
  return {
    dailyKey: prefix + ':day',
    clientPrefix: prefix + ':ip:',
    nearLimit: Math.ceil(giftLimits[action].day * 0.8)
  };
}

export async function requireGiftCapacity(command) {
  await Promise.all(Object.keys(giftLimits).map(async action => {
    const {dailyKey, nearLimit} = countersFor(action);
    const used = await command('GET', dailyKey);
    if (Number(used) >= nearLimit) throw Error('capacity');
  }));
}

const reserve = `
local daily = tonumber(redis.call('GET', KEYS[1]) or '0')
local client = tonumber(redis.call('GET', KEYS[2]) or '0')
if daily >= tonumber(ARGV[1]) then return {0, redis.call('TTL', KEYS[1]), daily} end
if client >= tonumber(ARGV[2]) then return {0, redis.call('TTL', KEYS[2]), daily} end
daily = redis.call('INCR', KEYS[1])
if daily == 1 then redis.call('EXPIRE', KEYS[1], 86400) end
if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], 60) end
return {1, 0, daily}`;

export async function checkGiftQuota(req, action, env = process.env, post = fetch) {
  const limits = giftLimits[action];
  const url = env.GIFT_KV_REST_API_URL, token = env.GIFT_KV_REST_API_TOKEN;
  if (!limits || !url || !token) throw Error('quota_unconfigured');
  const source = req.headers?.['x-vercel-forwarded-for'] || req.headers?.['x-real-ip'];
  const ip = typeof source === 'string' ? source.split(',')[0].trim() : '';
  // Missing platform identity shares one conservative bucket.
  const client = createHash('sha256').update(isIP(ip) ? ip : 'unknown').digest('hex');
  const {dailyKey, clientPrefix, nearLimit} = countersFor(action);
  const result = await post(url, {
    method: 'POST', headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'},
    body: JSON.stringify(['EVAL',reserve,2,dailyKey,clientPrefix + client,limits.day,limits.minute]),
    signal: AbortSignal.timeout(3500)
  });
  if (!result.ok) throw Error('quota_unavailable');
  const {result: counters} = await result.json();
  if (!Array.isArray(counters) || counters.length !== 3 ||
      !counters.every(Number.isSafeInteger) || ![0,1].includes(counters[0])) throw Error('quota_unavailable');
  const [admitted, ttl, used] = counters;
  if (admitted && used === nearLimit) console.warn(JSON.stringify({event:'gift_quota_near_limit', action}));
  return {allowed: admitted === 1, retryAfter: admitted ? 0 : Math.max(1,ttl)};
}
