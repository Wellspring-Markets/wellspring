import {UserMessage} from '/app/user-message.js';
// Bundle to session.js with esbuild --bundle --format=esm --minify.
import { getAddress, hexlify, randomBytes, verifyMessage } from 'ethers';

const key = 'wellspring.app.session.v1';
import {sessionLifetime as lifetime, sessionMessage} from '../../sdk/session-message.mjs';
let provider, session, signing;
let revision = 0;
let announced, chainId, chainRevision=0;
export function walletChainId() { return chainId; }
function chainChanged(value) {
  chainRevision++;
  try { chainId=BigInt(value); } catch { chainId=undefined; }
  sessionEvents.dispatchEvent(new Event('chainchange'));
}
export function refreshWalletChain() {
  if(!provider)return;
  const started=chainRevision;
  return provider.request({method:'eth_chainId'}).then(value=>{
    if(started===chainRevision)chainChanged(value);
  }).catch(()=>{if(started===chainRevision)chainChanged();});
}
export const sessionEvents = new EventTarget();

export function sessionProof() {
  return signedAddress() ? {...session} : null;
}
function publish(value) {
  session = value;
  sessionEvents.dispatchEvent(new Event('change'));
}
export function signOut() {
  revision++;
  sessionStorage.removeItem(key);
  publish(null);
}
function changed(accounts) {
  if (!accounts[0] || accounts[0].toLowerCase() !== session?.address.toLowerCase()) signOut();
}
function wallet() {
  if (!provider) {
    provider = window.ethereum || announced;
    provider?.on?.('accountsChanged', changed);
    provider?.on?.('disconnect', signOut);
    provider?.on?.('chainChanged', chainChanged);
    if(provider)refreshWalletChain();
  }
  if (!provider) throw new UserMessage('Open Wellspring in a wallet browser or enable your Ethereum wallet extension to sign in.');
  return provider;
}
window.addEventListener('eip6963:announceProvider', e => { announced ||= e.detail?.provider; });
window.dispatchEvent(new Event('eip6963:requestProvider'));

export function signedAddress() {
  return session && Date.now() < session.issued + lifetime && sessionStorage.getItem(key) ? session.address : null;
}
async function restore() {
  const version = revision;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (!saved) { publish(null); return; }
    const [account] = await wallet().request({method:'eth_accounts'});
    if (version !== revision) return;
    const age = Date.now() - saved.issued;
    if (getAddress(account) !== saved.address || !(age >= 0 && age < lifetime) ||
        verifyMessage(sessionMessage(location.origin,saved), saved.signature) !== saved.address) return signOut();
    publish(saved);
  } catch { if (version === revision) signOut(); }
}
export const ready = restore();
window.addEventListener('pageshow', e => { if (e.persisted) { if(provider)refreshWalletChain(); restore(); } });
async function authenticate() {
  await ready;
  const w = wallet();
  const [current] = await w.request({method:'eth_accounts'});
  if (signedAddress() && current && getAddress(current) === signedAddress()) return {wallet:w, account:session.address};
  signOut();
  const [selected] = await w.request({method:'eth_requestAccounts'});
  if (!selected) throw new UserMessage('Select an account in your wallet.');
  const version = revision;
  const next = {scope:'app', address:getAddress(selected), nonce:hexlify(randomBytes(16)), issued:Date.now()};
  next.signature = await w.request({method:'personal_sign',params:[hexlify(new TextEncoder().encode(sessionMessage(location.origin,next))),next.address]});
  const [active] = await w.request({method:'eth_accounts'});
  if (version !== revision || !active || getAddress(active) !== next.address ||
      verifyMessage(sessionMessage(location.origin,next),next.signature) !== next.address) throw new UserMessage('The signing account changed. Sign in again.');
  sessionStorage.setItem(key,JSON.stringify(next));
  publish(next);
  return {wallet:w, account:next.address};
}
export function signIn() {
  signing ||= authenticate().finally(()=>{signing=null;});
  return signing;
}
