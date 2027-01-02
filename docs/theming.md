# Theming

These are implementation notes for the current beta, not a stable
public API.

Cortext's look has two layers, as WordPress splits a theme's color
palettes from its typography presets:

- **Palettes** are colors only, each made for one scheme, light or dark.
  Everyone picks a light palette and a dark palette for themselves, and
  whether Cortext shows light, dark or follows the system.
- **Interface styles** are how the tool around documents looks: its font,
  corners and spacing, from the sidebar to the editor's buttons and menus.
  Everyone picks their own.
- **Document styles** are how documents read: fonts and headings. Everyone
  writes in their own, like the theme of a code editor; published
  documents use the one the site picks for readers.

Palettes and styles paint everything you work in: the shell, the
WordPress components in it (popovers, dropdowns, modals, the inspector),
the block editor canvas, collection views and row detail. Published pages
take the active WordPress theme unless the site picks the Cortext look for
them (see "Published pages" below).

## Picking them

The Appearance view opens from Settings or from the color scheme menu in
the sidebar footer. It isn't a route: the whole app, sidebar included,
stays in sight as the preview, smaller and only to look at and scroll,
beside the choices or over them in a narrow window. `AppPreview.js`
(`src/components/app-preview/`) does that for Appearance and for the setup
of a first visit. The bar over the app (`AppearancePreview.js`) switches
the document in it to a sample that has something of everything a palette
or style touches (`src/components/appearance/SamplePage.js`), says whose
view it is ("You" or "Readers") in which style, and previews light or dark
without changing the mode (`pickedScheme`; picking a mode drops it). On a
published document it links to the page. In wide windows the inspector
shows with the document, even if you keep it closed. Leaving puts back
what's saved. The state they share lives in
`src/theming/appearanceStore.js`, outside React, so the canvas and sample
iframes can follow it.

The overview has the color scheme, then the looks (`Themes::looks()`): a
palette pair, an interface and a document style made to go together and
named alike (Cortext, WordPress, Margin, Doodle, Console, Gazette), as
tiles drawn with their own colors and interface
(`AppearanceThumbnail.js`). Picking one sets its palettes, interface and
document style in one save. Only the layers are stored:
`src/theming/looks.js` reads the look back from them, and when some layer
differs from the closest look, that look shows "Customized", the changed
rows a dot, and "Reset to …" puts its layers back. The look's family in
another version or accent, as Cortext's Gray, is still the look. The
Colors, Interface
and Document style rows under the tiles open their screens. All of that
is the You tab; the Readers tab is how published documents look (see
"Published pages" below).

The document style is saved with the rest of the person's appearance
(`style` in `cortext_appearance`); until they pick one, it's Cortext,
whatever published documents use. Since what you write in can differ from what
readers see, the Document style screen names the published one, and a
published document whose readers see another style says so over the
canvas (`PublishedStyleNotice.js`), with a way to show it as published.
That, and Appearance's Readers tab, change the document only: the canvas
and the sample document take the published style and palettes
(`canvasAppearance()` in `useAppearance`), while the tool keeps yours.

Colors is one screen. A line says what's in use ("Cortext in light and
dark", or "Margin in light, Nord in dark") and, with the system's
setting, which side shows now. Then every palette, Cortext's and the
classics, with a search. Picking one sets both sides at once. The palette
in use opens what it offers under its name, in line: its accents, when
it's used on both sides (an accent applies to both; a side without it
keeps its own, `PaletteVariantControls.js`), then its versions, one choice
per side, named for what they change: the side's `versionsKind` (`background`,
`contrast`, `flavor` or `style`) gives "Dark background" or "Flavor in
dark", and `versionsDefault` names the side's own form ("Mocha").
"Mix light and dark" picks each side apart instead: every row gets a sun
and a moon. Palettes of your own, made for one side, are always listed
with only theirs, and using one turns Mix on.

Nothing previews on hover: picking applies at once. While you use the
controls of a side, a version or a sun or moon, pressing one or reaching
it with the keyboard, the app shows that side, so picking a dark palette
while the app is light shows it and tabbing through them shows what each
one changes (`peek.js`); the preview bar's light and dark switch shows the
other side too. Leaving goes back to the side the mode shows.

