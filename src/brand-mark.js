// Reuse the exact project artwork used by the native bundles since 1.0.1.
// The button already carries its accessible name; the mark is decorative.
import originalMark from '../assets/icon.png?url';
import './brand-mark.css';

export function originalAppMark(document) {
  const image = document.createElement('img');
  image.className = 'it-app-mark';
  image.src = originalMark;
  image.alt = '';
  image.width = 24;
  image.height = 24;
  image.draggable = false;
  image.setAttribute('aria-hidden', 'true');
  return image;
}
