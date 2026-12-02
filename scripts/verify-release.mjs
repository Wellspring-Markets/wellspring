import {spawn,execFileSync} from 'node:child_process';
import {cp,mkdir,mkdtemp,readFile,readdir,symlink} from 'node:fs/promises';
import {renameSync,writeFileSync} from 'node:fs';
import {platform,tmpdir} from 'node:os';
import path from 'node:path';
import {parseArgs,parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
import {verifyRegression} from './release/evidence.mjs';

const {positionals,values}=parseArgs({allowPositionals:true,options:{
  ref:{type:'string',default:'HEAD'},output:{type:'string'},'rpc-env-file':{type:'string'},help:{type:'boolean'}
}});
if (values.help || positionals.length!==1 || !['fast','full'].includes(positionals[0])) {
  console.log('npm run verify:release -- fast|full [--ref <commit>] [--output <parent directory>] [--rpc-env-file <private RPC settings>]');
  process.exit(values.help?0:2);
}
const mode=positionals[0];
const repo=fileURLToPath(new URL('../',import.meta.url));
// Pass only tool discovery, locale and runtime settings to child processes.
const allowedEnv = ['PATH','HOME','USER','LOGNAME','TMPDIR','TEMP','TMP','LANG','LC_ALL','TZ',
  'SystemRoot','USERPROFILE','APPDATA','LOCALAPPDATA','XDG_RUNTIME_DIR','XDG_CACHE_HOME',
  'CHROME_PATH','PLAYWRIGHT_CHROME_CHANNEL','PLAYWRIGHT_BROWSERS_PATH','DOCKER_CONTEXT'];
const baseEnv = Object.fromEntries(allowedEnv.filter(k => k in process.env).map(k => [k,process.env[k]]));
const git=(args,cwd=repo)=>execFileSync('git',args,{cwd,env:baseEnv,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const sha=git(['rev-parse','--verify','--end-of-options',values.ref+'^{commit}']);
const parent=path.resolve(values.output || tmpdir());
await mkdir(parent,{recursive:true});
const output=await mkdtemp(path.join(parent,'wellspring-'+mode+'-'+sha.slice(0,8)+'-'));
const clone=path.join(output,'source');
const logs=path.join(output,'logs');
await mkdir(logs);
const report={revision:sha,mode,startedAt:new Date().toISOString(),status:'running',
  environment:{node:process.version,platform:platform(),arch:process.arch},checks:[]};
const save=()=>{
  const filename=path.join(output,'result.json');
  writeFileSync(filename+'.tmp',JSON.stringify(report,null,2)+'\n',{mode:0o600});
  renameSync(filename+'.tmp',filename);
};
save();
console.log('Verifying',sha,'with',mode,'checks. Results:',output);

// The optional file is read by this process only. Pass each RPC only to the jobs that use it.
const rpcNames=['ELYSIUM_RPC_URL','GIFT_RECEIPTS_RPC_URL'];
let fileConfig={},badEnvFile=false;
if (values['rpc-env-file']) {
  try {fileConfig=parseEnv(await readFile(values['rpc-env-file'],'utf8'));}
  catch {badEnvFile=true;}
}
const endpoints=Object.fromEntries(rpcNames.flatMap(k=>{
  const value=process.env[k] || fileConfig[k];
  return value?[[k,value]]:[];
}));

const status=new Map();
const pathInReport=absolute=>path.relative(output,absolute);
const clean=text=>text.replace(/https?:\/\/[^\s"'<>]+/gi,'[URL]');
async function execute(cmd,cwd,env) {
  return await new Promise(resolve=>{
    const child=spawn(cmd[0],cmd.slice(1),{cwd,env,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    child.stdout.on('data',b=>{stdout+=b});
    child.stderr.on('data',b=>{stderr+=b});
    child.once('error',err=>resolve({code:1,stdout,stderr:'Could not run '+path.basename(cmd[0])+': '+err.code}));
    child.once('close',(code,signal)=>resolve({code:code??1,stdout,stderr,signal}));
  });
}
function missing(deps) {
  return deps.filter(d=>status.get(d)!=='passed').map(d=>d+' unavailable or unsuccessful');
}
async function check(name,command,{needs=[],unavailable=[],cwd=clone,env={},privateRpc=false,before,after}={}) {
  const record={name,command,cwd:pathInReport(cwd)||'.',status:'running',artifacts:[]};
  report.checks.push(record);
  const start=Date.now(), reasons=[...missing(needs),...unavailable];
  const log=path.join(logs,name+'.log');
  if (reasons.length) {
    record.status='incomplete';record.reason=reasons.join(', ');
  } else {
    try {
      if (before) await before();
      const result=await execute(command,cwd,{...baseEnv,...env});
      // Provider errors may contain credentials in headers, URL paths or nested request payloads.
      // Never persist raw transport output for a job given a private endpoint.
      const text=privateRpc?'Private RPC diagnostic output withheld. Exit code '+result.code+'\n':clean(result.stdout+result.stderr);
      writeFileSync(log,text,{mode:0o600});
      record.artifacts.push(pathInReport(log));
      record.exitCode=result.code;
      if (result.code!==0) throw Error(result.signal?'Terminated by '+result.signal:'Command exited '+result.code);
      if (after) await after(record,result);
      record.status='passed';
    } catch (e) {
      record.status='failed';
      record.reason=privateRpc?'Command or evidence check failed. See exit code and available artifacts.':clean(e.message);
    }
  }
  record.seconds=Math.round((Date.now()-start)/100)/10;
  status.set(name,record.status);save();
  console.log(record.status.toUpperCase(),name,record.reason??'');
}
async function version(cmd) {
  const result=await execute(cmd,repo,baseEnv);
  return result.code===0?clean(result.stdout.trim().split('\n')[0]):null;
}
async function filesUnder(root) {
  const files=[];
  for (const entry of await readdir(root,{withFileTypes:true})) {
    const file=path.join(root,entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(file)); else files.push(file);
  }
  return files;
}
async function proof(name,command,{needs=['contracts'],unavailable=[],env={},browser=false,fork=true}={}) {
  const dir=path.join(output,'proofs',name),attach=path.join(dir,'evidence');
  if (fork) {
    unavailable=[...unavailable,...forkMissing];
    if (endpoints.ELYSIUM_RPC_URL) env={...env,ELYSIUM_RPC_URL:endpoints.ELYSIUM_RPC_URL};
  }
  if (browser) unavailable=[...unavailable,...chromeMissing];
  await check(name,command,{cwd:dir,needs,unavailable,env,privateRpc:Boolean(env.ELYSIUM_RPC_URL),
    before:async()=>{
      await mkdir(attach,{recursive:true});
      for (const k of ['sdk','test','scripts','node_modules','local','ops','keeper','website','api','contracts','package.json']) {
        await symlink(path.join(clone,k),path.join(dir,k),k==='package.json'?'file':'dir');
      }
      if (needs.includes('contracts')) await cp(path.join(clone,'out'),path.join(dir,'out'),{recursive:true});
    },
    after:async (record,result)=>{
      const extra=await verifyRegression(name,dir,result.stdout);
      record.artifacts.push(...[...await filesUnder(attach),...extra].map(pathInReport));
    }
  });
}

await check('clone',['git','clone','--quiet','--no-checkout','--no-hardlinks',repo,clone],{cwd:output});
await check('checkout',['git','checkout','--quiet','--detach',sha],{needs:['clone'],after:()=>{
  if (git(['rev-parse','HEAD'],clone)!==sha) throw Error('Unexpected checkout revision');
}});
report.environment.npm=await version(['npm','--version']);
const runtimeMissing=process.versions.node.split('.')[0]==='24'?[]:['Node 24 required'];
await check('locked-install',['npm','ci','--ignore-scripts','--no-audit','--no-fund'],{needs:['checkout'],unavailable:runtimeMissing});
await check('contracts',['npm','run','build'],{needs:['locked-install']});
report.environment.anvil=await version(['anvil','--version']);
const anvilMissing=report.environment.anvil?[]:['Foundry Anvil unavailable'];
await check('unit',['npm','test'],{needs:['contracts'],unavailable:anvilMissing});
if (anvilMissing.length && status.get('contracts')==='passed') {
  // These two suites own Anvil processes. The disposable-fork unit tests provide their own fixture.
  const files=(await readdir(path.join(clone,'test'))).filter(file=>file.endsWith('.test.mjs')
    && !['edition-accounting.test.mjs','gift-accounting.test.mjs'].includes(file)).sort();
  await check('unit-without-anvil',['node','--test',...files.map(f=>'test/'+f)],{needs:['contracts']});
}
// Check committed bundles before any build is allowed to regenerate them.
await check('bundle-freshness',['npm','run','check:website'],{needs:['locked-install']});

let forkMissing=[],chromeMissing=[];
if (mode==='full') {
  await check('public-scope',['python3','scripts/verify-public-scope.py'],{
    needs:['checkout'],
    after:(_record,{stdout})=>{
      if (JSON.parse(stdout).publicScopeVerified!==true) throw Error('Missing public scope verification');
    }
  });
  const archiveReceipt=path.join(output,'archive-replay.json');
  const defaultRpc=JSON.parse(await readFile(new URL('../sdk/network.json',import.meta.url))).rpc;
  const rpc=endpoints.ELYSIUM_RPC_URL || defaultRpc;
  const archiveMissing=[];
  if (badEnvFile) archiveMissing.push('Private environment file could not be read');
  if (!endpoints.GIFT_RECEIPTS_RPC_URL) archiveMissing.push('GIFT_RECEIPTS_RPC_URL is missing');
  if (!archiveMissing.length) {
    try {
      if (new URL(endpoints.GIFT_RECEIPTS_RPC_URL).origin===new URL(rpc).origin) archiveMissing.push('Independent archive origin required');
    } catch {archiveMissing.push('Invalid archive or primary RPC URL');}
  }
  if (!report.environment.anvil) forkMissing.push('Foundry Anvil unavailable');
  let rpcMissing=[];
  try {
    const response=await fetch(rpc,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]}),signal:AbortSignal.timeout(10000)});
    if (!response.ok || BigInt((await response.json()).result)!==99901n) throw Error();
  } catch {rpcMissing=['Elysium chain 99901 RPC unavailable'];}
  forkMissing.push(...rpcMissing);
  const chrome=await execute(['node','--input-type=module','-e',
    "import {chromium} from 'playwright-core';import {proofBrowserOptions} from './test/proof-browser.mjs';const b=await chromium.launch(proofBrowserOptions());console.log(b.version());await b.close();"],clone,baseEnv);
  if (chrome.code) chromeMissing.push('Chrome executable unavailable (CHROME_PATH or installed Chrome channel)');
  report.environment.chrome=chrome.code?null:chrome.stdout.trim();
  report.environment.rpcAvailable=!rpcMissing.length;
  report.environment.independentArchiveConfigured=!archiveMissing.length;
  const archive=check('archive-replay',['node','scripts/release/archive.mjs',archiveReceipt],{
    needs:['locked-install'],unavailable:[...archiveMissing,...rpcMissing],env:endpoints,privateRpc:true,
    after:record=>record.artifacts.push(pathInReport(archiveReceipt))
  });

  for (const [name,cmd] of [['preview',['node','scripts/build-token-page.mjs']],
    ['partial-bundles',['node','scripts/build-token-page.mjs','--website-bundles']],['full-bundles',['npm','run','build:website']]]) {
    await check(name,cmd,{needs:['locked-install']});
  }
  const packageRoot=path.join(output,'packages');
  await check('packaging-install',['npm','ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:path.join(clone,'scripts/release'),needs:['checkout'],unavailable:runtimeMissing});
  const packages=Promise.all(['keeper','website'].map(kind=>{
    const dest=path.join(packageRoot,kind);
    return check('package-'+kind,['node','scripts/release/packages.mjs',kind,dest],{
      needs:['packaging-install',...(kind==='website'?['full-bundles']:[])],
      after:record=>record.artifacts.push(pathInReport(path.join(packageRoot,kind+'-upload-files.json')))
    });
  }));
  const nodeScript=(name,...args)=>['node','scripts/'+name+'.mjs',...args];
  async function browserProofs() {
    const fixture={needs:['locked-install','full-bundles'],browser:true,fork:false};
    await proof('launch-artwork',['node','test/launch-artwork-browser.mjs'],fixture);
    await proof('pending-launch-recovery',['node','test/pending-launch-browser.mjs'],fixture);
    await proof('directory-order-parity',['node','test/directory-order-browser.mjs'],fixture);
    await proof('trade-history',['node','test/token-trade-history-browser.mjs'],fixture);
    await proof('tithe-recovery',['node','test/tithe-recovery-browser.mjs'],fixture);
    await proof('relics-recovery',['node','test/edition-ui-browser.mjs'],fixture);
    const forkBrowser={needs:['contracts','full-bundles'],browser:true};
    // Run the economic holder proof independently so the absence of Chrome does not skip it.
    await proof('holder-payouts',nodeScript('prove-holder-payouts'));
    await proof('holder-recovery',nodeScript('prove-holder-payouts'),{...forkBrowser,env:{HOLDER_PAYOUT_BROWSER:'../test/holder-payout-recovery-browser.mjs'}});
  }
  await Promise.all([archive,browserProofs(),(async()=>{
    await packages;
    await check('staged-browser',nodeScript('release/staged-browser',path.join(packageRoot,'website/dist')),{needs:['package-website','locked-install'],unavailable:chromeMissing});
  })()]);
}
await check('tracked-inputs',['git','diff','--exit-code','--no-ext-diff','--quiet','HEAD','--'],{needs:['checkout']});
report.status=report.checks.every(c=>c.status==='passed')?'passed':report.checks.some(c=>c.status==='failed')?'failed':'incomplete';
report.finishedAt=new Date().toISOString();
save();
console.log('Release verification',report.status,path.join(output,'result.json'));
if (report.status!=='passed') process.exitCode=1;