With Mode set to Light or Dark only that side ever shows, so Colors
leaves out Mix and the other side's versions and palettes of your own,
and says so; picking a palette still sets both sides. Any of these counts
as changing the look's colors. "New palette" starts one of your own, and
each one's menu edits, duplicates or deletes it; the editor goes back to
Colors.
Interface lists the six interface styles, one per look, as tiles drawn
in the colors in use.

The choices are saved to the user's account (the `cortext_appearance` user
meta, through `/wp/v2/users/me`), so they follow them to any browser. A
scheme picked before it moved to the account is read from the browser once
and saved.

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
scoped with `:where(.cortext-fullscreen, .block-editor-iframe__body)`, the
app and the editor canvas's frame, where collections render WordPress
components too, so they beat WordPress's rule by loading after it without
outranking Cortext's own. WordPress also draws a few things in white on the
accent (a checkbox's check, a toggle's knob, a radio's dot), which a light
accent washes out; `_wp-components.scss` draws them in the ink the palette
sets to read on its accent. Colors that are only a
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

Document styles also set the canvas's sizes and spacing through those
theme.json styles (body size, line height, heading sizes, tracking and
leading, the gap between blocks, link colors), and draw blocks their own way:
quotes, code, lists, separators, tables, captions, the drop cap and
buttons. `Themes::block_css()` turns each style's choices into rules under
`.editor-styles-wrapper` in the canvas and under
`.cortext-public-page__body` on published pages; styles that make the
same choice share a rule. A block style variation the author picked
(`is-style-*`) keeps its look, drawn in the document's colors, and a
block's own color and typography settings win over both. Styles that
write their links in the accent, Cortext and Console, draw inline code,
list markers and separators in it too (`accent-details`).

A style can also set the document as print does, without the author
asking: `opening` gives the document's first paragraph a drop cap
(`drop-cap`), or a drop cap and its first line in capitals (`lead-in`),
held in the paragraph so a one-line one doesn't push into the next and,
as WordPress's own, off while that paragraph is edited.
`paragraph-style: indent` indents paragraphs that follow one another
instead of leaving a gap, and `headline-style` sets the title over a double
rule (`rule`), in smaller capitals too (`rule-caps`), with headings
balanced over their lines. `dateline: date` shows the document's date
under its title, small and in capitals: a `<time class="cortext-dateline">`
the editor adds after the title block (`src/blocks/dateline.js`) and
published pages in the Cortext look add on the server
(`SiteAppearance::add_dateline()`), in the site's date format; the other
styles hide it. They reach the document's own paragraphs only,
not those in groups, columns or collection views. Gazette opens with a
drop cap and sets its title over a rule; its Classic version also indents
paragraphs.

In collections, a style's `label-font` picks the font of row titles,
chips, property values and a view's cells: the body font, or the display
one, as in Cortext and Doodle. They're short labels that are the writer's
own, so only running text takes the body font: Cortext reads in Inter and
sets titles, properties and views in Inter Tight. Column headers and property names
repeat on every document and get scanned rather than read, so they keep
the interface's font, in the canvas too (`_labels.scss`). Their size is the
style's `data-size`, the same in a table's rows and a document's
properties, names and values alike, so a value looks the same in both:
13px in most styles, larger where the font reads small, as Gazette's
serif or Doodle's handwriting. Chips and linked documents grow with it.

An interface sets the height of buttons, fields and selects too
(`control-height`): 32px in Cortext, as its sidebar's rows, and in Margin,
Console and Gazette; 36px in Doodle, whose thick lines need the room; 40px
in WordPress, as wp-admin. Icon-only buttons and color swatches keep their
size.

An interface also shapes checkboxes (`checkbox-radius`, and Doodle's
`checkbox-shadow`): round in Cortext, soft in Margin and Doodle, square in
WordPress, Console and Gazette, whatever WordPress's version draws. The
inserter between blocks takes the same corners.

Interfaces come in versions the same way: Doodle's `Handwriting` picks
between hand-lettered titles only (the interface itself) and `Everything`
(`doodle--everything`, Virgil in menus, buttons and labels too). Gazette's
`Type` picks between Newsreader everywhere (`Serif`) and `Sans`
(`gazette--sans`): Inter Tight in menus, buttons and labels, which read
better small, with titles still in Newsreader. A view's
title in the main pane and a sidebar screen's take the interface's title
font, as the brand does. Menus, listboxes and popovers that open in the
canvas, as a property's menu or a collection's filters, are the tool too:
they take the interface's font, not the document's.

A style can come in versions, as palettes do: an entry whose `base` names
the style and whose `version` names what it changes, with an id like
`doodle--titles`. The base sets `versionsLabel` ("Handwriting") and
`versionsDefault` ("Everything"), and the Document style screen offers the
versions in line under the base when it's picked. A version shares the
base's block rules and still counts as the look's style; it's named
"Doodle · Titles" wherever a style's name shows (`styleName()` in
`src/theming/looks.js`). Doodle's Titles version keeps Virgil for titles
and quotes and sets the text in Inter Tight. Gazette's Classic version
(`versionsLabel` "Headlines", default "Modern") sets the title in
capitals over its rule, indents paragraphs with no gap between them, and
leaves the first line as it is, so the capitals don't pile up.

