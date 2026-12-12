// Pictures in a document. Each picture is a documentImage node; the image
// file is kept in this browser's IndexedDB (STORES.DOCUMENT_IMAGES) under
// the node's assetId. A small picture (up to INLINE_LIMIT_BYTES) is also
// carried in the node as a data URL, so it survives export and moving the
// draft to another browser. The node view resolves the file for display and
// shows width and alignment controls when the picture is selected.

import { STORES } from './db.js';
import { iconSvg } from './ribbon-icons.js';

export const INLINE_LIMIT_BYTES = 256 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const WIDTH_PRESETS = [25, 50, 75, 100];

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// getDb: () => database interface from lib/db.js (or null before it opens).
export function createImageStore(getDb) {
  const objectUrls = new Map();

  async function save(file, { submissionId = null } = {}) {
    if (!file || !ACCEPTED_IMAGE_TYPES.includes(file.type)) throw new Error('Choose a PNG, JPEG, GIF or WebP image.');
    if (file.size > MAX_IMAGE_BYTES) throw new Error('That image is larger than 15 MB.');
    const assetId = `img-${crypto.randomUUID()}`;
    const db = getDb();
    if (db) {
      await db.addRecord(STORES.DOCUMENT_IMAGES, {
        id: assetId,
        blob: file,
        type: file.type,
        name: file.name || 'image',
        size: file.size,
        submissionId,
        createdAt: new Date().toISOString(),
      });
    }
    const src = file.size <= INLINE_LIMIT_BYTES || !db ? await readAsDataUrl(file) : null;
    const url = URL.createObjectURL(file);
    objectUrls.set(assetId, url);
    return { assetId, src, name: file.name || '' };
  }

  // A displayable URL for a picture: its object URL once loaded, else null.
  async function resolve(assetId) {
    if (!assetId) return null;
    if (objectUrls.has(assetId)) return objectUrls.get(assetId);
    const db = getDb();
    if (!db) return null;
    const record = await db.getRecord(STORES.DOCUMENT_IMAGES, assetId).catch(() => null);
    if (!record?.blob) return null;
    const url = URL.createObjectURL(record.blob);
    objectUrls.set(assetId, url);
    return url;
  }

  return { save, resolve };
}

// Fills in the image of every picture in rendered markup (the review
// render, a print window) that has no inline copy.
export async function hydrateDocumentImages(root, store) {
  if (!root || !store) return;
  const figures = Array.from(root.querySelectorAll('figure[data-document-image][data-asset-id]'));
  await Promise.all(figures.map(async (figure) => {
    const image = figure.querySelector('img');
    if (!image) return;
    const current = image.getAttribute('src') || '';
    if (current.startsWith('data:image/')) return;
    const url = await store.resolve(figure.getAttribute('data-asset-id'));
    if (url) image.setAttribute('src', url);
  }));
}

// label is the button's text, or { icon, label } for an icon button whose
// label is read out and shown as its tooltip.
function button(label, title, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'document-image__control';
  if (typeof label === 'object') {
    element.innerHTML = iconSvg(label.icon, 16);
    element.dataset.control = label.label;
    element.setAttribute('aria-label', label.label);
  } else {
    element.textContent = label;
    element.dataset.control = label;
  }
  element.title = title;
  element.addEventListener('mousedown', (event) => event.preventDefault());
  element.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  return element;
}

// A ProseMirror node view for documentImage. `editor` is the TipTap editor;
// `store` comes from createImageStore.
export function createDocumentImageView(store) {
  return ({ node: initialNode, getPos, editor }) => {
    let node = initialNode;
    const figure = document.createElement('figure');
    figure.setAttribute('data-document-image', '');
    figure.className = 'document-image';
    const image = document.createElement('img');
    image.draggable = false;
    const missing = document.createElement('span');
    missing.className = 'document-image__missing';
    missing.textContent = 'Picture not available in this browser';
    const controls = document.createElement('div');
    controls.className = 'document-image__controls';
    controls.contentEditable = 'false';

    const update = (attrs) => {
      const pos = getPos();
      if (typeof pos !== 'number') return;
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs }));
    };
    WIDTH_PRESETS.forEach((width) => controls.appendChild(button(`${width}%`, `Make the picture ${width}% of the text width`, () => update({ width }))));
    controls.appendChild(Object.assign(document.createElement('span'), { className: 'document-image__divider' }));
    [['left', 'Left', 'pictureLeft'], ['center', 'Centre', 'pictureCenter'], ['right', 'Right', 'pictureRight']].forEach(([align, label, icon]) => {
      controls.appendChild(button({ icon, label }, `Align the picture ${align === 'center' ? 'in the centre' : `to the ${align}`}`, () => update({ align })));
    });
    controls.appendChild(Object.assign(document.createElement('span'), { className: 'document-image__divider' }));
    controls.appendChild(button({ icon: 'altText', label: 'Alt text' }, 'Alt text: describe the picture for screen readers and the outline', () => {
      const alt = window.prompt('Describe this picture', node.attrs.alt || '');
      if (alt !== null) update({ alt: alt.trim() });
    }));
    const remove = button({ icon: 'trash', label: 'Remove' }, 'Delete the picture', () => {
      const pos = getPos();
      if (typeof pos === 'number') editor.view.dispatch(editor.view.state.tr.delete(pos, pos + node.nodeSize));
    });
    remove.classList.add('document-image__control--danger');
    controls.appendChild(remove);
    figure.append(image, missing, controls);

    let loadedFor = null;
    const render = () => {
      const { assetId, src, alt, width, align } = node.attrs;
      const percent = Math.min(100, Math.max(5, Number(width) || 100));
      figure.setAttribute('data-align', ['left', 'center', 'right'].includes(align) ? align : 'center');
      figure.setAttribute('data-width', String(percent));
      if (assetId) figure.setAttribute('data-asset-id', assetId);
      else figure.removeAttribute('data-asset-id');
      image.alt = alt || '';
      image.style.width = `${percent}%`;
      controls.querySelectorAll('button').forEach((control) => {
        const name = control.dataset.control || '';
        const active = name === `${percent}%`
          || name.toLowerCase() === { left: 'left', center: 'centre', right: 'right' }[align];
        control.classList.toggle('is-active', active);
      });
      const key = `${assetId}|${src ? src.length : 0}`;
      if (loadedFor === key) return;
      loadedFor = key;
      if (src && /^data:image\//.test(src)) {
        image.src = src;
        figure.classList.remove('is-missing');
        return;
      }
      figure.classList.add('is-loading');
      store.resolve(assetId).then((url) => {
        figure.classList.remove('is-loading');
        if (url) {
          image.src = url;
          figure.classList.remove('is-missing');
        } else {
          image.removeAttribute('src');
          figure.classList.add('is-missing');
        }
      });
    };
    render();

    return {
      dom: figure,
      update: (next) => {
        if (next.type !== node.type) return false;
        node = next;
        render();
        return true;
      },
      selectNode: () => figure.classList.add('is-selected'),
      deselectNode: () => figure.classList.remove('is-selected'),
      stopEvent: (event) => controls.contains(event.target),
      ignoreMutation: () => true,
    };
  };
}
