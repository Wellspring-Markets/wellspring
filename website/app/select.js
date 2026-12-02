// Keep form submission and application events on the original select.
for (const [index, select] of [...document.querySelectorAll('select:not([multiple])')].entries()) {
  const key = 'choice-' + (select.id || select.name || index);
  const label = select.labels[0];
  const trigger = document.createElement('button');
  const caption = document.createElement('span');
  const menu = document.createElement('div');
  trigger.type = 'button';
  trigger.id = key;
  trigger.className = 'choice-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-controls', key + '-options');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.append(caption);
  menu.id = key + '-options';
  menu.className = 'choice-menu';
  menu.setAttribute('role', 'listbox');
  if (label) {
    const name = label.cloneNode(true);
    name.querySelector('select')?.remove();
    menu.setAttribute('aria-label', name.textContent.trim());
    label.htmlFor = key;
  }
  menu.hidden = true;
  select.hidden = true;
  select.after(trigger);
  document.body.append(menu);
  let active = -1, prefix = '', typedAt = 0;
  const enabled = () => [...select.options].filter(option => !option.disabled);
  const isOpen = () => trigger.getAttribute('aria-expanded') === 'true';
  let exit;
  function close() {
    if (!isOpen()) return;
    menu.inert = true;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !menu.animate) menu.hidden = true;
    else {
      exit = menu.animate([{opacity:1},{opacity:0}], {duration:85,easing:'ease-in'});
      exit.onfinish = () => { menu.hidden = true; exit = undefined; };
    }
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  }
  function sync() {
    caption.textContent = select.selectedOptions[0]?.label || 'Select';
    trigger.disabled = select.disabled || !enabled().length;
    if (isOpen()) close();
  }
  function highlight(index, scroll = true) {
    if (!menu.children[index]) return;
    menu.children[active]?.classList.remove('is-active');
    active = index;
    const row = menu.children[index];
    row.classList.add('is-active');
    trigger.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({block:'nearest'});
  }
  function position() {
    if (!isOpen()) return;
    const r = trigger.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) return close();
    const gap = 5, inset = 8;
    const below = innerHeight - r.bottom - gap - inset, above = r.top - gap - inset;
    menu.style.minWidth = Math.min(r.width, innerWidth - 2 * inset) + 'px';
    const up = below < Math.min(menu.scrollHeight + 2, 256) && above > below;
    menu.style.maxHeight = Math.max(1, Math.min(256, up ? above : below)) + 'px';
    menu.style.left = Math.max(inset, Math.min(r.left, innerWidth - inset - menu.offsetWidth)) + 'px';
    menu.style.top = (up ? r.top - gap - menu.offsetHeight : r.bottom + gap) + 'px';
    menu.dataset.side = up ? 'above' : 'below';
  }
  function open() {
    exit?.cancel();
    exit = undefined;
    menu.inert = false;
    menu.replaceChildren(...enabled().map((option, i) => {
      const row = document.createElement('div');
      row.id = key + '-item-' + i;
      row.setAttribute('role','option');
      row.setAttribute('aria-selected', String(option.selected));
      row.textContent = option.label;
      row.onpointermove = e => { if (e.pointerType === 'mouse') highlight(i, false); };
      row.onclick = () => commit(option);
      return row;
    }));
    menu.hidden = false;
    trigger.setAttribute('aria-expanded','true');
    position();
    highlight(Math.max(0, enabled().indexOf(select.selectedOptions[0])));
  }
  function commit(option) {
    close();
    if (!option || option.selected) return;
    select.selectedIndex = option.index;
    select.dispatchEvent(new Event('input', {bubbles:true}));
    select.dispatchEvent(new Event('change', {bubbles:true}));
  }
  trigger.onclick = () => {
    trigger.focus({preventScroll:true});
    if (!isOpen()) open(); else close();
  };
  menu.onmousedown = e => e.preventDefault();
  trigger.onblur = close;
  trigger.onkeydown = event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const {key} = event;
    if (key === 'Tab') { close(); return; }
    const options = enabled();
    if (!options.length) return;
    if (key === 'Escape') close();
    else if (key === 'Enter' || key === ' ') {
      if (!isOpen()) open(); else commit(options[active]);
    } else if (['ArrowDown','ArrowUp','Home','End'].includes(key)) {
      const wasClosed = !isOpen();
      if (wasClosed) open();
      if (key === 'Home') highlight(0);
      else if (key === 'End') highlight(options.length - 1);
      else if (!wasClosed) highlight(Math.max(0, Math.min(options.length - 1, active + (key === 'ArrowDown' ? 1 : -1))));
    } else if (key.length === 1) {
      const now = performance.now(), char = key.toLowerCase();
      prefix = now - typedAt < 650 && prefix !== char ? prefix + char : char;
      typedAt = now;
      const start = !isOpen() ? options.indexOf(select.selectedOptions[0]) : active;
      const rotated = options.slice(start + 1).concat(options.slice(0, start + 1));
      const match = rotated.find(option => option.label.toLowerCase().startsWith(prefix));
      if (match) { if (!isOpen()) commit(match); else highlight(options.indexOf(match)); }
    } else return;
    event.preventDefault();
  };
  document.addEventListener('pointerdown', e => {
    if (isOpen() && !trigger.contains(e.target) && !menu.contains(e.target)) close();
  });
  window.addEventListener('resize', position);
  document.addEventListener('scroll', e => { if (e.target !== menu) position(); }, {capture:true, passive:true});
  for (const type of ['input','change','selectsync']) select.addEventListener(type, sync);
  select.form?.addEventListener('reset', () => queueMicrotask(sync));
  new MutationObserver(sync).observe(select, {subtree:true, childList:true, attributes:true, characterData:true});
  sync();
}