## Select chip colors

A select or status option stores the name of its color (`default`, gray,
brown, orange, yellow, green, blue, purple, pink or red), and chips draw it
from `--cortext-option-<name>-bg` and `-fg`. Each palette gives all ten in
`options`, a background and a text color per name, picked from its own
colors so Gruvbox's yellow is Gruvbox's. Text meets 4.5:1 on its
background in every palette, which a test checks. Your own palettes have
no `options` and take a neutral set for light or dark
(`Themes::option_tokens()`). The colors come with the palette; the chip's
shape comes with the document style, since chips are content readers see
too: `chip-style` draws them filled, filled with a faint line of their
text color round them (Doodle), outlined in that color (Gazette), or in
brackets (`Themes::chip_css()`), from the `--cortext-chip-bg` and `-fg`
each chip carries.

## Collection colors

Each collection takes one of the palette's six hues (`spectrum`, in order:
pink, amber, green, cyan, blue, violet), stored as an index in its
`cortext_collection_color` meta so it follows the palette. Every way of
making a collection ends in `TraitTaxonomy::ensure_mirror_term()`, which
gives a new one the next hue in order (the `cortext_next_collection_color`
option); a duplicate is a new collection and gets the next one too. A
collection from before colors has none stored, and its id picks one
(`Document::collection_color()`), so nothing needs migrating.

Every palette has the six hues, printed as `--cortext-collection-0` to
`5`, so a collection's color shows whatever the palette: the color is the
collection's, and the palette only picks its shade. A palette can pick its
own (`spectrum`); the rest, your own palettes included, take them from the
text of their select chips, made to read on them
(`Themes::chip_spectrum()`): pink, yellow for amber, green, green and blue
mixed for cyan, blue, and purple for violet. A test checks every palette
has them. The color shows as a band at the top of the collection
(`CollectionColor.js`), on the chips of a relation's linked documents (the
color of the relation's collection, `collectionColor` in each reference),
on mentions of a collection or of a row (its collection's, the oldest one's
for a row in several: `Document::linked_color()`, the
`cortext_linked_color` REST field and `data-crtxt-collection-color`, which
the editor and published pages add when they draw the mention and content
never stores) and on the collection's icon in the Traits view. It's changed from
"Collection color" in the inspector, or from "Color" beside the title.

## Published pages

Appearance's Readers tab (`PublishedSection.js`) holds the site-wide
choice for published documents (`cortext_public_appearance`): the Cortext
look (the default), with a document style (`cortext_document_style`) and
a light and a dark palette, or the rest of the site's WordPress theme,
which Cortext has no say in. Admins pick the Cortext look as they pick
theirs, by look, colors or document style, or copy their own with "Use
mine"; palettes take any of a built-in palette's accents and versions
(`SiteAppearance::sanitize_public()` checks them with `Themes::palette()`),
and palettes of your own stay yours. Everyone else sees the same picture
without the controls. Opening the tab switches the preview to readers'
view; with the WordPress theme, it loads the page you're on itself, as
WordPress shows it to you, published or not. The desktop app has no
public pages, so it has no Readers tab, as it has no publish button. With Cortext,
`includes/Theming/SiteAppearance.php` applies the same `CanvasStyles` as
the canvas for that request, drops the stylesheets the theme enqueues from
its own folder and the Customizer's additional CSS, and prints the site's
style with the light palette, and the dark palette behind the reader's
`prefers-color-scheme`, since readers have no account choice. The dark
palette also points the WordPress design tokens collection views read
(`--wpds-color-*`) at it, since there's no ThemeProvider there. Only
published documents change; the rest of the site keeps its theme either
way.

