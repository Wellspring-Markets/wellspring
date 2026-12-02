export function animateDisclosures(form) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  for (const panel of form.querySelectorAll('details')) {
    const summary = panel.querySelector('summary');
    let animation, opening;
    function finish() {
      panel.open = opening;
      animation?.cancel();
      animation = undefined;
      panel.removeAttribute('data-motion');
    }
    summary.addEventListener('click', event => {
      if (reducedMotion.matches || !panel.animate) return;
      event.preventDefault();
      opening = !(animation ? opening : panel.open);
      const from = panel.getBoundingClientRect().height;
      animation?.cancel();
      panel.open = true;
      panel.dataset.motion = opening ? 'opening' : 'closing';
      const border = panel.offsetHeight - panel.clientHeight;
      const to = opening ? panel.offsetHeight : summary.offsetHeight + border;
      animation = panel.animate([{height:from+'px'}, {height:to+'px'}], {
        duration:opening ? 240 : 190, easing:'cubic-bezier(.22,.72,.2,1)'
      });
      animation.onfinish = finish;
    });
    reducedMotion.addEventListener('change', () => { if (animation) finish(); });
  }
}
