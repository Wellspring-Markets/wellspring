import test from 'node:test';
import assert from 'node:assert/strict';
import {Wallet, hexlify, randomBytes} from 'ethers';
import handler from '../scripts/launch-artwork-handler.mjs';
import {sessionMessage} from '../sdk/session-message.mjs';

async function upload(t, imageStatuses, metadataStatuses, retryAfter = '0') {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const kind = url.endsWith('/image') ? 'image' : 'metadata';
    calls.push(kind);
    const status = (kind === 'image' ? imageStatuses : metadataStatuses).shift();
    assert.ok(status, 'unexpected upstream request');
    return Response.json(status === 200 ? {uri: 'ipfs://' + kind} : {error: 'busy'}, {
      status, headers: {'Retry-After': retryAfter}
    });
  });
  const wallet = Wallet.createRandom();
  const origin = 'https://wellspring.sh';
  const session = {scope:'app', nonce:hexlify(randomBytes(16)), issued:Date.now(), address:wallet.address};
  session.signature = await wallet.signMessage(sessionMessage(origin, session));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGZkAAAAASUVORK5CYII=';
  const req = {method:'POST', headers:{host:'wellspring.sh',origin,'content-type':'application/json'},
    body:{session,png,profile:{name:'Example',symbol:'TEST',description:'',website:'',telegram:'',twitter:'',discord:''}}};
  const res = {headers:{},setHeader(k,v){this.headers[k]=v},status(n){this.code=n;return this},
    end(){},json(v){this.body=v}};
  await handler(req,res);
  return {res,calls};
}

test('recovers from busy image and metadata uploads independently', async t => {
  const {res,calls} = await upload(t,[503,503,200],[503,200]);
  assert.equal(res.code,200);
  assert.deepEqual(res.body,{logo:'ipfs://image',metadataURI:'ipfs://metadata'});
  assert.deepEqual(calls,['image','image','image','metadata','metadata']);
});

test('returns busy after the retry budget is spent', async t => {
  const {res,calls} = await upload(t,[503,503,503,503],[]);
  assert.equal(res.code,503);
  assert.equal(calls.length,4);
});

test('passes through long waits without retrying early', async t => {
  const {res,calls} = await upload(t,[503],[],'90');
  assert.equal(res.code,503);
  assert.equal(Number(res.headers['Retry-After']),90);
  assert.equal(calls.length,1);
});

test('preserves a provider rate limit', async t => {
  const {res,calls} = await upload(t,[429],[],'60');
  assert.equal(res.code,429);
  assert.equal(Number(res.headers['Retry-After']),60);
  assert.equal(calls.length,1);
});
