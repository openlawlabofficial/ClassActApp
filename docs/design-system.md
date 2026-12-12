# Ink & Copper design system

ClassAct's interface uses one set of semantic tokens, defined in
[`styles/tokens.css`](../styles/tokens.css). That file is the only place
colour literals are allowed (`npm run lint:css` enforces it). Components read
semantic tokens, so they pick up light, dark and paper appearances
automatically.

## Themes

| Choice (Settings → Appearance) | `<html>` | Result |
| --- | --- | --- |
| System (default) | no `data-theme` | follows `prefers-color-scheme` |
| Light | `data-theme="light"` | light, whatever the system says |
| Dark | `data-theme="dark"` | dark, whatever the system says |

`public/theme-init.js` applies the stored choice before the stylesheet loads
(no flash); [`lib/ui/theme.js`](../lib/ui/theme.js) keeps it in step and
updates the browser's `theme-color`.

**Paper.** Document sheets (`.draft-document-editor__content`,
`.review-document__page`, `.review-render`) re-declare the light token set,
so filings stay white with dark ink in either theme. The desk behind the
sheets (`--desk`) follows the theme.

## Colour roles

| Role | Tokens | Use |
| --- | --- | --- |
| Workspace | `--bg` | ivory application background |
| Navigation | `--nav-bg`, `--nav-fg`, `--nav-fg-muted`, `--nav-hover`, `--nav-active`, `--nav-accent` | the ink top bar and phone tab bar, identical in both themes (`--nav-edge` adds a hairline in dark mode) |
| Surfaces | `--surface`, `--surface-raised`, `--surface-subtle`, `--surface-sunken`, `--surface-hover`, `--surface-active` | cards and panels; floating menus/dialogs; faint fills; hover and pressed states |
| Borders | `--border-subtle`, `--border`, `--border-strong`, `--border-control`, `--border-control-hover` | dividers; structural edges; interactive control edges |
| Text | `--fg`, `--fg-secondary`, `--fg-muted`, `--fg-subtle`, `--fg-disabled` | ink, supporting text, metadata (≥ 4.5:1), placeholders, disabled |
| Copper | `--accent`, `--accent-hover`, `--accent-active`, `--accent-fg` | primary action fills and their text |
| | `--accent-indicator` | active-tab underline, focus, selected edges, checks (brand copper) |
| | `--accent-text` | copper text and links (deep bronze in light mode) |
| | `--accent-soft`, `--accent-selected`, `--accent-border`, `--accent-border-strong` | selected backgrounds and edges |
| Meaning | `--success-*`, `--warning-*`, `--danger-*`, `--info-*` | done/verified, upcoming/warning, overdue/destructive, informational |

Copper is identity and interaction emphasis; it never replaces green, amber or
red. Use it sparingly: the active destination, the primary action, a
selection.

The light primary fill is `#A0663A` rather than the brand `#B47745` because
white text on the brand copper is only 3.7:1; the brand copper is used where
it carries no text (underlines, focus, indicators).

Categorical hues (`--violet-*`, `--orange-*`, `--sky-*` …) colour-code block
types and similar content. They have dark-mode values with the same roles, so
`--violet-50` is always a tinted background and `--violet-700` always text.

## Workspace surface

The workspace panel and its dialogs (`styles/workspace.css`) are an ink
surface in both themes: `.ws-surface` re-declares the semantic tokens with
the `--ws-*` values (ink background `--navy-900`, copper accents, the dark
theme's off-white text), so the components inside need no rules of their
own, the way document paper re-declares the light set. The connectivity
button's colours are `--collab-idle`, `--collab-ok`, `--collab-warn` and
`--collab-error`, tuned for the ink bar. The button sits in the bar's own
right-hand corner (`--ws-corner-inset`), outside the centred content, and
the panel drops down beneath it, as tall as its content; its status is a
`.ws-pill` whose explanation is a tooltip on hover and focus. Shared
campaigns carry a small copper `.workspace-tag`.

## Navigation

Navigation icons are active-state only. Every tab keeps a fixed icon slot,
so labels never move; the current tab shows its copper icon on the active
fill with a copper underline (top edge on the phone tab bar).

## Type

- **Geist** for the application (`--font-sans`), **Geist Mono** for docket
  numbers and identifiers (`--font-mono`, or the `.mono` utility).
- Documents keep their own fonts (`--font-document`, Times New Roman).
- Weights: 400 body, 500 labels/navigation/buttons, 600 headings. Avoid 700
  in the interface.

## Geometry

| Token | Radius | For |
| --- | --- | --- |
| `--radius-xs` | 3px | marks, tiny tags |
| `--radius-sm` | 4px | navigation selections, menu items |
| `--radius-md` | 6px | buttons, inputs, dropdowns |
| `--radius-lg` | 8px | cards and panels |
| `--radius-xl` | 10px | large working containers |
| `--radius-dialog` | 12px | dialogs |
| `--radius-pill` | full | status pills and filter chips |

Panels rely on borders, not shadows. `--shadow-md` is for menus and popovers;
`--shadow-lg` for dialogs.

## Motion

`--duration-fast` (120ms) for hover and press, `--duration-base` (180ms) for
tabs, menus and dialogs. No bounce or scale beyond a 1–2% settle.
`prefers-reduced-motion` turns transitions off (`styles/base.css`).
