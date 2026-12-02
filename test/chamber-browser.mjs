import {proofBrowserOptions} from './proof-browser.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {getBytes} from 'ethers';
import {renderHeader} from '../website/app/header.mjs';

export const preview='http://chambers.localhost';
export const artworkURL='https://artwork.example/spring.webp';

export async function withChamberBrowser({url,rpc,getWallet,service,sandboxConfig},check) {
  const chrome=await chromium.launch(proofBrowserOptions());
  const page=await chrome.newPage({viewport:{width:1280,height:950},reducedMotion:'reduce'});
  page.setDefaultTimeout(25000);
  const log=[];
  page.on('pageerror',err=>log.push(String(err)));
  try {
    await page.exposeFunction('giftWalletRequest',async({method,params=[]})=>{
      if(method==='eth_accounts' || method==='eth_requestAccounts')return [getWallet().address];
      if(method==='personal_sign')return getWallet().signMessage(getBytes(params[0]));
      if(method==='eth_sendTransaction'){
        const {to,value,data}=params[0];
        const tx=await getWallet().sendTransaction({to,value:value || 0,data,type:0,gasPrice:1000000000n});
        return tx.hash;
      }
      if(!/^(eth_(chainId|get[A-Z]|blockNumber|call|estimateGas|gasPrice|feeHistory|maxPriorityFeePerGas)|net_version)/.test(method))
        throw Error('Unsupported browser wallet request.');
      return rpc.send(method,params);
    });
    await page.addInitScript(()=>{
      const events=new EventTarget();
      window.ethereum={request:req=>{
        const testChain=sessionStorage.getItem('wallet.testChain');
        if(req.method==='eth_chainId' && testChain)return Promise.resolve(testChain);
        if(req.method==='wallet_switchEthereumChain' && testChain){
          window.changeTestChain(req.params[0].chainId);return Promise.resolve(null);
        }
        return window.giftWalletRequest(req);
      },on:(type,fn)=>events.addEventListener(type,e=>fn(e.detail))};
      window.changeTestChain=chainId=>{
        sessionStorage.setItem('wallet.testChain',chainId);
        events.dispatchEvent(new CustomEvent('chainChanged',{detail:chainId}));
      };
      window.changeTestWallet=accounts=>events.dispatchEvent(new CustomEvent('accountsChanged',{detail:accounts}));
    });
    const scripts=new Map();
    for(const [pathName,entry] of [['/chambers/app.js','website/chambers/main.js'],['/token/app.js','website/token/main.js'],['/edition/app.js','website/edition/main.js'],['/my-launches/app.js','website/my-launches/main.js']]){
      const built=await build({entryPoints:[entry],write:false,bundle:true,format:'esm',loader:{'.svg':'text'},
        external:['/app/session.js','/app/user-message.js'],plugins:[{name:'fork-network',setup(b){
          b.onLoad({filter:/website\/app\/network\.json$/},()=>({contents:JSON.stringify(sandboxConfig),loader:'json'}));
        }}]});
      scripts.set(pathName,built.outputFiles[0].text);
    }
    await page.route('**/*',async route=>{
      const req=route.request(), destination=new URL(req.url());
      if(destination.hostname==='rpc.elysium.kinetiq.xyz'){
        const payload=req.postData();
        if(!payload)return route.fulfill({status:200,body:''});
        const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:payload});
        return route.fulfill({contentType:'application/json',body:await response.text(),headers:{'Access-Control-Allow-Origin':'*'}});
      }
      if(req.url()===artworkURL)return route.fulfill({path:path.resolve('website/chambers/spring-painting.webp'),contentType:'image/webp'});
      if(destination.origin!==preview)return route.abort();
      const name=decodeURIComponent(destination.pathname);
      if(name==='/api/gift-proof'){
        try{return await route.fulfill({json:await service(req.postDataJSON())})}
        catch(e){return route.fulfill({status:400,json:{error:e.message}})}
      }
      if(scripts.has(name))return route.fulfill({contentType:'text/javascript',body:scripts.get(name)});
      let file=name==='/launch/'?'/chambers/index.html':name.endsWith('/')?name+'index.html':name;
      try{
        const data=await fs.readFile(path.join('website',file));
        const type={'.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.woff2':'font/woff2'}[path.extname(file)];
        return route.fulfill({contentType:type||'application/octet-stream',body:file.endsWith('.html')?renderHeader(data.toString()):data});
      }catch{return route.fulfill({status:404,body:''});}
    });
    return await check(page);
  } catch(error) {
    console.error('Fork browser',page.url(),log,(await page.locator('body').innerText().catch(()=>'' )).slice(-3600));
    throw error;
  } finally {await chrome.close();}
}
