// Restore a public display snapshot on reload while the authoritative RPC reads run.
import network from '../app/network.json';
const prefix = 'wellspring.public.v1.' + network.factory + '.';
const maxAge = 15 * 60 * 1000;

export function snapshotFresh(time) {
  const age=Date.now()-time;
  return age>=0 && age<maxAge;
}

export function readSnapshot(key) {
  try {
    const entry = JSON.parse(sessionStorage.getItem(prefix + key));
    if (snapshotFresh(entry.saved)) {
      if (key==='directory') return {asOf:entry.saved,...entry.data};
      return entry.data;
    }
  } catch {}
  return null;
}

export function saveSnapshot(key, data) {
  try {
    const json = JSON.stringify({saved: Date.now(), data});
    if (json.length <= 100000) sessionStorage.setItem(prefix + key, json);
  } catch {} // Storage is optional in private browsing.
}
