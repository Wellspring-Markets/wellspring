const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

function revealPanel(element, distance, delay = 0) {
  if (motionPreference.matches) return;
  return window.Motion.animate(element, {
    opacity: [0.35, 1],
    transform: [`translateY(${distance}px)`, 'translateY(0)']
  }, { duration: 0.26, delay, ease: [0.2, 0.8, 0.2, 1] });
}

if (window.Motion) {
  document.querySelectorAll('.hero-copy > *').forEach((element, index) => {
    revealPanel(element, 12, index * 0.045);
  });

  window.Motion.inView('.introduction, .step-copy', element => {
    revealPanel(element, 9);
  });
}

// Sticky cards can cover earlier cards even while both intersect the viewport.
const stepPlayers = Array.from(document.querySelectorAll('.step-art video'), video => ({
  art: video.parentElement,
  panel: video.closest('.step-panel'),
  play: artworkPlayer(video)
}));
let scheduled = false;

function updateStepPlayback() {
  scheduled = false;
  let exposedBottom = innerHeight;
  for (let i = stepPlayers.length - 1; i >= 0; i--) {
    const {art, panel, play} = stepPlayers[i];
    const bounds = art.getBoundingClientRect();
    const visible = Math.min(exposedBottom, bounds.bottom) - Math.max(0, bounds.top);
    play(visible > 1 && !document.hidden && !motionPreference.matches);
    exposedBottom = Math.min(exposedBottom, panel.getBoundingClientRect().top);
  }
}

function scheduleStepPlayback() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(updateStepPlayback);
}

window.addEventListener('scroll', scheduleStepPlayback, { passive: true });
window.addEventListener('resize', scheduleStepPlayback);
document.addEventListener('visibilitychange', updateStepPlayback);
motionPreference.addEventListener('change', updateStepPlayback);
window.addEventListener('pageshow', updateStepPlayback);
updateStepPlayback();

// Native travel through the footer and extra input at the bottom feed the
// same spring. The gradient stays attached to the moving footer edge.
const surface = document.querySelector('.pull-surface');
const strip = surface.querySelector('.footer-strip');
const footer = surface.querySelector('.site-footer');
const stripHeight = 5;
let lastScroll = scrollY;
let lift = 0;
let returnFrame;
let wheelTimer;
let lastTouch;

function paintPull() {
  surface.style.setProperty('--sheet-offset', -lift + 'px');
  surface.style.setProperty('--strip-scale', (stripHeight + lift) / strip.offsetHeight);
  surface.classList.toggle('is-pulling', lift > 0);
}

function cancelReturn() {
  clearTimeout(wheelTimer);
  cancelAnimationFrame(returnFrame);
}

function releasePull() {
  cancelReturn();
  if (!lift) return;
  const initialLift = lift;
  const start = performance.now();
  function settle(now) {
    const t = (now - start) / 36;
    lift = initialLift * (1 + t) * Math.exp(-t);
    if (lift < 0.25) lift = 0;
    paintPull();
    if (lift) returnFrame = requestAnimationFrame(settle);
  }
  returnFrame = requestAnimationFrame(settle);
}

function stretch(distance) {
  if (motionPreference.matches || distance <= 0) return;
  cancelReturn();
  const limit = strip.offsetHeight - stripHeight;
  lift += (limit - lift) * -Math.expm1(-distance / limit);
  paintPull();
  if (!lastTouch) wheelTimer = setTimeout(releasePull, 85);
}

function remainingScroll() {
  return Math.max(0, document.documentElement.scrollHeight - innerHeight - scrollY);
}

window.addEventListener('scroll', () => {
  const delta = scrollY - lastScroll;
  lastScroll = scrollY;
  if (delta <= 0) {
    if (delta < 0 && lift) releasePull();
    return;
  }
  // Count just the part of this scroll that landed inside the final approach.
  const approach = Math.min(footer.offsetHeight, innerHeight * 0.45);
  stretch(Math.min(delta, approach - remainingScroll()));
}, {passive:true});

function stretchBeyondBottom(distance) {
  // Some browsers deliver passive input after native scrolling has advanced.
  // Let the scroll handler account for travel until both positions are at rest.
  const end = document.documentElement.scrollHeight - innerHeight;
  if (Math.min(scrollY, lastScroll) >= end - 1) stretch(distance);
}

window.addEventListener('wheel', event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1;
  if (event.deltaY > 0) stretchBeyondBottom(event.deltaY * unit);
  else if (lift && event.deltaY < 0) releasePull();
}, {passive:true});

window.addEventListener('touchstart', event => {
  lastTouch = event.touches.length === 1 ? event.touches[0] : undefined;
  if (lastTouch) cancelReturn();
  else releasePull();
}, {passive:true});
window.addEventListener('touchmove', event => {
  const touch = event.touches.length === 1 ? event.touches[0] : undefined;
  if (touch && lastTouch) {
    const dy = lastTouch.clientY - touch.clientY;
    if (Math.abs(dy) > Math.abs(lastTouch.clientX - touch.clientX)) {
      if (dy > 0) stretchBeyondBottom(dy);
      else if (lift) {
        lift = Math.max(0, lift + dy);
        paintPull();
      }
    }
  }
  lastTouch = touch;
}, {passive:true});
function finishPull() {
  lastTouch = undefined;
  releasePull();
}
window.addEventListener('touchend', finishPull, {passive:true});
window.addEventListener('touchcancel', finishPull, {passive:true});

function resetPull() {
  cancelReturn();
  lift = 0;
  lastScroll = scrollY;
  paintPull();
}
new ResizeObserver(resetPull).observe(strip);
motionPreference.addEventListener('change', resetPull);
window.addEventListener('pageshow', resetPull);
window.addEventListener('blur', resetPull);
resetPull();
