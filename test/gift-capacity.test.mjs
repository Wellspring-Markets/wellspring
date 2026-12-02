import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {AbiCoder, JsonRpcProvider, Wallet} from 'ethers';
import monitor from '../scripts/gift-health.mjs';
import {createGiftProofHandler} from '../scripts/gift-proof-handler.mjs';

const storeUrl = 'https://store.test';

function controlledStore() {
  const entries = new Map();
  const reads = [];
  let now = 0;

  function record(key) {
    const entry = entries.get(key);
    return entry && entry.expires > now ? entry : null;
  }

  function charge(key, ttl) {
    const entry = record(key) || {count: 0, expires: now + ttl};
    entry.count++;
    entries.set(key, entry);
  }

  return {
    reads,
    unavailable: false,
    advance(seconds) { now += seconds; },
    count(key) { return record(key)?.count || 0; },
    async fetch(url, options) {
      assert.equal(url, storeUrl);
      assert.equal(options.headers.authorization, 'Bearer store-token');
      if (this.unavailable) return {ok: false};
      const [op, ...args] = JSON.parse(options.body);
      let result;
      if (op === 'GET') {
        const [key] = args;
        reads.push(key);
        result = key.startsWith('gift-monitor:x:') ? 'ready' : record(key)?.count.toString() ?? null;
      } else {
        assert.equal(op, 'EVAL');
        const [, keyCount, daily, client, dayLimit, minuteLimit] = args;
        assert.equal(keyCount, 2);
        const full = [[daily, dayLimit], [client, minuteLimit]].find(([key, limit]) => this.count(key) >= limit);
        if (full) result = [0, record(full[0]).expires - now, this.count(daily)];
        else {
          charge(daily, 86400);
          charge(client, 60);
          result = [1, 0, this.count(daily)];
        }
      }
      return {ok: true, json: async () => ({result})};
    }
  };
}

function response() {
  return {headers: {}, setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, end() { return this; }};
}

test('the authenticated monitor reads admitted Tithe requests through threshold, denial and expiry', async t => {
  const signer = Wallet.createRandom();
  const store = controlledStore();
  t.mock.property(process, 'env', {...process.env, GIFT_MONITOR_TOKEN: 'monitor-token',
    GIFT_MONITOR_X_USERNAME: 'Example', GIFT_MONITOR_X_ID: '12345',
    GIFT_KV_REST_API_URL: storeUrl, GIFT_KV_REST_API_TOKEN: 'store-token',
    GIFT_VERIFIER: signer.address, GIFT_SIGNER_KEY: signer.privateKey});
  t.mock.method(globalThis, 'fetch', store.fetch.bind(store));
  const chain = t.mock.method(JsonRpcProvider.prototype, 'getNetwork', async () => ({chainId: 99901n}));
  t.mock.method(JsonRpcProvider.prototype, 'getBlock', async () => ({timestamp: Math.floor(Date.now() / 1000)}));
  t.mock.method(JsonRpcProvider.prototype, 'call', async () => AbiCoder.defaultAbiCoder().encode(['address'], [signer.address]));
  const warning = t.mock.method(console, 'warn', () => {});
  const handler = createGiftProofHandler({log: () => {}, getService: () => async () => ({})});
  const resolve = {action: 'resolve', handle: 'Artist'};
  const instruction = {action: 'instruction', chamber: signer.address, wallet: Wallet.createRandom().address};
  const admit = (ip, body = resolve) => handler({method: 'POST', headers: {'x-real-ip': ip}, body}, response());
  const check = (authorization = 'Bearer monitor-token') => monitor({method: 'GET', headers: {authorization}}, response());
  const daily = '{gift-v1-resolve}:day', otherDaily = '{gift-v1-instruction}:day';
  const client = '{gift-v1-resolve}:ip:' + createHash('sha256').update('192.0.2.1').digest('hex');

  assert.equal((await check('Bearer wrong')).code, 404);
  delete process.env.GIFT_MONITOR_X_ID;
  assert.equal((await check()).code, 503);
  process.env.GIFT_MONITOR_X_ID = '12345';
  assert.deepEqual(store.reads, []);
  for (let i = 1; i <= 47; i++) assert.equal((await admit('192.0.2.' + i)).code, 200);
  assert.equal(store.count(daily), 47);
  assert.equal(store.count(client), 1);
  assert.deepEqual((await check()).body, {healthy: true});
  assert(store.reads.includes(daily));
  assert.equal(chain.mock.callCount(), 1);
  assert.equal(warning.mock.callCount(), 0);

  for (const used of [48, 49]) {
    assert.equal((await admit('192.0.2.1')).code, 200);
    assert.equal(store.count(daily), used);
    store.reads.length = 0;
    const res = await check();
    assert.equal(res.code, 503);
    assert.deepEqual(res.body, {healthy: false});
    assert.deepEqual(store.reads.sort(), ['{gift-v1-attest}:day', otherDaily, daily]);
    assert.equal(chain.mock.callCount(), 1);
  }
  assert.deepEqual(warning.mock.calls.map(call => JSON.parse(call.arguments[0])),
    [{event: 'gift_quota_near_limit', action: 'resolve'}]);

  for (let i = 0; i < 3; i++) assert.equal((await admit('192.0.2.1')).code, 200);
  const minute = await admit('192.0.2.1');
  assert.equal(minute.code, 429);
  assert.equal(minute.headers['Retry-After'], '60');
  assert.equal(store.count(daily), 52);
  assert.equal(store.count(client), 6);
  store.advance(60);
  assert.equal((await admit('192.0.2.1')).code, 200);
  assert.equal(store.count(client), 1);
  for (let i = 2; i <= 8; i++) assert.equal((await admit('192.0.2.' + i)).code, 200);
  const exhausted = await admit('192.0.2.1');
  assert.equal(exhausted.code, 429);
  assert.equal(exhausted.headers['Retry-After'], '86340');
  assert.equal(store.count(daily), 60);
  assert.equal(store.count(client), 1);
  assert.equal((await admit('192.0.2.1', instruction)).code, 200);
  assert.equal(store.count(otherDaily), 1);

  store.advance(86340);
  assert.equal(store.count(daily), 0);
  assert.equal(store.count(otherDaily), 1);
  assert.equal((await check()).code, 200);
  assert.equal((await admit('192.0.2.1')).code, 200);
  assert.equal(store.count(daily), 1);
  store.unavailable = true;
  assert.equal((await check()).code, 503);
  assert.equal((await admit('192.0.2.1')).code, 503);
  assert.equal(chain.mock.callCount(), 2);

  const cache = new Map();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.x.com/2/users/by/username/Example') {
      return {ok: true, json: async () => ({data: {id: '12345'}})};
    }
    assert.equal(url, storeUrl);
    const [op, key, value] = JSON.parse(options.body);
    if (op === 'SET') cache.set(key, value);
    return {ok: true, json: async () => ({result: cache.get(key) ?? null})};
  });
  assert.equal((await check()).code, 200);
  process.env.GIFT_MONITOR_X_ID = '54321';
  assert.equal((await check()).code, 503);
});
