// Preserve links shared from the original single-page guide and API reference.
const oldGuides = {
  'section/Launch-a-token': 'launch', 'section/Understand-the-fee-split': 'fees',
  'section/Follow-a-vault-cycle': 'vault', 'section/Read-a-token-market': 'markets',
  'section/Buy-or-sell': 'trade', 'section/Claim-creator-fees': 'creator'
};
function followOldLink() {
  if (location.pathname.replace(/\/$/, '') !== '/docs') return;
  const hash = location.hash.slice(1);
  if (Object.hasOwn(oldGuides, hash) || Object.values(oldGuides).includes(hash)) {
    location.replace('/docs/' + (oldGuides[hash] || hash) + '/');
  } else if (/^(tag\/Market-data|operation\/getMarkets|section\/Make-your-first-API-request)(\/|$)/.test(hash)) {
    location.replace('/docs/api/' + location.hash);
  }
}
followOldLink();
addEventListener('hashchange', followOldLink);

const menu = document.querySelector('#contents');
const narrow = matchMedia('(max-width: 760px)');
const find = document.querySelector('#find');
const groups = [...document.querySelectorAll('.topic-group, .directory-group')];
function setMenu() { if (menu) menu.open = !narrow.matches; }
setMenu();
narrow.addEventListener('change', setMenu);
find.closest('label').hidden = false;
function filterTopics() {
  const words = find.value.trim().toLowerCase().split(/\s+/);
  let matches = 0;
  for (const group of groups) {
    let visible = 0;
    for (const link of group.querySelectorAll('a')) {
      link.hidden = !words.every(word => link.dataset.terms.includes(word));
      if (!link.hidden) visible++;
    }
    group.hidden = !visible;
    matches += visible;
  }
  document.querySelector('#no-matches').hidden = matches > 0;
}
find.addEventListener('input', filterTopics);
find.closest('nav').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (find.value) {
    find.value = '';
    filterTopics();
    find.focus();
  } else if (menu && narrow.matches) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
