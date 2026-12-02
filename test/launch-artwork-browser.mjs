// Run after npm run build:website with Chrome installed.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {proofBrowserOptions} from './proof-browser.mjs';

const origin = 'http://127.0.0.1';
const limitMessage = 'Choose a PNG, JPG, WebP or GIF up to 2 MB.';
const browser = await chromium.launch(proofBrowserOptions());
try {
  for (const studio of [true, false]) {
    const page = await browser.newPage({reducedMotion:'reduce'});
    const errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const file = url.pathname === '/launch/' ? '/chambers/index.html' : url.pathname;
      try {
        const body = await readFile(path.join('website', file));
        const contentType = {'.js':'text/javascript', '.html':'text/html', '.css':'text/css',
          '.woff2':'font/woff2', '.webp':'image/webp', '.svg':'image/svg+xml'}[path.extname(file)];
        await route.fulfill({body, contentType});
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await route.fulfill({status:404, body:''});
      }
    });
    await page.goto(origin + (studio ? '/launch/' : '/launch/index.html'));
    if (studio) await page.click('#check-name button');

    const input = page.locator(studio ? '#art' : '#logo-file');
    const preview = studio ? '.upload img' : '#preview-logo';
    const errorText = page.locator(studio ? '#art-error' : '#logo-note');
    const remove = page.locator(studio ? '[data-action=remove-art]' : '#remove-logo');
    async function picture(width, height, mimeType, color) {
      const base64 = await page.evaluate(({width,height,mimeType,color}) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        context.fillStyle = color;
        context.fillRect(0, 0, width, height);
        return canvas.toDataURL(mimeType).split(',')[1];
      }, {width,height,mimeType,color});
      return {name:'art', mimeType, buffer:Buffer.from(base64,'base64')};
    }
    async function expectPreview(width, height, color) {
      await page.waitForFunction(({preview,width,height}) => {
        const img = document.querySelector(preview);
        return img?.src.startsWith('data:image/png;base64,') && img.naturalWidth === width && img.naturalHeight === height;
      }, {preview,width,height});
      if (color) {
        const pixel = await page.locator(preview).evaluate(img => {
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          context.drawImage(img, 0, 0);
          return Array.from(context.getImageData(0, 0, 1, 1).data);
        });
        assert.ok(color.every((value, i) => Math.abs(pixel[i] - value) <= 3), String(pixel));
      }
    }
    // Hold one real decode until the next selection or removal has completed.
    async function holdNextDecode() {
      await page.evaluate(() => {
        const decode = HTMLImageElement.prototype.decode;
        HTMLImageElement.prototype.decode = async function () {
          if (!this.src.startsWith('blob:')) return decode.call(this);
          HTMLImageElement.prototype.decode = decode;
          const gate = new Promise(resolve => { window.releaseArtwork = resolve; });
          await decode.call(this);
          await gate;
        };
      });
    }
    async function releaseDecode() {
      // Count exports after the winning selection has already been painted.
      const exports = await page.evaluate(async () => {
        const encode = HTMLCanvasElement.prototype.toDataURL;
        let count = 0;
        HTMLCanvasElement.prototype.toDataURL = function (...args) {
          count++;
          return encode.apply(this, args);
        };
        try {
          window.releaseArtwork();
          await new Promise(resolve => requestAnimationFrame(resolve));
          return count;
        } finally {
          HTMLCanvasElement.prototype.toDataURL = encode;
        }
      });
      assert.equal(exports, 0, 'A superseded selection was encoded');
    }

    const wide = await picture(1200, 300, 'image/jpeg', 'red');
    const tall = await picture(300, 1200, 'image/webp', 'blue');
    const small = await picture(43, 29, 'image/png', 'green');
    await input.setInputFiles(wide);
    await expectPreview(512,128,[255,0,0,255]);
    await input.setInputFiles(tall);
    await expectPreview(128,512,[0,0,255,255]);
    await input.setInputFiles({name:'pixel.gif',mimeType:'image/gif',buffer:Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64')});
    await expectPreview(1,1);
    await input.setInputFiles({...small,buffer:Buffer.concat([small.buffer, Buffer.alloc(2_000_000-small.buffer.length)])});
    await expectPreview(43,29,[0,128,0,255]);

    for (const invalid of [{...small,buffer:Buffer.alloc(2_000_001)}, {...small,mimeType:'text/plain'}]) {
      await remove.click();
      await input.setInputFiles(invalid);
      await errorText.filter({hasText:limitMessage}).waitFor({state:'attached'});
    }
    await input.setInputFiles({...small,buffer:Buffer.from('invalid PNG')});
    await page.waitForFunction(selector => {
      const message = document.querySelector(selector)?.textContent || '';
      return /decode|could not be read/i.test(message);
    }, studio ? '#art-error' : '#logo-note');
    await input.setInputFiles(small);
    await expectPreview(43,29,[0,128,0,255]);

    await holdNextDecode();
    await input.setInputFiles(wide);
    await page.waitForFunction(() => typeof window.releaseArtwork === 'function');
    await input.setInputFiles(tall);
    await expectPreview(128,512,[0,0,255,255]);
    await releaseDecode();
    await expectPreview(128,512,[0,0,255,255]);

    await page.evaluate(() => { delete window.releaseArtwork; });
    await holdNextDecode();
    await input.setInputFiles(wide);
    await page.waitForFunction(() => typeof window.releaseArtwork === 'function');
    await remove.click();
    await releaseDecode();
    assert.equal(await page.evaluate(selector => document.querySelector(selector)?.getAttribute('src') ?? null, preview), null);

    assert.deepEqual(errors, []);
    console.log((studio ? 'Launch Chamber' : 'Original launch form') + ' passed artwork conversion, validation, replacement and removal.');
    await page.close();
  }
} finally {
  await browser.close();
}
