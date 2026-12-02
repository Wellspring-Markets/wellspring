// Local preview with durable shared targets; production uses the Vercel API and Redis.
import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {createReadStream} from 'node:fs';
import {mkdir,stat} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {targetHandler} from './liquidity-target-handler.mjs';
await import('./build-token-page.mjs');
const root=fileURLToPath(new URL('../.local-preview/public/',import.meta.url));
const site=fileURLToPath(new URL('../website/dist/',import.meta.url));
const data=new URL('../.local-preview/',import.meta.url);
await mkdir(data,{recursive:true});
const db=new DatabaseSync(fileURLToPath(new URL('liquidity-targets.sqlite',data)));
db.exec('CREATE TABLE IF NOT EXISTS targets (token TEXT PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)');
const get=db.prepare('SELECT record FROM targets WHERE token=?');
const insert=db.prepare('INSERT OR IGNORE INTO targets VALUES (?,?,?)');
const update=db.prepare('UPDATE targets SET revision=?,record=? WHERE token=? AND revision=?');
const api=targetHandler({
  get:token=>JSON.parse(get.get(token)?.record??null),
  save:(token,previous,t)=>previous===0?insert.run(token,t.revision,JSON.stringify(t)).changes===1:
    update.run(t.revision,JSON.stringify(t),token,previous).changes===1
});
const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.mp4':'video/mp4','.svg':'image/svg+xml'};
const port=Number(process.env.PORT||18768);
http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/api/liquidity-target') {
      req.query=Object.fromEntries(url.searchParams);
      let body='';
      for await(const chunk of req){body+=chunk;if(body.length>8192){res.writeHead(413).end();return;}}
      if(body)req.body=JSON.parse(body);
      res.status=code=>{res.statusCode=code;return res;};
      res.json=obj=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(obj));};
      return await api(req,res);
    }
    if(req.method!=='GET' && req.method!=='HEAD'){res.writeHead(405).end();return;}
    let file;
    for (const base of [root,site]) {
      let candidate=resolve(base,'.'+decodeURIComponent(url.pathname));
      if(candidate!==resolve(base) && !candidate.startsWith(resolve(base)+sep)){res.writeHead(404).end();return;}
      try {
        if ((await stat(candidate)).isDirectory()) candidate=resolve(candidate,'index.html');
        if ((await stat(candidate)).isFile()) {file=candidate;break;}
      } catch(error) {if (error.code!=='ENOENT' && error.code!=='ENOTDIR') throw error;}
    }
    if (!file) {res.writeHead(404).end();return;}
    res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');
    if(req.method==='HEAD')res.end();else createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  } catch {res.writeHead(404).end();}
}).listen(port,'127.0.0.1',()=>console.log('Wellspring preview http://127.0.0.1:'+port));
