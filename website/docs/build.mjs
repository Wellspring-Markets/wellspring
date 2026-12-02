import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderHeader } from '../app/header.mjs';
import { topics } from './topics.mjs';

const groups = [...new Set(topics.map(topic => topic.group))];
const guide = { id: '', title: 'Overview', summary: 'A guide to launching, trading and vaults on Wellspring.' };
const href = topic => topic.id ? '/docs/' + topic.id + '/' : '/docs/';
const attr = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function terms(topic) {
  const text = [topic.title, topic.summary, topic.body, topic.id === 'api' ? 'developer openapi curl endpoint chart request response snapshot address' : ''].join(' ');
  const words = text.replace(/<[^>]*>/g, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return attr([...new Set(words)].join(' '));
}

const searchField = `<label class="lookup" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/></svg><input id="find" type="search" aria-label="Search docs" placeholder="Search docs"></label>`;
const emptySearch = '<p id="no-matches" role="status" hidden>No matching topics. Try “fees” or “trades”.</p>';

function navigation(current) {
  function link(topic) {
    return `<a href="${href(topic)}" data-terms="${terms(topic)}"${topic === current ? ' aria-current="page"' : ''}>${topic.title}</a>`;
  }
  const groupsHtml = groups.map(group =>
    `<div class="topic-group"><h2>${group}</h2>${topics.filter(topic => topic.group === group).map(link).join('')}</div>`
  ).join('');
  return `<aside class="rail"><details id="contents" open><summary>Guide topics</summary>
    <nav aria-label="Documentation">${searchField}<div class="topic-group">${link(guide)}</div>${groupsHtml}${emptySearch}</nav>
    </details></aside>`;
}

function overview() {
  const groupsList = groups.map(group => `<section class="directory-group"><h2>${group}</h2>
    <div>${topics.filter(topic => topic.group === group).map(topic =>
      `<a data-terms="${terms(topic)}" href="${href(topic)}"><strong>${topic.title}</strong><span>${topic.summary}</span></a>`).join('')}</div></section>`).join('');
  return `<div class="cover"><h1>Wellspring guides</h1>
    <p>Every Wellspring launch pairs a token with HYPE. Its vault uses part of each trading fee to buy tokens and add liquidity to the pool.</p></div>
    <nav class="directory" aria-label="Guide topics">${searchField}${groupsList}${emptySearch}</nav>`;
}

const apiFallback = `<section id="api-fallback"><h1>Market data API</h1>
  <p class="lead">Read market data without a wallet or API key.</p>
  <h2>List markets</h2><pre>curl --fail 'https://wellspring.sh/api/markets'</pre>
  <h2>Read a token chart</h2><pre>curl --fail "https://wellspring.sh/api/markets?address=$TOKEN"</pre>
  <p><a href="/docs/openapi.yaml">OpenAPI definition and response examples</a></p></section><div id="reference"></div>`;

export async function buildDocs(destination) {
  const template = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  for (const topic of [guide, ...topics]) {
    const api = topic.id === 'api';
    const article = api ? apiFallback : topic === guide ? overview() :
      `<a class="back" href="/docs/">All guides</a><article><h1>${topic.title}</h1>${topic.body}</article>`;
    const values = {
      headerSection: topic === guide ? 'docs' : 'guide',
      title: topic.title, description: attr(topic.summary), navigation: topic === guide ? '' : navigation(topic),
      pageClass: api ? 'api' : topic === guide ? 'overview' : 'chapter', article,
      apiScripts: api ? '<script defer src="/docs/vendor/redoc-2.5.3.min.js"></script><script defer src="/docs/api.js"></script>' : ''
    };
    const dir = join(destination, topic.id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'index.html'), renderHeader(template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key])));
  }
}
