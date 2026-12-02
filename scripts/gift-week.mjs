import {independentArchives} from './gift-archive-provider.mjs';
// An independent archival endpoint must be operated separately from the primary index.
import {network} from '../sdk/index.mjs';
import {publication} from './gift-publication.mjs';

const [chamber,vault,from,weekArg]=process.argv.slice(2);
if(!weekArg)throw Error('Usage: GIFT_RECEIPTS_RPC_URL=<independent archive> node scripts/gift-week.mjs CHAMBER VAULT TOKEN_LAUNCH_BLOCK WEEK_START');
const primaryURL=process.env.ELYSIUM_RPC_URL || network.rpc;
const witnessURL=process.env.GIFT_RECEIPTS_RPC_URL;
const [primary,witness]=independentArchives(primaryURL,witnessURL,99901);
try {
  const report=await publication(primary,witness,{chamber,vault,launchBlock:Number(from),week:BigInt(weekArg)});
  console.log(JSON.stringify(report,null,2));
} catch {
  console.error('Archive verification failed. Check archive access, configuration and historical state.');
  process.exitCode=1;
} finally {primary.destroy();witness.destroy();}
