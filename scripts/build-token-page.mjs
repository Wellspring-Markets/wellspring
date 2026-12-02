import {cp, mkdir} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {websiteBundles as buildWebsiteBundles} from './website-bundles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const websiteBundles = process.argv.includes('--website-bundles');
const output = join(root, websiteBundles ? 'website' : '.local-preview/public');
await buildWebsiteBundles(output, {preview:true, functions:websiteBundles ? ['liquidity-target'] : []});
const assets = [
  'token/index.html', 'token/detail.css', 'site.css', 'my-launches/index.html','my-launches/creator.css',
  'app/shell.js', 'app/header.mjs', 'app/shell.css', 'app/nav.css', 'app/select.js', 'app/select.css', 'app/user-message.js',
  'assets/brands/wellspring-icon.png', 'assets/brands/wellspring-wordmark-ivory.webp',
  'assets/panel-pool.jpg', 'assets/clay-grain.png',
  'assets/vendor/motion-12.23.24.js', 'assets/vendor/motion-LICENSE.md', 'assets/vendor/lightweight-charts-LICENSE.txt',
  'type/fonts/cormorant-garamond.woff2', 'type/fonts/cormorant-garamond-LICENSE.txt'
];
for (const asset of websiteBundles ? [] : assets) {
  const dest = join(output, asset);
  await mkdir(dirname(dest), {recursive:true});
  await cp(join(root, 'website', asset), dest);
}
