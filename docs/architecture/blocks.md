# Editor Blocks

Cortext runs Gutenberg with a short, explicit block list. `ALLOWED_BLOCK_TYPES` in `src/components/initEditor.js` owns the list, and `getEditorSettings()` passes it to every `EditorProvider` (Canvas and RowEditor) as `allowedBlockTypes`. Collections, which can't have children, and templates get the list without `cortext/page`. In the peek, the new page opens in the peek, in place of the document, and Back goes back to it.

## Why allowlist, not denylist

The block editor checks the allowlist while it renders. That filters the inserter, slash search, paste, and programmatic inserts.

-   Third-party blocks registered later in the page load start hidden. We do not have to chase plugin names.
-   Removing a block from the list does not unregister it. `createBlock` and stored content keep working; the block just stops appearing in the inserter. That lets Cortext insert the locked `core/post-title` header while keeping it out of the user's picker.

## Supported blocks

Grouped by job. Edit `ALLOWED_BLOCK_TYPES` in `src/components/initEditor.js`; this doc should follow that list.

### Text and structure

`core/paragraph`, `core/heading`, `core/list`, `core/list-item`, `core/quote`, `core/pullquote`, `core/verse`, `core/code`, `core/preformatted`, `core/html`, `core/math`, `core/footnotes`, `core/details`, `core/post-title`.

### Media

`core/image`, `core/gallery`, `core/video`, `core/audio`, `core/file`, `core/cover`, `core/media-text`.

### Layout

`core/columns`, `core/column`, `core/group`, `core/separator`, `core/spacer`.

### Interactive

`core/button`, `core/buttons`, `core/accordion`, `core/accordion-item`, `core/accordion-heading`, `core/accordion-panel`, `core/social-link`, `core/social-links`.

### Utility

`core/table`, `core/embed`, `core/table-of-contents`, `core/icon`.

### Document metadata

`core/post-date`, `core/post-time-to-read`. Both read `postId` and `postType` from editor context, so they work directly in a Cortext document without a Query Loop. `core/post-time-to-read` accepts `displayMode: "words"` to show a word count instead of reading time.

### Reusable

`core/pattern` (internal placeholder for unsynced patterns), `core/block` (synced patterns).

### Cortext-native

`cortext/data-view`, `cortext/document-icon`, `cortext/document-cover`, `cortext/document-properties`, `cortext/callout`, `cortext/bookmark`, `cortext/page`.

The to-do list isn't a block of its own: it's a `core/list` with a `toDo` attribute, and each to-do is a `core/list-item` with a `checked` attribute. The saved markup matches core's, so a to-do list reads as a bulleted list anywhere Cortext isn't running. Published pages draw the checkboxes through `includes/Frontend/ToDoListRenderer.php`.

`cortext/page` isn't meant to stay in content: picking it creates a child page, swaps the block for a paragraph that mentions the page, and opens it. An autosave can catch the block while the page is being made; it renders nothing, and the next edit drops it.

## What stays out

These blocks stay out for specific reasons:

-   **External feeds** (`core/latest-posts`, `core/rss`, `core/archives`, `core/calendar`, `core/tag-cloud`, `core/page-list`, `core/home-link`, `core/latest-comments`, `core/categories`): read or render content the KB does not host.
-   **Site chrome** (`core/site-logo`, `core/site-title`, `core/site-tagline`, `core/navigation` family, `core/template-part`, `core/loginout`): belong to the theme or site shell, not to a document.
-   **Query Loop family** (`core/query`, `core/post-template`, `core/read-more`, `core/query-pagination*`, `core/query-no-results`, `core/query-title`, `core/query-total`): KB pages are documents, not feeds.
-   **Query-only post-context** (`core/post-content`, `core/post-featured-image`, `core/post-navigation-link`, `core/post-terms`, `core/post-author-biography`, `core/post-comment*`): only make sense inside a Query Loop. Cortext documents use `cortext/document-cover` instead of `core/post-featured-image`.
-   **Comments family**: not enabled on Cortext pages.
-   **Taxonomy / archive** (`core/avatar`, `core/breadcrumbs`, `core/term-*`, `core/terms-query`): Cortext doesn't expose taxonomy archives.
-   **Legacy and niche** (`core/more`, `core/nextpage`, `core/search`, `core/shortcode`, `core/text-columns`): not useful in a KB document.

## Special cases

