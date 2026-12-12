/**
 * The ClassAct mark: a pair of scales whose pans hang smaller scales,
 * branching out like a class of claimants. Detail steps down with size so
 * the mark stays legible: four tiers of scales at large sizes, two at
 * medium, and the main scales alone at favicon and app-bar size.
 *
 * Plain strings with no dependencies, so the app (lib/ui/icons.js) and the
 * icon generator (scripts/generate-icons.mjs) draw from the same source.
 */

// Ink & Copper: deep charcoal-navy ground, warm off-white scales, a soft
// copper pivot (lighter than the brand copper so it holds on the ink ground).
export const BRAND_COLORS = { ground: '#252f39', accent: '#d79a67', ink: '#f1eee8' };

const FULL = `
<g fill="none" stroke="INK" stroke-linecap="round">
  <path d="M128 56V190M98 194H158M72 56H184" stroke-width="7"/>
  <path d="M72 56V104M184 56V104" stroke-width="4" stroke-opacity="0.7"/>
  <path d="M40 104H104M152 104H216" stroke-width="6"/>
  <path d="M40 104V148M104 104V148M152 104V148M216 104V148" stroke-width="4" stroke-opacity="0.7"/>
  <path d="M28 148H52M92 148H116M140 148H164M204 148H228" stroke-width="5"/>
  <path d="M28 148L22 162M28 148L34 162M52 148L46 162M52 148L58 162M92 148L86 162M92 148L98 162M116 148L110 162M116 148L122 162M140 148L134 162M140 148L146 162M164 148L158 162M164 148L170 162M204 148L198 162M204 148L210 162M228 148L222 162M228 148L234 162" stroke-width="2.5" stroke-opacity="0.75"/>
</g>
<g fill="INK">
  <circle cx="72" cy="56" r="5"/><circle cx="184" cy="56" r="5"/>
  <circle cx="72" cy="104" r="6"/><circle cx="184" cy="104" r="6"/>
  <circle cx="40" cy="104" r="4.5"/><circle cx="104" cy="104" r="4.5"/><circle cx="152" cy="104" r="4.5"/><circle cx="216" cy="104" r="4.5"/>
  <circle cx="40" cy="148" r="5.5"/><circle cx="104" cy="148" r="5.5"/><circle cx="152" cy="148" r="5.5"/><circle cx="216" cy="148" r="5.5"/>
  <path d="M22 162H34A6 6 0 0 1 22 162ZM46 162H58A6 6 0 0 1 46 162ZM86 162H98A6 6 0 0 1 86 162ZM110 162H122A6 6 0 0 1 110 162ZM134 162H146A6 6 0 0 1 134 162ZM158 162H170A6 6 0 0 1 158 162ZM198 162H210A6 6 0 0 1 198 162ZM222 162H234A6 6 0 0 1 222 162Z"/>
</g>
<circle cx="128" cy="56" r="14" fill="ACCENT"/>`;

const MEDIUM = `
<g fill="none" stroke="INK" stroke-linecap="round">
  <path d="M128 60V192M94 196H162M64 60H192" stroke-width="10"/>
  <path d="M64 60V116M192 60V116" stroke-width="6" stroke-opacity="0.75"/>
  <path d="M32 116H96M160 116H224" stroke-width="9"/>
  <path d="M32 116V152M96 116V152M160 116V152M224 116V152" stroke-width="6" stroke-opacity="0.75"/>
</g>
<g fill="INK">
  <circle cx="64" cy="116" r="9"/><circle cx="192" cy="116" r="9"/>
  <circle cx="32" cy="152" r="9"/><circle cx="96" cy="152" r="9"/><circle cx="160" cy="152" r="9"/><circle cx="224" cy="152" r="9"/>
</g>
<circle cx="128" cy="60" r="18" fill="ACCENT"/>`;

const SMALL = `
<g fill="none" stroke="INK" stroke-linecap="round">
  <path d="M128 64V190M90 198H166M60 64H196" stroke-width="16"/>
  <path d="M60 64V124M196 64V124" stroke-width="10" stroke-opacity="0.8"/>
</g>
<g fill="INK"><circle cx="60" cy="130" r="20"/><circle cx="196" cy="130" r="20"/></g>
<circle cx="128" cy="64" r="24" fill="ACCENT"/>`;

/** The detail level for a mark drawn at `size` CSS pixels. */
export function brandDetail(size) {
  if (size <= 48) return 'small';
  if (size <= 96) return 'medium';
  return 'full';
}

/**
 * The mark as an SVG string on a 256-unit canvas.
 *
 * @param {object} [options]
 * @param {number} [options.size] Rendered size; picks the detail level and sets width/height.
 * @param {'small'|'medium'|'full'} [options.detail] Overrides the level chosen from size.
 * @param {number} [options.radius] Corner radius of the ground, in canvas units (0 for full bleed).
 * @param {number} [options.scale] Artwork scale about the centre, e.g. 0.8 to keep a maskable icon's safe zone.
 * @param {{ground: string, accent: string, ink: string}} [options.colors]
 * @param {string} [options.attributes] Extra attributes for the root element.
 */
export function brandSvg({ size, detail = brandDetail(size ?? 256), radius = 58, scale = 1, colors = BRAND_COLORS, attributes = '' } = {}) {
  const art = { full: FULL, medium: MEDIUM, small: SMALL }[detail]
    .replaceAll('INK', colors.ink)
    .replaceAll('ACCENT', colors.accent);
  const transform = scale === 1 ? '' : ` transform="translate(${128 * (1 - scale)} ${128 * (1 - scale)}) scale(${scale})"`;
  const dimensions = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"${dimensions}${attributes ? ` ${attributes}` : ''}>`
    + `<rect width="256" height="256" rx="${radius}" fill="${colors.ground}"/>`
    + `<g${transform}>${art}</g></svg>`;
}
