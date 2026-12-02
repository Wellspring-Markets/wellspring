import {build} from 'esbuild';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const previewPages = {
  'token/app': 'website/token/main.js',
  'my-launches/app': 'website/my-launches/main.js',
  'app/session': 'website/app/session-source.js',
  'app/catalog': 'website/tokens/catalog-source.js'
};
const pages = {
  ...previewPages,
  'chambers/app': 'website/chambers/main.js',
  'edition/app': 'website/edition/main.js',
  'tokens/app': 'website/tokens/main.js',
  'launch/app': 'website/launch/main.js'
};
const handlers = {
  'launch-artwork': 'scripts/launch-artwork-handler.mjs',
  'liquidity-target': 'scripts/liquidity-target-handler.mjs',
  markets: 'scripts/market-data-handler.mjs',
  'gift-proof': 'scripts/gift-proof-handler.mjs',
  'gift-health': 'scripts/gift-health.mjs'
};
const needsRequire = new Set(['markets','gift-proof','gift-health']);

export async function websiteBundles(output, {preview = false, functions = [], write = true} = {}) {
  const common = {absWorkingDir:root, bundle:true, format:'esm', minify:true, write};
  const browser = await build({
    ...common, entryPoints:preview ? previewPages : pages, outdir:output,
    external:['/app/session.js','/app/user-message.js'], loader:{'.svg':'text'}
  });
  const files = browser.outputFiles ?? [];
  for (const name of functions === 'all' ? Object.keys(handlers) : functions) {
    const result = await build({
      ...common, entryPoints:[handlers[name]], outfile:join(output,'api',name+'.mjs'),
      platform:'node', target:'node22', mainFields:['module','main'],
      ...(needsRequire.has(name) && {banner:{js:"import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);"}})
    });
    if (!write) files.push(...result.outputFiles);
  }
  return files;
}
