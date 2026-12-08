# Theming

These are implementation notes for the current beta, not a stable
public API.

Cortext has two visual surfaces:

- The shell: sidebar, toolbar, buttons, empty states, and collection views.
- Content: published pages and the block editor canvas.

The shell is Cortext UI. Published content belongs to the active WordPress
theme. Cortext should not push shell colors into public pages or into the
editor iframe.

## Current behavior

Cortext has light, dark, and system color modes for the shell. The choice
is saved to the user's account (the `cortext_appearance` user meta, through
`/wp/v2/users/me`), so it follows them to any browser. A scheme picked
before it moved to the account is read from the browser once and saved.

Collection views stay on a light surface even when the shell is dark. That
is a practical choice: DataViews and several WordPress controls still
assume a light admin canvas. Row detail is treated the same way; it is a
canvas-adjacent surface and stays light in both shell modes.

## Tokens

A theme is a set of color tokens with a light and a dark variant. The color
scheme is a separate choice, so every theme follows it. Cortext ships one
theme, `cortext`.

- `includes/Theming/Themes.php`: the theme registry. Each theme lists its
  color tokens (surfaces, text, borders, state overlays, accent, option
  chips) for the light variant and the ones that change in dark. They are
  printed inline as `--cortext-*` custom properties keyed off two
  attributes on `<html>`: `data-cortext-theme` (the theme id) and
  `data-cortext-scheme` (`light` or `dark`, already resolved). With no
  attributes, the default theme's light values apply, which is what the
  editor iframe and published pages see.
- `src/styles/_tokens.scss`: tokens derived from the theme (button and
  control surfaces) and layout values (widths, radius, font size), which
  no theme changes.
- `src/styles/_tokens-row-detail.scss`: row-detail tokens. Scoped to
  `.cortext-row-detail`. Light-only by design;
  see "current behavior" above.

The pre-mount script in `includes/Theming/Preferences.php` stamps both
attributes before React mounts, so the first paint has the right colors.
`useAppearance` takes over after mount.

The tokens are useful for local experiments, but they are not a public
theme API yet. If shell theming becomes public later, the contract should
stay small: colors, basic radius, and maybe accent choices. Layout
changes should stay out of scope.

## Cortext-owned vs editor-owned accents

`var(--cortext-accent)` is the brand color for Cortext-rendered UI:
sidebar primary buttons, popover focus rings, row-detail input focus
rings, drag/drop indicators, cell link color,
relation chip focus, format-submenu selected tile, the canvas progress
bar, and so on.

`var(--wp-admin-theme-color)` is intentionally kept in a small set of
places where the surface belongs to the editor or follows the editor's
conventions:

- `.cortext-cell-bar` / `.cortext-cell-ring` default color: the "default"
  value in the number-format palette means "follow site default", which
  is the editor's accent.
- `cortext/document-icon` block selection outline: matches the editor's
  block-selection convention so it does not visually diverge from other
  blocks in the canvas.
- `FieldFormatPopover.js` default-color swatch: same semantic as the
  bar/ring above; "default" maps to the editor's accent.

If you add a new piece of Cortext UI, default to `--cortext-accent`. Only
fall back to `--wp-admin-theme-color` when the surface is genuinely
editor-owned or needs to track the editor's chrome.

## Destructive signal

`var(--cortext-danger)` is the Cortext-owned destructive red, with
`var(--cortext-danger-strong)` for hover/active states. Same value as
WordPress's destructive red so the visual stays familiar. Both come from
the theme.

## Where this leaves us

The shell reads from a theme registry, with light and dark as the two
schemes of the one Cortext theme. More themes, a font-family toggle and
an accent picker can land later without touching every shell-owned
selector again.
