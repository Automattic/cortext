# Theming

These are implementation notes for the current beta, not a stable
public API.

The Cortext theme paints everything you work in: the shell, the
WordPress components in it (popovers, dropdowns, modals, the inspector),
the block editor canvas, collection views and row detail. Published pages
take the active WordPress theme unless the site picks the Cortext theme
for them (see "Published pages" below).

## Current behavior

Cortext has light, dark, and system color modes. The choice is saved to
the user's account (the `cortext_appearance` user meta, through
`/wp/v2/users/me`), so it follows them to any browser. A scheme picked
before it moved to the account is read from the browser once and saved.

## WordPress components

`AppearanceProvider` (`src/components/AppearanceProvider.js`) wraps the app
in a root `ThemeProvider` from `@wordpress/theme`, seeded with the shell
surface and the admin accent read back from the theme CSS. As a root
provider it writes the WordPress design tokens (`--wpds-*`) and the older
`--wp-components-color-*` variables on `<html>`, so components portaled
to body follow too. `body` takes the accent from `<html>` too, so the admin
color scheme's own accent doesn't reach the modals mounted there.

Most of WordPress's interface still paints fixed neutral colors: `#1e1e1e`
text, white surfaces, `#e0e0e0` borders, in the inspector, the inserter,
the command palette and wp-admin's form fields.
`scripts/generate-wp-color-overrides.mjs` reads those stylesheets and
writes `src/styles/global/_wp-colors.generated.scss` (bundled in
`index.css`) and `_wp-editor-colors.generated.scss` (in the editor chunk),
which repeat each such rule with the palette token in its place. They're
scoped with `:where(.cortext-fullscreen)`, so they beat WordPress's rule by
loading after it without outranking Cortext's own. Colors that are only a
`var()` fallback are left alone: on Cortext's screen those variables are
set from the palette, so the more WordPress moves to its design tokens, the
less there is to generate.

Sites can run a newer WordPress, or Gutenberg, than the minimum Cortext
supports, so the script takes the latest Gutenberg too and keeps the rules
of both; a selector one of them doesn't have matches nothing there. Run
`npm run generate:wp-colors -- <WordPress folder> <Gutenberg folder>`
before each release and when the minimum WordPress version changes; the
script says where to get each. `src/styles/global/_wp-components.scss`
covers what a token swap can't, like the interface style's shapes and
shadows.

## Canvas

The canvas keeps the active theme's settings (palette, font sizes, content
and wide widths) so presets in the content resolve as they do on the site,
and drops its styles, the user's Site Editor styles and the theme's editor
stylesheets. `includes/Theming/CanvasStyles.php` puts theme.json styles
that point at the tokens in their place (background, text, links,
headings, buttons). The iframe gets the same `<html>` attributes as the
app, and the variables the app's ThemeProvider writes are mirrored into
it (`mirrorDesignTokens`), so collection views in the canvas follow too.

## Published pages

A site setting decides how published documents look
(`cortext_public_appearance`, `site` by default, set through
`/wp/v2/settings`): like the rest of the site, or like Cortext. With
Cortext, `includes/Theming/SiteAppearance.php` applies the same
`CanvasStyles` as the canvas for that request, drops the stylesheets the
theme enqueues from its own folder and the Customizer's additional CSS, and
adds the dark variant behind the visitor's `prefers-color-scheme`, since
visitors have no account choice. That dark variant also points the
WordPress design tokens collection views read (`--wpds-color-*`) at the
theme, since there's no ThemeProvider there. Only published documents
change; the rest of the site keeps its theme either way.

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
  attributes, the default theme's light values apply, which is what
  published pages see.
- `src/styles/_tokens.scss`: tokens derived from the theme (button and
  control surfaces, the canvas font) and layout values (widths, radius,
  font size), which no theme changes. Use `--cortext-gray-*` instead of
  the base-styles `$gray-*` so a color follows the scheme.
- `src/styles/_tokens-row-detail.scss`: row-detail layout tokens. Its
  colors (`--cortext-row-detail-*`) come from the theme.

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

The app reads from a theme registry, with light and dark as the two
schemes of the one Cortext theme. More themes, a font-family toggle and
an accent picker can land later without touching every shell-owned
selector again.
