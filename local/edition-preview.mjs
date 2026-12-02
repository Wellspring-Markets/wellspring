// Run from the repository root. The UI and its signing provider use this disposable Anvil child exclusively.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import {JsonRpcProvider, Interface, Contract, ZeroAddress, id, parseEther, keccak256} from 'ethers';
import {network, resolveMontra, montra, prepareLaunch} from '../sdk/index.mjs';
import {editionTerms,chamberReceipt} from '../sdk/chamber.mjs';
import release from '../ops/elysium-mainnet.json' with {type:'json'};

const both=process.argv.includes('--both');
const port=Number(both ? process.env.CHAMBER_PREVIEW_PORT || 4278 : process.env.EDITION_PREVIEW_PORT || 4277);
const origin='http://127.0.0.1:'+port;
const forkBlock=Number(process.env.ELYSIUM_FORK_BLOCK || release.block);
const child=spawn('anvil',['--host','127.0.0.1','--port','0','--no-cors','--mixed-mining','--block-time','10','--mnemonic-random','12',
  '--fork-url',process.env.ELYSIUM_RPC_URL || network.rpc,'--fork-block-number',String(forkBlock),'--chain-id','99901',
  '--hardfork','cancun','--disable-min-priority-fee','--gas-price','500000000','--block-base-fee-per-gas','500000000'],
  {stdio:['ignore','pipe','ignore']});
