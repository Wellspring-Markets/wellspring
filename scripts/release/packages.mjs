import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cp, mkdir, readFile, readdir, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import client from '@vercel/client';

const [kind,destination] = process.argv.slice(2);
assert(['keeper','website'].includes(kind));
const source=kind==='keeper'?process.cwd():path.resolve('website');
const {fileList}=await client.buildFileTree(source,{isDirectory:true,prebuilt:false},()=>{});
const files=[];
for (const input of fileList.sort()) {
  const name=path.relative(source,input);
  assert(name && !name.startsWith('..'+path.sep));
  const out=path.join(destination,name);
  if ((await stat(input)).isDirectory()) {
    await mkdir(out,{recursive:true});
  } else {
    files.push(name.split(path.sep).join('/'));
    await mkdir(path.dirname(out),{recursive:true});
    await cp(input,out);
  }
}
await writeFile(path.join(path.dirname(destination),kind+'-upload-files.json'),JSON.stringify(files,null,2)+'\n');
if (kind==='keeper') {
  assert.deepEqual(files.filter(f=>f.startsWith('test/')),['test/contracts/EditionPayoutWallet.sol','test/contracts/EditionTestToken.sol']);
  assert.deepEqual(files.filter(f=>f.startsWith('ops/')),['ops/elysium-mainnet.json']);
  assert(!files.some(f=>/^(website|node_modules|out|evidence|local)\//.test(f)));
  execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:destination,stdio:'inherit'});
  execFileSync('npm',['run','build'],{cwd:destination,stdio:'inherit'});
  for (const name of ['GiftChamber','EditionChamber','EditionPayoutWallet','EditionTestToken']) {
    assert.match(await readFile(path.join(destination,'out',name+'.bin'),'utf8'),/^[a-f\d]+$/i);
  }
  const {default:handler}=await import(pathToFileURL(path.join(destination,'api/keeper.mjs')));
  let body;
  const res={setHeader(){},end(raw){body=JSON.parse(raw)}};
  const config=JSON.parse(await readFile(path.join(destination,'vercel.json'),'utf8'));
  assert(!config.crons && !config.functions);
  for (const method of ['GET','POST']) {
    await handler({method,headers:{}},res);
    assert.equal(res.statusCode,503);
    assert.deepEqual(body,{status:'disabled'});
  }
} else {
  const api=files.filter(f=>f.startsWith('api/'));
  assert.deepEqual(api,['api/gift-health.mjs','api/gift-proof.mjs','api/launch-artwork.mjs','api/markets.mjs']);
  const built=(await readdir(path.join(source,'api'))).filter(f=>f.endsWith('.mjs')).sort();
  assert.deepEqual(built,[...api.map(f=>f.slice(4)),'liquidity-target.mjs'].sort());
  for (const file of [...api.map(f=>path.join(destination,f)),...built.map(f=>path.join(source,'api',f))]) {
    assert.equal(typeof (await import(pathToFileURL(file))).default,'function');
  }
  execFileSync(process.execPath,['publish.mjs'],{cwd:destination,stdio:'inherit'});
  await assert.rejects(stat(path.join(destination,'dist','market-snapshots')),{code:'ENOENT'});
  for (const page of ['chambers','edition','launch','my-launches','token','tokens']) {
    const html=await readFile(path.join(destination,'dist',page,'index.html'),'utf8');
    const script='/'+(page==='launch'?'chambers':page)+'/app.js';
    assert(html.includes(script));
    assert((await stat(path.join(destination,'dist',script.slice(1)))).size>0);
  }
  const published=p=>readFile(path.join(destination,'dist',p,'index.html'),'utf8');
  assert.equal(await published('launch'),await published('chambers'));
}
console.log('Verified '+kind+' upload ('+files.length+' files)');
