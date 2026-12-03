import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {Contract,ContractFactory,JsonRpcProvider} from 'ethers';
import solc from 'solc';
import {compile} from './compile.mjs';

test('V5 reserves liquidity, splits the remainder and routes a released reservation',async t=>{
  const artifacts=compile('v5');
  const fixture=JSON.parse(solc.compile(JSON.stringify({
    language:'Solidity',
    sources:{'ExampleMarket.sol':{content:readFileSync(new URL('ExampleMarket.sol',import.meta.url),'utf8')}},
    settings:{evmVersion:'cancun',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}
  })));
  artifacts.ExampleMarket=fixture.contracts['ExampleMarket.sol'].ExampleMarket;
  const node=spawn('anvil',['--host','127.0.0.1','--port','0','--no-cors','--mnemonic-random','12'],
    {env:{PATH:process.env.PATH},stdio:['ignore','pipe','ignore']});
  t.after(()=>node.kill());
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Anvil did not start')),15000);
    t.after(()=>clearTimeout(timer));
    node.once('error',reject);
    node.once('exit',()=>reject(Error('Anvil exited')));
    let tail='';
    node.stdout.on('data',chunk=>{
      if(tail===null)return;
      const text=tail+chunk;
      const match=text.match(/Listening on 127\.0\.0\.1:(\d+)\s/);
      tail=match?null:text.slice(-64);
      if(match){clearTimeout(timer);resolve(Number(match[1]));}
    });
  });
  const rpc=new JsonRpcProvider('http://127.0.0.1:'+port,31337,{cacheTimeout:-1});
  rpc.pollingInterval=25;
  t.after(()=>rpc.destroy());
  const owner=await rpc.getSigner(0), recipient=await rpc.getSigner(1);
  async function deploy(name,...args){
    const {abi,evm}=artifacts[name];
    const factory=new ContractFactory(abi,evm.bytecode.object,owner);
    return (await factory.deploy(...args)).waitForDeployment();
  }
  const mined=async tx=>(await tx).wait();
  const pools=await deploy('StakingPoolFactory');
  const market=await deploy('ExampleMarket');
  const vault=await deploy('ChamberVault',recipient.address,owner.address,pools.target);
  await mined(vault.bind(market.target,await market.poolId()));
  const budget=new Contract(await vault.creatorBudget(),artifacts.ChamberBudget.abi,owner);
  assert.equal(await budget.vault(),vault.target);
  await mined(budget.bind(market.target,5000));
  await mined(budget.setBudget(2000,1000));
  await mined(market.accrue({value:1000}));
  await mined(budget.book());
  assert.equal(await budget.reserved(),200n);
  assert.equal(await budget.claimable(),400n);
  assert.equal(await market.chamberCredit(),400n);
  await mined(budget.setBudget(0,0));
  assert.equal(await budget.reserved(),0n);
  assert.equal(await market.chamberCredit(),500n);
  const before=await rpc.getBalance(recipient.address);
  await mined(budget.claim(recipient.address));
  assert.equal(await rpc.getBalance(recipient.address)-before,500n);
  assert.equal(await budget.claimable(),0n);
});