let rpc,server,bookTimer;
const childExit=once(child,'exit');
process.on('SIGINT',()=>child.kill());process.on('SIGTERM',()=>child.kill());
try {
  let startup='';
  const url=await Promise.race([new Promise(resolve=>child.stdout.on('data',chunk=>{
    if(startup===null)return;
    startup+=chunk;const match=startup.match(/Listening on (127\.0\.0\.1:\d+)/);
    if(match){startup=null;resolve('http://'+match[1])}
  })),childExit.then(()=>{throw Error('Anvil stopped before startup')})]);
  rpc=new JsonRpcProvider(url,99901,{staticNetwork:true,batchMaxCount:1,cacheTimeout:-1});rpc.pollingInterval=60;
  if(!/anvil/i.test(await rpc.send('web3_clientVersion',[])))throw Error('Local Anvil required');
  const head=await rpc.getBlock('latest');
  await rpc.send('evm_setNextBlockTimestamp',[Math.max(Math.floor(Date.now()/1000),head.timestamp+1)]);
  await rpc.send('evm_mine',[]);
  const [creator,holder,keeper,treasury]=await Promise.all([0,1,2,3].map(i=>rpc.getSigner(i)));
  const fees={type:0,gasPrice:1_000_000_000n};
  const abi=async name=>JSON.parse(await fs.readFile('sdk/'+name+'.json','utf8'));
  const mined=async p=>(await p).wait();
  const market=await resolveMontra(rpc);
  if (keccak256(await rpc.getCode(release.factory)) !== release.runtimeHash) throw Error('V5 factory mismatch');
  const pad=new Contract(release.factory,await abi('WellspringV5'),creator);
  const initialVaults=await pad.vaultCount();
  const cost=parseEther('100000'),art=origin+'/chambers/spring-painting.webp';
  const request={name:'Iris',symbol:'IRIS',metadataURI:'',profile:{logo:art,description:'Numbered editions from the Wellspring launch painting.',socials:{telegram:'',twitter:'',discord:'',website:'',extra:''}},
    salt:id('wellspring-edition-preview'),firstBuy:parseEther('5'),minFirstBuy:1n,creatorPremiumBps:100,
    chamber:{kind:1,dedicationBps:5000,terms:editionTerms(100,cost,8000,art)}};
  const launch=await mined(creator.sendTransaction({...await prepareLaunch(rpc,pad.target,request),...fees}));
  const {token,vault,poolId}=launch.logs.filter(l=>l.address===pad.target).map(l=>pad.interface.parseLog(l)).find(e=>e?.name==='Launched').args;
  const binding=await chamberReceipt(rpc,pad.target,launch,token);
  const series=new Contract(binding.chamber,await abi('EditionChamber'),holder);
  const asset=new Contract(token,['function transfer(address,uint256) returns(bool)','function approve(address,uint256) returns(bool)'],creator);
  await mined(asset.transfer(holder.address,cost*15n,fees));await mined(asset.connect(holder).approve(series.target,cost,fees));await mined(series.mint(fees));
  const strategy=new Contract(vault,['function hook() view returns(address)','function creatorBudget() view returns(address)'],rpc);
  const hook=new Contract(await strategy.hook(),montra.LaunchHook,rpc);
  const router=new Contract(market.ROUTER,montra.LaunchRouter,keeper);
  await mined(router.swapExactIn([Array.from(await hook.poolKey(poolId)),true,parseEther('2'),1,keeper.address,2147483647],{value:parseEther('2'),...fees}));
  const budget=new Contract(await strategy.creatorBudget(),await abi('ChamberBudget'),creator);
  await mined(budget.checkpoint(fees));
  const config={...release,factory:pad.target,block:launch.blockNumber-1,timestamp:new Date((await rpc.getBlock(launch.blockNumber)).timestamp*1000).toISOString(),
    explorer:origin+'/fork',chamberVersion:1,chamberKinds:[1],previousFactories:[],runtimeHash:keccak256(await rpc.getCode(pad.target))};
  const manifest={origin,forkBlock,token,vault,series:series.target,holder:holder.address,recipient:treasury.address,
    factory:pad.target,launchTx:launch.hash,initialClaimWei:String(await series.claimable(holder.address)),editionUrl:origin+'/token/?address='+token+'&view=editions'};
  if(both)manifest.studioUrl=origin+'/launch/?chamber=choose';
  await fs.mkdir('out/edition-preview',{recursive:true});await fs.writeFile('out/edition-preview/session.json',JSON.stringify(manifest,null,2));
  console.log('Seeded',manifest.editionUrl);
  const {servePreview}=await import('./serve-edition-preview.mjs');
  server=await servePreview({rpc,manifest,config,port});
  // Book fees after local trades, including for Chambers created through the studio.
  const batch=new Contract('0xcA11bde05977b3631167028862bE2a173976CA11',
    ['function aggregate3((address target,bool allowFailure,bytes callData)[]) returns ((bool success,bytes returnData)[])'],rpc);
  const split=new Interface(['function distribute()','function owed(address) view returns(uint256)']);
  const vaultReader=new Contract(vault,['function token() view returns(address)','function creatorBudget() view returns(address)','function splitter() view returns(address)'],rpc);
  const registry=new Contract(await pad.registry(),['function chamberOf(address) view returns(address)'],rpc);
  let lastBlock=-1,working=false;
  async function bookTrades(){
    if(working)return;
    working=true;
    try{
      const block=await rpc.getBlockNumber();if(block===lastBlock)return;
      const count=await pad.vaultCount();
      for(let i=initialVaults;i<count;i++){
        const strategy=vaultReader.attach(await pad.vaultAt(i));
        if(await registry.chamberOf(await strategy.token())===ZeroAddress)continue;
        const target=await strategy.splitter(),source=await strategy.creatorBudget();
        const [,owed]=await batch.aggregate3.staticCall([[target,false,split.encodeFunctionData('distribute')],[target,false,split.encodeFunctionData('owed',[source])]]);
        if(BigInt(owed.returnData)>0n)await mined(budget.attach(source).connect(keeper).checkpoint(fees));
      }
      lastBlock=block;
    }catch(err){console.error('Fork fee booking:',err.shortMessage || err.message)}finally{working=false}
  }
  bookTimer=setInterval(bookTrades,4000);
  console.log('Ready',manifest.studioUrl || manifest.editionUrl);await childExit;
} finally {clearInterval(bookTimer);await server?.close();rpc?.destroy();child.kill()}
