import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderHeader } from './app/header.mjs';
import { buildDocs } from './docs/build.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const files = [
  'index.html', 'site.css', 'hero.js', 'panels.js', 'docs/docs.css', 'docs/docs.js', 'docs/api.js', 'docs/assets/pool.jpg', 'docs/openapi.yaml',
  ...['redoc-2.5.3.min.js', 'redoc-LICENSE.txt', 'redoc.standalone.js.LICENSE.txt',
    'd87bcbdbea8f8f5aa26f.worker.js.LICENSE.txt'].map(file => 'docs/vendor/' + file),
  'app/session.js', 'app/catalog.js', 'app/user-message.js', 'app/shell.js', 'app/shell.css', 'app/nav.css', 'app/header.mjs', 'app/select.js', 'app/select.css',
  'type/fonts/cormorant-garamond.woff2', 'type/fonts/cormorant-garamond-LICENSE.txt',
  'edition/index.html','edition/edition.css','edition/app.js',
  'chambers/index.html','chambers/app.js','chambers/chambers.css','chambers/spring-painting.webp',
  'assets/clay-grain.png', 'assets/under-the-olive.webp', 'assets/olive-hd-motion.webp',
  'assets/vendor/motion-12.23.24.js', 'assets/vendor/motion-LICENSE.md',
  'assets/vendor/lightweight-charts-LICENSE.txt', 'assets/vendor/lightweight-charts-NOTICE.txt',
  'assets/vendor/bundled-LICENSES.txt',
  ...['hd','full-hd','uhd','uhd-avc'].map(size => 'assets/olive-' + size + '.mp4'),
  ...['launch','reserve','pool'].flatMap(step => ['.jpg','.mp4','-motion.webp'].map(ext => 'assets/panel-' + step + ext)),
  ...['elysium.svg','hyperliquid.svg','montra-builders.svg','wellspring-icon.png','wellspring-share.jpg','wellspring-wordmark-ivory.webp'].map(file => 'assets/brands/' + file),
  ...Object.entries({launch:'launch',tokens:'tokens',token:'detail','my-launches':'creator'}).flatMap(([page,style]) =>
    ['index.html','app.js',style + '.css'].map(file => page + '/' + file))
];

// Stage into a fresh directory so stale files can never enter a release.
const staging = await mkdtemp(join(root, '.publish-'));
for (const file of files) {
  const output = join(staging, file);
  await mkdir(dirname(output), {recursive:true});
  if (file.endsWith('.html')) {
    await writeFile(output, renderHeader(await readFile(join(root, file), 'utf8')));
  } else {
    await cp(join(root,file), output);
  }
}
// Serve the studio at the existing launch URL so bookmarks and navigation carry over.
await cp(join(staging, 'chambers/index.html'), join(staging, 'launch/index.html'));
await buildDocs(join(staging, 'docs'));
// Market records are loaded at runtime only.
const destination = join(root, 'dist');
await rm(destination, {recursive:true, force:true});
await rename(staging, destination);
console.log('Published ' + files.length + ' static files.');
