import {Interface,ZeroAddress,keccak256,toQuantity} from 'ethers';
import {compile,factories} from './compile.mjs';
import {deployment,rpc} from './network.mjs';
import hashes from './creation-hashes.json' with {type:'json'};
import release from '../ops/elysium-mainnet.json' with {type:'json'};
import network from '../sdk/network.json' with {type:'json'};

const live = process.argv.includes('--live');
const url = process.env.ELYSIUM_RPC_URL || network.rpc;
const pins = [...release.previousFactories,release];
const vaults = ['WellspringVault','WellspringSplitVault','WellspringBudgetVault','WellspringStakingVault','ChamberVault'];
const budgets = [null,null,'CreatorLiquidityBudget','CreatorFeeBudget','ChamberBudget'];

function requireMatch(ok, label) {
  if (!ok) throw Error(label + ' mismatch');
}

// Child contracts have instance-specific immutables. Keep every other byte,
// including metadata, and check repeated references to the same immutable.
function matchTemplate(artifact,code) {
  const {object,immutableReferences}=artifact.evm.deployedBytecode;
  const bytes=Buffer.from(code.slice(2),'hex');
  requireMatch(bytes.length*2===object.length,'runtime length');
  for (const refs of Object.values(immutableReferences)) {
    const values=refs.map(({start,length})=>bytes.subarray(start,start+length).toString('hex'));
    requireMatch(new Set(values).size===1,'immutable consistency');
    for (const {start,length} of refs) bytes.fill(0,start,start+length);
  }
  requireMatch(bytes.toString('hex')===object,'runtime template');
}

async function checkChildren(i,artifacts,height) {
  const factory=pins[i].factory;
  async function read(to,name,method,args=[]) {
    const abi=new Interface(artifacts[name].abi);
    const data=abi.encodeFunctionData(method,args);
    const result=await rpc(url,'eth_call',[{to,data},height]);
    return abi.decodeFunctionResult(method,result)[0];
  }
  const count=await read(factory,factories[i],'vaultCount');
  let budgetCount=0;
  for(let j=0n;j<count;j++){
    const vault=await read(factory,factories[i],'vaultAt',[j]);
    matchTemplate(artifacts[vaults[i]],await rpc(url,'eth_getCode',[vault,height]));
    if (!budgets[i]) continue;
    const budget=await read(vault,vaults[i],'creatorBudget');
    if (budget===ZeroAddress) continue;
    matchTemplate(artifacts[budgets[i]],await rpc(url,'eth_getCode',[budget,height]));
    budgetCount++;
  }
  console.log('  Child runtime templates · vaults',String(count),'· budgets',budgetCount);
}

async function verify(){
  let head;
  if(live){
    requireMatch(Number(await rpc(url,'eth_chainId',[]))===release.chainId,'chain');
    head=await rpc(url,'eth_getBlockByNumber',['latest',false]);
    console.log('Child snapshot',Number(head.number),head.hash);
  }
  let artifacts;
  for (const [i,name] of factories.entries()) {
    if(i%2===0) artifacts=compile(['v1-v2','v3-v4','v5'][i/2]);
    const artifact=artifacts[name], init='0x'+artifact.evm.bytecode.object;
    requireMatch(keccak256(init)===hashes[i],name+' creation hash');
    if(!live){console.log(name,'creation hash matched');continue;}
    const pin=pins[i], {tx,runtime}=await deployment(url,pin);
    const args=new Interface(artifact.abi).deploy.inputs;
    requireMatch(args.every(a=>['address','uint256'].includes(a.type)),'constructor types');
    requireMatch(tx.input.startsWith(init)&&tx.input.length===init.length+64*args.length,name+' creation bytes');
    matchTemplate(artifact,runtime);
    // eth_call simulates creation at the preceding block. It cannot broadcast.
    const replay=await rpc(url,'eth_call',[{from:tx.from,data:tx.input,nonce:tx.nonce,gas:tx.gas},toQuantity(pin.block-1)]);
    requireMatch(replay===runtime,name+' constructor replay');
    requireMatch(await rpc(url,'eth_getCode',[pin.factory,head.number])===runtime,name+' current runtime');
    console.log(name,'exact creation bytes and runtime matched');
    await checkChildren(i,artifacts,head.number);
  }
  if(live)requireMatch((await rpc(url,'eth_getBlockByNumber',[head.number,false])).hash===head.hash,'snapshot');
}
try { await verify(); }
catch(error) {
  // Do not echo RPC data, endpoints, or transaction inputs.
  console.error(/^[a-zA-Z0-9 ]+ mismatch$/.test(error.message)?error.message:'Verification incomplete. Check compiler and archive access.');
  process.exitCode=1;
}
