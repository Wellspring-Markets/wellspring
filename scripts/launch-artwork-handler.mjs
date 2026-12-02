import {verifyMessage} from 'ethers';
import {setTimeout as delay} from 'node:timers/promises';
import {sessionMessage, sessionLifetime} from '../sdk/session-message.mjs';

function signedSession(req, s) {
  const origin = req.headers.origin;
  if (origin !== 'https://' + req.headers.host || !s || s.scope !== 'app' ||
      !/^0x[0-9a-f]{32}$/i.test(s.nonce) || !Number.isSafeInteger(s.issued)) return false;
  const age = Date.now() - s.issued;
  if (age < 0 || age >= sessionLifetime) return false;
  try { return verifyMessage(sessionMessage(origin,s),s.signature) === s.address; }
  catch { return false; }
}

function retrySeconds(header, fallback) {
  if (header && /^\d+$/.test(header)) return Number(header);
  const until = Date.parse(header);
  return Number.isFinite(until) ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : fallback;
}

async function upload(path, type, body) {
  const deadline = Date.now() + 20000;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch('https://api.montramarkets.xyz/api/metadata' + path, {
      method:'POST', headers:{'Content-Type':type}, body,
      signal:AbortSignal.timeout(Math.max(1, Math.min(12000, deadline - Date.now())))
    });
    if (response.ok) {
      const {uri} = await response.json();
      if (typeof uri !== 'string' || !/^(ipfs|https):\/\//i.test(uri)) throw Error('Missing URI');
      return uri;
    }
    const wait = retrySeconds(response.headers.get('retry-after'), attempt);
    await response.body?.cancel();
    if (response.status !== 503 || attempt >= 4 || Date.now() + wait * 1000 >= deadline) {
      throw {status:response.status, retryAfter:wait};
    }
    await delay(wait * 1000);
  }
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') { res.setHeader('Allow','POST'); return res.status(405).end(); }
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return res.status(415).end();
  const {session, png, profile} = req.body || {};
  if (!signedSession(req,session)) return res.status(401).end();
  if (typeof png !== 'string' || png.length > 1_600_000 || !profile) return res.status(400).end();
  const image = Buffer.from(png,'base64');
  if (image.length < 33 || image.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      image.toString('ascii',12,16) !== 'IHDR' || image.readUInt32BE(16)>512 || image.readUInt32BE(20)>512) return res.status(400).end();
  const metadata = {};
  for (const key of ['name','symbol','description','website','twitter','telegram','discord']) {
    const val = profile[key];
    if (typeof val !== 'string' || val.length > 8192) return res.status(400).end();
    if (val) metadata[key] = val;
  }
  if (!metadata.name || !metadata.symbol) return res.status(400).end();
  try {
    metadata.image = await upload('/image','image/png',image);
    const metadataURI = await upload('','application/json',JSON.stringify(metadata));
    return res.status(200).json({logo:metadata.image,metadataURI});
  } catch (error) {
    if (error.status === 429 || error.status === 503) {
      res.setHeader('Retry-After', String(error.retryAfter));
      return res.status(error.status).end();
    }
    return res.status(502).end();
  }
}
