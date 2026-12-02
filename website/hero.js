const preference = matchMedia('(prefers-reduced-motion: reduce)');
const phoneArtwork = matchMedia('(pointer: coarse) and (max-width: 1024px)');

function heroSources(video) {
  const pixels = video.clientWidth * window.devicePixelRatio;
  if (navigator.connection?.saveData || pixels <= 1280) return ['assets/olive-hd.mp4'];
  const sources = ['assets/olive-full-hd.mp4', 'assets/olive-hd.mp4'];
  if (pixels > 1920) {
    sources.unshift('assets/olive-uhd-avc.mp4');
    if (video.canPlayType('video/mp4; codecs="hvc1.2.4.L153.B0"')) sources.unshift('assets/olive-uhd.mp4');
  }
  return sources;
}

// Keep the still above the video until its first frame is playing. On phones
// the poster itself can animate, including when inline autoplay is restricted.
function artworkPlayer(video) {
  const frame = video.parentElement;
  const poster = frame.querySelector('img');
  const still = poster.getAttribute('src');
  let sources;
  let sourceIndex = 0;
  let active = false;
  let imageFallback = false;
  let attempt = 0;

  function showImage(src) {
    frame.classList.remove('is-playing');
    if (poster.getAttribute('src') !== src) poster.src = src;
  }

  function useAnimatedImage() {
    video.pause();
    showImage(video.dataset.motion);
  }

  function update() {
    const currentAttempt = ++attempt;
    if (!active || document.hidden || preference.matches) {
      video.pause();
      showImage(still);
      return;
    }
    if (phoneArtwork.matches || imageFallback) {
      useAnimatedImage();
      return;
    }
    if (video.ended) {
      frame.classList.add('is-playing');
      return;
    }
    if (!sources) sources = video.dataset.src ? [video.dataset.src] : heroSources(video);
    if (!video.hasAttribute('src')) video.src = sources[sourceIndex];
    video.play().catch(error => {
      if (attempt !== currentAttempt || error.name === 'AbortError' || error.name === 'NotSupportedError') return;
      imageFallback = true;
      useAnimatedImage();
    });
  }

  video.muted = true;
  video.playsInline = true;
  video.addEventListener('playing', () => {
    if (active && !document.hidden && !preference.matches && !phoneArtwork.matches && !imageFallback) {
      frame.classList.add('is-playing');
      if (poster.getAttribute('src') !== still) poster.src = still;
    }
  });
  video.addEventListener('error', () => {
    if (!sources || imageFallback) return;
    if (++sourceIndex < sources.length) video.removeAttribute('src');
    else imageFallback = true;
    update();
  });
  poster.addEventListener('error', () => {
    if (poster.getAttribute('src') === video.dataset.motion) showImage(still);
  });
  document.addEventListener('visibilitychange', update);
  window.addEventListener('pageshow', update);
  phoneArtwork.addEventListener('change', update);
  preference.addEventListener('change', update);
  return visible => {
    if (active === visible) return;
    active = visible;
    update();
  };
}

const heroVideo = document.querySelector('.hero-media video');
const showHero = artworkPlayer(heroVideo);
new IntersectionObserver(([entry]) => showHero(entry.isIntersecting)).observe(heroVideo.parentElement);