### `core/post-title` is allowed, but hidden from the inserter

Cortext's `EnsureHeaderBlocks` (in `src/components/EditorBody.js`) inserts the title as a locked header. `insertBlocks` checks `allowedBlockTypes`; if we drop `core/post-title`, the header never lands.

To keep the block out of the picker, `registerBlocks.js` registers a `blocks.registerBlockType` filter that flips `supports.inserter` to `false`. The `cortext/document-*` header blocks do this in their own `block.json`.

### Post-author and post-excerpt require `register_post_type` supports

`core/post-author`, `core/post-author-name`, and `core/post-excerpt` rely on the post type declaring `supports: ['author']` or `supports: ['excerpt']`. Cortext's `crtxt_document` post type declares neither, so these blocks would fail or render empty. Leave them out until those supports exist.

### The `collections` inserter category

`src/components/collectionsBlockCategory.js` registers a `collections` category at module load, before the `../blocks` barrel runs. Without that, Gutenberg drops `"category": "collections"` while it processes each block registration.

Categories show up in the full inserter panel that the Quick Inserter's "Browse All" button opens (`CortextInserterSidebar`). `cortext/data-view` ("Collection view") leads the picker there; the `cortext/document-*` blocks share the category but stay hidden via `inserter: false`.

## Extending the list

Add or remove an entry in `ALLOWED_BLOCK_TYPES`. Run `pnpm test:unit -- tests/js/initEditor.test.js` to check the new entry lands in the expected group. The unit test covers the kept blocks and the documented exclusions; update the relevant assertion when the change is intentional.

If the new block ships with WordPress core under a name like `core/foo-bar`, also check whether it requires a `register_post_type` `supports` flag. The WP docs list those requirements per block. If it does, register the support on the post type before adding the block here.

## Blocks for WordPress posts and pages

Everything above is about the Cortext editor. Regular WordPress posts, pages and templates get a few Cortext pieces too, so a site can show its collections with the theme's own design. They load from `build/wp-editor.js`, which only the WordPress editors enqueue; the Cortext app never loads it.

### Row properties in theme blocks

Themes and pages show row properties with core blocks through the
`cortext/property` block bindings source, the same one rows use in the app.
Bind a paragraph, heading, list item, image or button attribute and pass the
field ID as `key`:

```html
<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"cortext/property","args":{"key":"123"}}}}} -->
<p></p>
<!-- /wp:paragraph -->
```

The source reads the row from block context (`postId`), so it works on a
row's own page and inside a Query Loop over a collection. `PropertyText`
formats the value the way the properties panel shows it. In the WordPress
editor, `build/wp-editor.js` registers the same source for the picker and
the preview.

### Collections in a Query Loop

The "Collection" variation of the Query Loop lists the documents of one
collection with the theme's blocks, rendered on the server with WordPress
pagination. It stores the collection's document ID as `cortextCollection`
in the block's `query`; `CollectionQueryLoop` turns that into a
`crtxt_trait` query for the page and for the editor preview. Inside the
loop, bind blocks to properties with `cortext/property`.

- Only published collections list anything, for every visitor.
- Rows follow the collection, as in the app and the public collection view:
  `publish` and `private` rows show. Drafts don't. Private rows still answer
  404 at their own permalink, so visitors who can't open one see its title,
  image and date without the link, and no "Read more".
- A row's properties block renders on the page but not in the editor
  preview of a Post Content block inside the loop: it skips REST
  responses, where the app would pay for it on every row it loads.
- The loop orders by WordPress fields (date, title). A saved view's filters,
  sort, and manual order don't carry over. Supporting them means translating
  the view into `WP_Query` through the `cortext_field_values` index
  (`FieldValueReadQuery`), the way `/cortext/v1/rows` does, not through
  `meta_query`.

### Collection views on WordPress pages

`cortext/data-view` can also go on a WordPress post or page, or in a template. There it shows the views the collection has in Cortext, as tabs, and follows them: adding or changing a view in Cortext changes every page that shows the collection. Only a block inside a Cortext document keeps views of its own. The block only lists published collections, and leaves draft rows out.

The editor preview asks the server for the block's render (`/wp/v2/block-renderer`) and mounts it the way the public page does. DataViews loads with it, only once a block on the page has a collection; its stylesheet goes into the editor canvas only, not into the editor around it. The widgets editors have no canvas, so they get it on the page.
