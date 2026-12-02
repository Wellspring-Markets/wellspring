// All calls made by the publication tools are read-only. Retry an overload
// response at the same height, then propagate the error if the archive stays busy.
import {JsonRpcProvider} from 'ethers';
import {setTimeout as delay} from 'node:timers/promises';

export class GiftArchiveProvider extends JsonRpcProvider {
  async send(method,params) {
    for(let attempt=0;;attempt++){
      try{return await super.send(method,params);}
      catch(error){
        const limited=error.error?.code===-32017 || error.error?.code===429 ||
          String(error.info?.responseStatus).startsWith('429') || /rate limit|too many requests/i.test(error.shortMessage+' '+error.error?.message);
        if(!limited || attempt>=5)throw error;
        await delay(1000*2**attempt);
      }
    }
  }
}

// Keep URL parser and provider exceptions out of command-line diagnostics.
export function independentArchives(primaryURL,witnessURL,chainId) {
  try {
    const endpoints=[primaryURL,witnessURL].map(value=>new URL(value));
    if (endpoints.some(url=>!['https:', 'http:'].includes(url.protocol))
        || endpoints[0].origin===endpoints[1].origin) throw Error();
    return [primaryURL,witnessURL].map(value=>new GiftArchiveProvider(value,chainId));
  } catch {
    throw Error('Configure two valid HTTP(S) archive endpoints on distinct origins.');
  }
}
