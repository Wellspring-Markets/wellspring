import {createServer} from 'node:http';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {resolve,extname,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs/promises';
import {build,context} from 'esbuild';
import {network} from '../sdk/index.mjs';

const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.mjs':'text/javascript','.json':'application/json',
  '.webp':'image/webp','.jpeg':'image/jpeg','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.mp4':'video/mp4'};
export async function servePreview({rpc,manifest,config,port,giftProof}){
  const {origin,holder}=manifest,root=resolve('website'),dir=resolve('out/edition-preview');
  const host=new URL(origin).host;
  function settings(endpoint){
    return {name:'fork-release',setup(b){
      b.onLoad({filter:/sdk\/network\.json$/},()=>({contents:JSON.stringify({...network,rpc:endpoint}),loader:'json'}));
      b.onLoad({filter:/(website\/app\/network|ops\/elysium-mainnet)\.json$/},()=>({contents:JSON.stringify(config),loader:'json'}));
    }};
  }
  const client=await context({entryPoints:{'app/session':'website/app/session-source.js','app/catalog':'website/tokens/catalog-source.js',
    ...Object.fromEntries(['chambers','edition','tokens','my-launches','token'].map(p=>[p+'/app','website/'+p+'/main.js']))},
    outdir:dir+'/ui',bundle:true,format:'esm',external:['/app/session.js','/app/user-message.js'],loader:{'.svg':'text'},
    define:{'window.ethereum':'window.wellspringForkWallet'},plugins:[settings(origin+'/fork/rpc')]});
  await client.rebuild();await client.watch();
  await build({entryPoints:['scripts/market-data-handler.mjs'],outfile:dir+'/markets.mjs',format:'esm',platform:'node',packages:'external',bundle:true,
    plugins:[settings(rpc._getConnection().url)]});
  const markets=(await import(pathToFileURL(dir+'/markets.mjs'))).default;
  const images=new Map();
  async function parse(req){
    const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>3_000_000)throw Error('Request too large');chunks.push(chunk)}
    return JSON.parse(Buffer.concat(chunks).toString());
  }
  const server=createServer(async(req,res)=>{
    const send=(code,type,data)=>{res.writeHead(code,{'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(data)};
    const json=(code,data)=>send(code,'application/json',JSON.stringify(data));
    try{
      if(req.headers.host!==host)return json(403,{error:'Local host required'});
      const {pathname}=new URL(req.url,origin);
      if(req.method==='POST'){
        if(req.headers.origin!==origin || req.headers['content-type']?.split(';')[0]!=='application/json')return json(403,{error:'Local preview origin required'});
        const body=await parse(req);
        if(pathname==='/api/gift-proof' && giftProof)return json(200,await giftProof(body));
        if(pathname==='/api/launch-artwork'){
          const image=Buffer.from(body.png || '','base64');
          if(!image.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return json(400,{error:'PNG required'});
          const key=createHash('sha256').update(image).digest('hex'),base=origin+'/fork/art/'+key,logo=base+'.png';
          images.set(key+'.png',image);images.set(key+'.json',Buffer.from(JSON.stringify({...body.profile,image:logo})));
          return json(200,{logo,metadataURI:base+'.json'});
        }
        if(!['/fork/rpc','/fork/wallet'].includes(pathname))return json(404,{error:'Unknown local route'});
        const {method,params=[],id}=body;
        try{
          let result;
          const wallet=pathname==='/fork/wallet';
          if(wallet && ['eth_accounts','eth_requestAccounts'].includes(method))result=[holder];
          else if(wallet && method==='personal_sign' && params[1]?.toLowerCase()===holder.toLowerCase())result=await rpc.send(method,params);
          else if(wallet && method==='eth_sendTransaction' && params[0]?.from?.toLowerCase()===holder.toLowerCase()){
            const {type,maxFeePerGas,maxPriorityFeePerGas,...tx}=params[0];
            result=await rpc.send(method,[{...tx,type:'0x0',gasPrice:'0x3b9aca00'}]);
          }
          else if(/^(eth_(chainId|blockNumber|call|estimateGas|gasPrice|maxPriorityFeePerGas|feeHistory|get[A-Z]\w*)|net_version)$/.test(method))result=await rpc.send(method,params);
          else throw Error('Unsupported local wallet method');
          return json(200,{jsonrpc:'2.0',id,result});
        }catch(e){return json(200,{jsonrpc:'2.0',id,error:{code:e.error?.code || -32000,message:e.error?.message || e.message,data:e.error?.data}})}
      }
      if(req.method!=='GET'&&req.method!=='HEAD')return json(405,{error:'Unsupported method'});
      if(pathname==='/'){res.writeHead(302,{location:manifest.studioUrl || manifest.editionUrl});return res.end()}
      if(/^\/fork\/address\/0x[\da-f]{40}$/i.test(pathname)){
        const address=pathname.split('/').at(-1);
        return json(200,{network:'Local Elysium fork',address,block:await rpc.getBlockNumber(),balanceWei:String(await rpc.getBalance(address)),contract:(await rpc.getCode(address))!=='0x'});
      }
      if(/^\/fork\/tx\/0x[\da-f]{64}$/i.test(pathname)){
        const receipt=await rpc.send('eth_getTransactionReceipt',[pathname.split('/').at(-1)]);
        return json(receipt?200:404,receipt || {error:'Transaction not found on this fork.'});
      }
      if(pathname==='/fork/session')return json(200,manifest);
      if(pathname==='/fork/wallet.js')return send(200,'text/javascript',`window.wellspringForkWallet={request:async({method,params=[]})=>{
        const response=await fetch('/fork/wallet',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
        const value=await response.json();if(value.error)throw Object.assign(new Error(value.error.message),value.error);return value.result;
      }}`);
      if(pathname.startsWith('/fork/art/')){
        const key=pathname.slice(10);if(!images.has(key))return json(404,{error:'Unknown artwork'});
        return send(200,types[extname(key)],images.get(key));
      }
      if(pathname==='/api/markets'){res.status=n=>{res.statusCode=n;return res};res.json=data=>json(res.statusCode,data);return await markets(req,res)}
      if(pathname==='/api/liquidity-target')return json(200,{target:null});
      let route=pathname==='/launch/'?'/chambers/index.html':pathname.endsWith('/')?pathname+'index.html':pathname;
      const compiled=resolve(dir+'/ui','.'+route),file=resolve(root,'.'+route);
      if(!file.startsWith(root+sep)||route.split('/').some(part=>part.startsWith('.'))||!types[extname(file)])return json(404,{error:'Missing file'});
      let data=await fs.readFile(compiled).catch(()=>fs.readFile(file));
      if(extname(route)==='.html'){
        const links=[[manifest.studioUrl,'Launch studio'],[manifest.editionUrl,'IRIS editions'],[manifest.giftUrl,'INK gift']]
          .filter(([url])=>url).map(([url,label])=>'<a style="color:inherit" href="'+url+'">'+label+'</a>').join(' · ');
        const bar='<aside aria-label="Local fork navigation" style="padding:5px 16px;text-align:center;color:#e7d8c2;background:#31271f;font:13px/1.5 system-ui">Local Elysium fork · Test wallet'+(giftProof?' · Simulated X':'')+' &nbsp; '+links+'</aside>';
        data=data.toString().replace('<head>','<head><script src="/fork/wallet.js"></script>').replace('<body>','<body>'+bar);
      }
      send(200,types[extname(file)],data);
    }catch(e){if(!res.headersSent)json(e.code==='ENOENT'?404:400,{error:e.message});else res.end()}
  });
  server.listen(port,'127.0.0.1');await once(server,'listening');
  return {async close(){await client.dispose();server.closeAllConnections();server.close()}};
}
