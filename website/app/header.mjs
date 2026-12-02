const destinations = [
  ['tokens', '/tokens/', 'Tokens'],
  ['launch', '/launch/', 'Launch Chamber'],
  ['creator', '/my-launches/', 'My launches'],
  ['docs', '/docs/', 'Docs'],
  ['about', '/#how-it-works', 'How it works']
];

export function headerContents(section) {
  const links = destinations.map(([id, href, label]) => {
    let current = '';
    if (id === section) current = ' aria-current="page"';
    if ((section === 'token' && id === 'tokens') || (section === 'guide' && id === 'docs')) current = ' aria-current="location"';
    return `<a href="${href}"${current}>${label}</a>`;
  });
  return `<a class="wordmark" href="/" aria-label="Wellspring home"${section === 'home' ? ' aria-current="page"' : ''}><img src="/assets/brands/wellspring-wordmark-ivory.webp" width="768" height="152" alt="Wellspring"></a>
    <nav class="app-nav site-links" aria-label="Main navigation">${links.join('')}</nav>
    <div class="app-tools"></div>`;
}

export function renderHeader(html) {
  return html.replace(/(<header class="app-bar" data-section="([a-z]+)">)<\/header>/, (_, start, section) =>
    start + headerContents(section) + '</header>');
}
