const BLOCKED_ELEMENTS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'BASE', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA',
  'SELECT', 'OPTION', 'SVG', 'MATH', 'VIDEO', 'AUDIO', 'SOURCE', 'TRACK',
]);

const URL_ATTRIBUTES = new Set(['href', 'src', 'xlink:href', 'formaction']);

function isSafeUrl(value) {
  const normalized = String(value || '').trim().replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return !normalized || normalized.startsWith('#') || normalized.startsWith('/') ||
    normalized.startsWith('http://') || normalized.startsWith('https://') || normalized.startsWith('mailto:');
}

function isSafeImageSource(value) {
  const normalized = String(value || '').trim();
  return /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(normalized) || /^blob:https?:\/\//i.test(normalized);
}

/**
 * Sanitizes editor HTML before it is stored or rendered. Formatting elements
 * are preserved, while active content, event handlers, unsafe URLs, and CSS
 * URL/expression payloads are removed.
 */
export function sanitizeDraftHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const elements = Array.from(template.content.querySelectorAll('*'));
  elements.forEach((element) => {
    if (BLOCKED_ELEMENTS.has(element.tagName)) {
      element.remove();
      return;
    }
    Array.from(element.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      const value = attribute.value;
      // A picture's own image may be inline data or a URL for a file kept in
      // this browser (lib/editor-images.js).
      const isPicture = element.tagName === 'IMG' && name === 'src' && isSafeImageSource(value);
      if (name.startsWith('on') || name === 'srcdoc' || (URL_ATTRIBUTES.has(name) && !isSafeUrl(value) && !isPicture)) {
        element.removeAttribute(attribute.name);
        return;
      }
      if (name === 'style' && /(?:url\s*\(|expression\s*\(|@import|javascript:)/i.test(value)) {
        element.removeAttribute('style');
      }
    });
  });
  return template.innerHTML;
}
