import {UserMessage} from '/app/user-message.js';

export function logoURL(value) {
  try {
    if (/^ipfs:\/\/[a-z0-9]+(?:\/|$)/i.test(value)) return 'https://ipfs.filebase.io/ipfs/' + value.slice(7);
    const url = new URL(value);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin === globalThis.location?.origin && !url.username && !url.password) return url.href;
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {}
  return '';
}

const acceptedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const maxFileBytes = 2_000_000;
const maxSide = 512;

function pngDataUrl(image) {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export async function readLaunchArtwork(file) {
  if (!acceptedTypes.includes(file.type) || file.size > maxFileBytes) {
    throw new UserMessage('Choose a PNG, JPG, WebP or GIF up to 2 MB.');
  }

  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    // The picker encodes only the selection that is still current after decoding.
    return {image, toPngDataUrl: () => pngDataUrl(image)};
  } finally {
    URL.revokeObjectURL(source);
  }
}

export function logoPicker(form) {
  const fileInput = form.elements.logoFile;
  const link = form.elements.logo;
  const preview = document.querySelector('#preview-logo');
  const notice = document.querySelector('#logo-note');
  const remove = document.querySelector('#remove-logo');
  let version = 0, encoded = '', preparing = false;
  function show(url) {
    preview.hidden = true;
    if (url) preview.src = url; else preview.removeAttribute('src');
  }
  preview.onload = () => { preview.hidden = false; };
  preview.onerror = () => { preview.hidden = true; };
  function showLink() {
    const value = link.value.trim();
    const url = logoURL(value);
    link.setCustomValidity(value && !url ? 'Use an HTTPS or IPFS image link.' : '');
    show(url);
  }
  link.addEventListener('input', showLink);
  async function select() {
    const current = ++version;
    const file = fileInput.files[0];
    encoded = ''; preparing = Boolean(file);
    link.disabled = Boolean(file); remove.hidden = !file;
    fileInput.setCustomValidity(''); notice.textContent = '';
    if (!file) { showLink(); return; }
    show(''); notice.textContent = 'Preparing logo…';
    try {
      const artwork = await readLaunchArtwork(file);
      if (version !== current) return;
      const dataUrl = artwork.toPngDataUrl();
      encoded = dataUrl.split(',')[1];
      if (!encoded) throw Error();
      show(dataUrl); notice.textContent = 'Logo ready.';
    } catch (err) {
      if (version !== current) return;
      const message = err instanceof UserMessage ? err.message : 'This image could not be read. Choose another file.';
      fileInput.setCustomValidity(message); notice.textContent = message;
    } finally {
      if (version === current) preparing = false;
    }
  }
  fileInput.addEventListener('change',select);
  remove.onclick = () => { fileInput.value = ''; select(); fileInput.focus(); };
  return {
    check() {
      if (preparing) throw new UserMessage('Wait for the logo preview, then continue.');
      if (fileInput.files.length && !encoded) throw new UserMessage('Choose a supported logo or remove the file.');
    },
    image: () => encoded,
    link: () => encoded ? '' : link.value.trim()
  };
}