### Readers' picker

The `cortext_reader_appearance_controls` filter (`false` by default, given
the published document) lets readers of a document in the Cortext look pick
light or dark and one of the looks for themselves. There is no setting for it on purpose: it's for pages that
show off the looks, not something every site needs. The page then prints
`Themes::reader_css()`: the site's look as above, plus every look's palettes
and styles keyed off `<html>` as in the app. A head script stamps the
reader's pick, kept in their browser (`cortext.readerAppearance` in
localStorage), before the page paints, so pages stay the same for every
reader and can be cached. The picker (`src/components/ReaderAppearance.js`)
is the app's scheme toggle (`ColorSchemeToggle`) and look tiles
(`TileGroup`, `AppearanceThumbnail`) over a corner button, with each tile
showing its style's font, since the interface around documents doesn't
reach readers, and a word on the rest of what Cortext offers. It starts
open on wide screens and stays open while the reader uses the page, until
they close it; then it stays closed on their next visits. Turning it on loads the frontend runtime on the page
(React and WordPress components), which pages with a collection view load
anyway, and about 9 KB of compressed CSS.

## Tokens

- `includes/Theming/Themes.php`: the registry. Palettes come in
  families, one JSON file each in `palettes/` (see "Palette files"
  below). Cortext's own: Cortext, which every document falls back to,
  with Gray and Navy as versions in light and Deep, Black and Navy in
  dark; WordPress, Margin, Doodle, Console and
  Gazette, which go with the interface and document style of the same
  name; Contrast (everything at 7:1 or more) and Ink (monochrome). Then
  classic editor themes with their official colors, adjusted where a pair
  fell short of the contrast rules: Dracula, Solarized, Nord, Tokyo Night,
  Catppuccin, Gruvbox, Everforest, Rosé Pine, Flexoki and Monokai. Styles
  set `--cortext-font-body`, `--cortext-font-display` and
  `--cortext-heading-weight`; Inter, Inter Tight, Newsreader, Virgil,
  mononoki and Manrope ship in `assets/fonts/`; the app and published
  pages preload the upright files of the look's fonts, so text doesn't
  paint in a fallback first and shift when they arrive. Tokens are printed inline as `--cortext-*` custom
  properties keyed off `<html>` attributes: `data-cortext-palette` (the
  palette for the scheme shown), `data-cortext-scheme` and
  `data-cortext-style`. With no attributes, the default palette and style
  apply.
- Interface styles (`Themes::interfaces()`) set the shell's font, font
  size, title font, corners (`--cortext-shell-radius` for controls,
  `--cortext-surface-radius` for popovers and modals, row and button
  radii), line width, shadows, top bar and row heights, keyed off
  `data-cortext-interface`. They also make choices: how the top bar looks
  (the document's surface, or the sidebar's ink) and the line under it,
  how the current item in the sidebar is marked (a tint, a solid accent,
  an outline or an underline), how section titles read,
  how WordPress's secondary buttons, fields and menus look, how a toggle
  that's on looks (filled in the strong ink, or tinted with a ring and
  icon in the accent, since a tint alone doesn't reach 3:1), and whether
  control labels are in sentence case or WordPress's small capitals.
  Every button takes one role: primary, secondary, tertiary, toggle or
  destructive, which keeps its role's shape in the palette's red. In the
  inspector, panel titles are section titles, like the sidebar's, and
  control labels sit below them.
  `Themes::interface_tokens()` turns each choice into the values it draws
  (`--cortext-row-selected-surface`, `--cortext-topbar-border`,
  `--cortext-secondary-ring`…), declared on `<html>` and again on the
  sidebar and the top bar so they resolve against a palette's sidebar
  colors; nothing needs an attribute of its own. The sidebar and top bar
  read them through Cortext's own classes. WordPress components read them
  in `_wp-components.scss` through their class names, which aren't a
  public API, so check those rules on every WordPress release. The
  WordPress interface leaves WordPress's components alone, since its point
  is to look like wp-admin; they keep only the palette's colors, the
  palette's red on destructive surfaces, a pressed look for a toggle that
  can't be turned off, and a readable current item in the command
  palette. The
  `corners` value is the WordPress design system's corner preset, passed
  to the root ThemeProvider. Menus that DataViews draws with its own
  component keep their corners for now.
