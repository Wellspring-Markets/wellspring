import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {startFork} from '../scripts/disposable-fork.mjs';

const directory = await fs.mkdtemp(path.join(os.tmpdir(),'wellspring-fork-check-'));
const realPath = process.env.PATH;
const blockHash='0x'+'ab'.repeat(32);
const options={block:17,blockHash};
const record = path.join(directory,'child.json');

before(async()=>{
  // This controlled child exercises real OS pipes, ports and termination without an archive.
  await fs.writeFile(path.join(directory,'anvil'), `#!${process.execPath}
const http=require('node:http'),fs=require('node:fs');
const mode=process.env.TEST_FORK_MODE;
const server=http.createServer(async(req,res)=>{
  let body='';for await(const part of req)body+=part;
  const {id,method}=JSON.parse(body);
  const replies={eth_chainId:mode==='wrong-chain'?'0x1':'0x1863d',web3_clientVersion:'anvil-fixture',
    eth_getBlockByNumber:{number:'0x11',hash:mode==='wrong-anchor'?'0x00':'${blockHash}'}};
  res.end(JSON.stringify({jsonrpc:'2.0',id,result:replies[method]}));
});
server.listen(0,'127.0.0.1',()=>{
  const port=server.address().port;
  fs.writeFileSync(${JSON.stringify(record)},JSON.stringify({port,pid:process.pid}));
  if(mode==='early') {console.error('controlled startup failure');process.exit(23);}
  console.log('Listening on 127.0.0.1:'+port);
});
`,{mode:0o755});
  process.env.PATH=directory+path.delimiter+realPath;
});

after(async()=>{
  process.env.PATH=realPath;
  delete process.env.TEST_FORK_MODE;
  await fs.rm(directory,{recursive:true,force:true});
});

async function assertReleased() {
  const {pid,port}=JSON.parse(await fs.readFile(record));
  assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  const next=net.createServer();
  next.listen(port,'127.0.0.1');
  await once(next,'listening');
  await new Promise(resolve=>next.close(resolve));
}

test('a missing executable preserves the spawn diagnostic',async()=>{
  process.env.PATH=path.join(directory,'missing');
  try { await assert.rejects(startFork(options),{code:'ENOENT'}); }
  finally { process.env.PATH=directory+path.delimiter+realPath; }
});

for (const [mode,error] of [['early',/23.*controlled startup failure/],['wrong-chain',/Unexpected fork chain ID/],
  ['wrong-anchor',/Unexpected fork block hash/]]) {
  test('rejects '+mode+' before returning the fork and releases its port',async()=>{
    process.env.TEST_FORK_MODE=mode;
    await assert.rejects(startFork(options),error);
    await assertReleased();
  });
}

test('releases the fork on successful return and preserves a thrown proof assertion',async()=>{
  process.env.TEST_FORK_MODE='ready';
  const original=new Error('controlled proof assertion');
  async function proof(shouldThrow) {
    await using fork=await startFork(options);
    assert.equal(new URL(fork.url).hostname,'127.0.0.1');
    if (shouldThrow) throw original;
    return 'done';
  }
  assert.equal(await proof(false),'done');
  await assertReleased();
  await assert.rejects(proof(true),error=>error===original);
  await assertReleased();
});
