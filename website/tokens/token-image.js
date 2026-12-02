import { Interface } from 'ethers';
import {logoURL} from '../launch/logo.js';
export const logoReader = new Interface(['function logo() view returns (string)']);
const current = new WeakMap();
export function loadTokenImage(icon,uri) {
  const primary = logoURL(uri);
  if (!primary || primary === current.get(icon)) return;
  current.set(icon, primary);
  const alternate = uri.startsWith('ipfs://') ? 'https://gateway.pinata.cloud/ipfs/' + uri.slice(7) : '';
  let timer, failures = 0, loaded = false, triedBackup = false;
  function load(url) {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.onload = () => {
      if (loaded || current.get(icon) !== primary) return;
      loaded = true;
      clearTimeout(timer);
      icon.src = image.src;
      icon.hidden = false;
    };
    image.onerror = () => {
      if (loaded || current.get(icon) !== primary) return;
      failures++;
      if (url === primary && alternate) backup();
      if (failures === (alternate ? 2 : 1)) current.delete(icon);
    };
    image.src = url;
  }
  function backup() {
    if (!triedBackup && !loaded && current.get(icon) === primary) {triedBackup = true; load(alternate);}
  }
  if (alternate) timer = setTimeout(backup, 3000);
  load(primary);
}

export function tokenAvatar({name,symbol,logo}) {
  const avatar = document.createElement('span');
  avatar.className = 'token-avatar';
  avatar.setAttribute('aria-hidden','true');
  avatar.textContent = Array.from(symbol || name || '·')[0].toUpperCase();
  if (logo) {
    const image = document.createElement('img');
    image.alt = '';
    image.hidden = true;
    image.referrerPolicy = 'no-referrer';
    avatar.append(image);
    loadTokenImage(image,logo);
  }
  return avatar;
}