- `includes/Theming/Color.php`: the color math, including whether a
  surface reads as light (OKLCH lightness of at least 0.6).
- `src/styles/_tokens.scss`: tokens derived from the palette (button and
  control surfaces, the canvas font) and layout values (sidebar widths,
  table row heights), which no palette changes. Use `--cortext-gray-*` instead of
  the base-styles `$gray-*` so a color follows the palette.
- `src/styles/_tokens-row-detail.scss`: row-detail layout tokens. Its
  colors (`--cortext-row-detail-*`) come from the palette.

People can make palettes of their own: the mode it's for, a name and
four colors (background, sidebar, text, accent). The editor asks the mode
first and starts a new palette from the one in use for it; a palette
saved without a mode takes the one its background suits
(`Themes::scheme_of()`, OKLCH lightness 0.6 and up is light). They're saved in the `cortext_palettes` user meta and derived
like the built-in ones (`Themes::custom_palette()`), with ids starting
`custom-`, and only exist for their owner. While editing,
`POST cortext/v1/palette-preview` returns the CSS for the colors so far,
whether its background suits its mode (`fits`, for the editor's warning),
and how the text and accent contrast with the
background, so the editor can warn; the color math lives only in PHP.

## Palette files

Each file in `palettes/` is a family: a `name` and its `palettes`, each
with a `slug`, a `name` and eight `colors`: `surface`, `sidebar`,
`strong` (headings), `text`, `muted`, `line`, `accent` and `on-accent`.
Colors are hex or `rgba()`; `surface`, `strong` and `accent` must be hex,
since the grays and overlays are mixed from them. A palette may add
`selection`, the tint behind the selected sidebar item, and a `primary`
and `on-primary` pair for the chrome's primary buttons (sidebar, top bar,
the document's identity actions and the tour), its brand mark; primary
buttons elsewhere, as in dialogs and popovers, take the accent. That pair
must be hex. `danger`, hex too, is its red for
destructive actions and errors; without it, WordPress's own red for the
scheme applies. A palette whose sidebar and top bar take colors of their
own, as WordPress light's dark one, adds `sidebarColors`: `surface`,
`strong`, `text`, `muted`, `line`, `hover` and `selected`, and `danger`
when the palette's red doesn't read on that surface.

A palette may also offer other `accents`, each an `accent` and
`on-accent` pair keyed by a lowercase name ("teal"), and `versions`, each
a `label` and the colors it repaints: a deeper background (`surface`,
`sidebar`, `line`), or a whole other take, as Cortext light's Gray, with
its own grays, accent and button. Classics have their official versions
(Catppuccin's Frappé, Tokyo Night's Storm), and Catppuccin dark a deeper
Crust too. Only Cortext, Margin, WordPress, Doodle and Catppuccin offer
accents: a classic's accent is part of who it is. A palette with one of them picked is a variant, with an id
of its own: the palette's, then the accent and the version, each after
`--`
(`cortext-dark--teal--deep`). Everything that takes a palette id takes a
variant's: `Themes::palette()` derives it, its CSS prints and loads like
any palette's, and it's saved as the light or dark palette.

Slugs are the family's name with `-light` or `-dark`, and names say the
side ("Nord light"). A family's `group`, `cortext` or `classic`, sorts it in
Colors, and a classic's side can name the flavor its makers call it
(`official`, as Catppuccin's "Mocha"). Whether a palette is light or dark follows from its
surface, and a family with one of each pairs them. Palette names are
names, not translated. `palettes/cortext.json` is the default, and the
filter below never sees it. A PHPUnit test checks the contrast of every
palette and every variant: text and muted text at 4.5:1 on the surface
and the sidebar, the accent at 3:1, the accent as text, on the surface
and on inline code's tint, at 4.5:1, the strong ink on the selection tint at 4.5:1,
the text on the accent and on primary buttons at 4.5:1, and the red and its
hover at 4.5:1 on the surface and the sidebar.

```json
{
	"name": "Nord",
	"palettes": [
		{
			"slug": "nord-light",
			"name": "Nord light",
			"colors": { "surface": "#eceff4", "sidebar": "#e5e9f0", "…": "…" }
		}
	]
}
```

Other plugins add families with the `cortext_palette_families` filter, in
the same shape. Anything that doesn't validate is left out with a
`_doing_it_wrong()` notice: a color that isn't hex or `rgba()`, a missing
color, a slug that isn't lowercase, starts with `custom-` or is taken.

## Only the palettes in use are printed

The app prints `Themes::css()` (the fonts, the default palette and every
style) and the CSS of the palettes the person's documents show, light and
dark (`Themes::user_css()`), so the page doesn't grow with the number of
palettes. The bootstrap lists them as `printedPalettes`. Any other
palette's CSS comes from `GET cortext/v1/palette-css?ids[]=…` when it's
about to show: `useAppearance` keeps showing the palette before until it
arrives, so nothing flashes the default colors, and picking a family asks
for both its sides at once. Fetched CSS joins the CSS of palettes being
edited in `paletteCss` (`src/theming/paletteStyle.js`). Published pages
print `public_css()`, the defaults on `:root`, and, with the Cortext look,
the site's two palettes.

The script in `includes/Theming/Preferences.php` runs in the head and
stamps the attributes before the body paints, so the first paint has the
right colors. The app's scripts load in the footer, too late for that.
`useAppearance` takes over after mount.

The tokens are useful for local experiments, but they are not a public
theme API yet. If shell theming becomes public later, the contract should
stay small: colors, basic radius, and maybe accent choices. Layout
changes should stay out of scope.

## Hover, selection and focus

Each gesture looks the same wherever it happens, so new UI should take
these tokens rather than a gray of its own:

- Hover: `--cortext-state-hover`, a veil of the scheme's ink that reads on
  any surface, as in the sidebar. Rows, cells and properties take it laid
  on the surface (`--cortext-surface-hover`, and `--cortext-surface-hover-strong`
  for the cell or value under the pointer inside a hovered row), since sticky
  columns need an opaque color.
- The highlighted item of a menu or a popover's list:
  `--cortext-menu-highlight-surface` and `-text`, which the interface style
  sets, the palette's selection tint in most of them.
- Selected: `--cortext-state-selected`, the accent's tint, or
  `--cortext-surface-selected` laid on the surface for table rows.
- Keyboard focus: `outline: var(--cortext-focus-ring)`, or a ring of
  `--cortext-focus-width` in the accent where an outline would be clipped.
- Selected text turns to the strong ink on `--cortext-text-selection`, a
  tint of the accent lighter where the ink would stop reading on it; the
  caret and native controls, such as checkboxes, take the accent.
- Short transitions (hover, highlight, a control appearing) take
  `--cortext-transition-fast`.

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
- WordPress's own surfaces Cortext restyles, the media library
  (`_wp-media.scss`) and the inserter between blocks (`_wp-components.scss`),
  and the panes that bridge WordPress's components accent
  (`--wp-components-color-accent`). On Cortext's screen the ThemeProvider
  sets that accent from the palette, so they follow it anyway.
- The link color of collection cells on published pages that keep the
  site's theme, where the theme decides it.

If you add a new piece of Cortext UI, default to `--cortext-accent`, and to
`--cortext-accent-text` where it's text: the accent pulled toward the ink
until it reads at 4.5:1, as the accent alone only promises 3:1. Only
fall back to `--wp-admin-theme-color` when the surface is genuinely
editor-owned or needs to track the editor's chrome.

## Destructive signal

`var(--cortext-danger)` is the destructive red, with
`var(--cortext-danger-strong)` for hover and active states. Each palette
names its own (`danger`), since WordPress's fixed `#cc1818` falls to
2.5:1 on dark surfaces; the hover mixes 15% of the strong ink into it,
which moves it away from the surface in either scheme. WordPress's own
destructive buttons and notices take it through the generated color
overrides.

## Where this leaves us

More palettes are a file in `palettes/`, or a family another plugin adds;
more styles an entry in `Themes::styles()`. Palettes installed on a site
(downloaded or shared by its people) would be a post type next to the
files. A style per document, and a Site Preview in the editor for
sites whose published pages keep their theme, are the next steps.
