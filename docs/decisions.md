# Design decisions

Significant design decisions, newest first. Each entry says why, so you can tell whether the constraints still hold. Entries keep the names of their time; when one was renamed since, the entry says so.

Desktop runtime and packaging decisions live in [desktop decisions](desktop-decisions.md).

## 2026-12-25: Search filters answer only about what someone can open

**Decision.** `/cortext/v1/documents` takes the filters of the command palette's search (titles only, place, person, edited, created, public, with archived) and `Documents::list()` applies them in SQL, next to the check for what the user can open. The palette asks for the people and places it offers (`/documents/filter-values`) the first time someone types or reaches for the filters, not when it opens. They come from grouped counts of the documents the user can open. A place holds what is inside at any depth, going down only through documents the user can open. Asking for a person or place the user can't see answers the same as one that doesn't exist. The lines that show where the words are (`SearchMatches`) read the saved content of the page of results only. They say when a match is in a link, an image or a property. A mention shows its current name, and nothing when the user can't open what it names; if that was the only match, the line is the start of the document.

**Why.** Loading every document to filter it in PHP grows with the workspace. The search copy keeps the names in mentions as they were saved, so showing it could name a document the reader can't open.

**Trade-off.** A result found only through a name the reader can't see doesn't explain itself. At 10,000 documents the people and places take 40 ms on MariaDB and 115 ms on SQLite, once each time the palette is used.

**Revisit when.** Workspaces have thousands of pages with documents inside, which makes the list of places long to send and to draw.

## 2026-12-23: Search reads a copy of each document's text

**Decision.** `{prefix}cortext_search_text` holds what each document says, without block markup, and `Documents::list()` searches it instead of `post_content`. Saving a document writes its copy. Documents saved before the table existed get theirs on the heartbeat, half a second at a time. Each copy records the document's modified date, and search reads the markup of any document whose copy is missing or has another date. Names in mentions and values in property references are copied as they were saved. The addresses of links, buttons, bookmarks, embeds and social icons are copied too, and so is the alternative text of images. Addresses on the site itself (mentions, uploads, links to its own pages) are left out unless they are part of the text, and so are the addresses of images and files wherever they are stored. Every Cortext version goes through the documents once, to repair what an older version saved in between. Deleting the plugin drops the table and leaves the documents.

**Why.** Block names, attributes and classes matched, so "color" found any document with a coloured block. The addresses of uploads would do the same for the site's domain or "wp-content", while an address or a description someone wrote is something they remember. The fallback by date means search is right before, during and after the update, with no moment when it switches over, and a write that skips WordPress's hooks can't leave it stale as long as it changes that date. One that doesn't, like `wp search-replace`, needs `wp cortext search-text rebuild` after it. The heartbeat runs on the desktop app, which has no WP-Cron, and nobody waits for it. A column in `wp_posts` or a post meta would travel with every post WordPress loads.

**Trade-off.** At 50,000 documents of about 4 KB, the copy adds about a fifth to the database and search takes half the time. It still reads every document, so time grows with the workspace. A word index would be faster, but MySQL's only finds the start of words, and SQLite's takes several times more space than the text. The copy only serves searches by people who can edit: the link picker, mentions and public searches use WordPress's own search.

**Revisit when.** Workspaces with more than 100,000 documents are common, or a mention needs to be found by its document's current name.

## 2026-12-23: A two-way relation always updates both sides

**Decision.** Linking or unlinking a row also updates the relation on the other row, even when the person can't edit that row. Only the link changes, and choosing a row still needs access to the collection the relation points to. When the other side allows only one link, a new link replaces the one it had, and the row it pointed to before loses its link too.

**Why.** Both sides are the same link seen from each end. If they were saved separately, one row would show a link that the other doesn't. Asking for edit access to every linked row would also keep people from linking their rows to shared ones, like a team member or a project.

**Trade-off.** A row's links can change without its author changing them. When the other side allows only one, that includes losing the link it had.

**Revisit when.** Per-document access (issue #553) replaces blog roles, or people lose links they wanted to keep.

## 2026-12-22: Each public place sends only what it shows

**Decision.** What a visitor gets depends on the place that shows it. A collection view on a published page sends the rows the view shows, private ones included, with the properties it shows or groups by. What it only filters or sorts by stays on the server. A collection published along with a page that shows it has no address of its own, and stays out of public lists, search and feeds, until someone publishes the collection too (`PublishedOnPages`). Who created or last edited a row comes along only when the view has that column, and the lock flag never does. A published row's own page, which the peek opens too, shows its properties except the ones its collection hides with Customize, and the REST endpoint for documents sends anyone who can't edit the row no more than that: no hidden properties, no author names, no lock, and no properties at all when the row has a password. Relations and rollups leave out draft, pending, scheduled and archived rows wherever visitors read them, as public row lists do, and a view sorted by a relation goes by the related rows its visitors see. The documents endpoint gives visitors a row's relations as those rows (`cortext_hydrated_meta`), not as stored IDs in `meta`. WordPress's own routes follow the same idea: feeds name the site instead of the author, the author isn't a way to filter or sort documents, the users endpoint lists someone only if they published something other than documents, and the media endpoint leaves out files uploaded in Cortext, except the covers of published posts, which come without who uploaded them. A property written into a row's text, or bound to a block in a Query Loop, follows the row's page too: visitors get nothing for one hidden with Customize. For collection views, each view gets a token when its block renders (`PublishedView`), and a rows request sends only that token and the page it wants. The server finds the view again in the document and takes the filters, the order and the properties from it. Without a valid token there are no rows.

**Why.** Publishing a page publishes the collections it shows, and a collection often holds more than its page means to share. The person who builds the view decides what is on it, so the view should also decide what is sent.

**Trade-off.** The public page sends no cookies, so its rows requests can't prove the visitor entered a page's password or can read a draft. The page gives a full token only to a viewer who passes those checks, and the token stands in for them. Unpublishing the document, or changing its password or the view, stops it, but until then a copied request keeps working. Each public read parses the source document's blocks. The token is encrypted, since a view can filter by something it doesn't show. A block in a template, a widget area or a synced pattern isn't in the content of the document being viewed, so its token carries the view, lasts one to two weeks, and shows titles plus the properties that document shows itself. A page kept in a cache for longer needs a refresh to load more rows. A view with a filter the server can't run shows an error, since leaving the filter out would list rows the view hides. Sites that read files from the media endpoint without signing in no longer find Cortext's there, and the users endpoint no longer gives them the authors of documents.

**Revisit when.** A new place shows collection data to visitors. It should send what it shows, not reuse a read that sends more.

## 2026-12-15: A row can hold pages

**Decision.** Pages can sit under a row, through `post_parent`, as they sit under a page. `/page` in a row opened as a full page creates one, like creating a page from the link picker or a collection from a data view block in a row already did. The sidebar doesn't list them: it never lists rows, so it neither opens up to a page under one nor offers to add pages inside a row from Favorites or Recents. The breadcrumb climbs from the page to the row and on to its collection. A row still has no parent.

**Why.** Notion pages and databases often live inside a database row, like meeting notes under a meeting ([#665](https://github.com/Automattic/cortext/issues/665)). Placing them under the row keeps them with it: trash and archive follow `post_parent`.

**Trade-off.** A page under a row is reached from the link in the row, search or the command palette, not the sidebar. In the peek, `/page` opens the new page in the peek, in place of the document, as a new history step, so Back goes back to it.

**Revisit when.** Rows show in the sidebar, or people lose track of pages under rows.

## 2026-12-09: The peek lives in the address

**Decision.** The peek is part of the address: `?page=cortext&p=/<page>&peek=side:<uri>`, or `center:` for a centered peek, where `<uri>` is the document's full-screen address. `src/router/peekSearch.js` reads and writes it. The parameter can repeat, one per peek in the order they stack; only the last one opens. A collection's template opened from its templates list goes over the open peek, and closing it or Back opens the one under it again. Opening and closing a peek add a history step, while switching modes and moving to the previous or next row replace it (only the last peek, when they stack). Navigating to another page drops `peek` unless the side peek is pinned, and the pin itself stays out of the address. On a reload or a link, the peek is rebuilt: it uses the page's table when that table holds the document, then the page itself when it's one of the document's collections, then the document's first collection. A document that's gone, in the Trash or out of reach leaves the page without its peek, back to the one under it if there is one.

**Why.** Reloading closed the peek, Back skipped past it, and there was no way to link to a page with a document open next to it ([#809](https://github.com/Automattic/cortext/issues/809)). With the address as the source of truth, Back, Forward and reloads go through the same transitions as the buttons, including saving the open editor before the peek closes.

**Trade-off.** What the peek held only in memory has to be worked out again from the address: a reload fetches the document to find its collections, and previous and next only come back once the page's table has mounted. A centered peek now closes when you move to another page, like an unpinned side peek. Rows opened from a table write their bare id, since table rows don't carry a slug; a reload rewrites it to `<slug>-<id>`.

## 2026-12-08: Relations sort by their first chip's live title

**Decision.** A Relation sorts by the title of its first chip: the earliest stored target that isn't in the Trash, read live from the target row. The postmeta row query orders by a correlated subquery per row, the same shape as the Created by and Last edited by sorts, so grouping by a Relation uses it too. Rows with no visible target sort last in both directions, and an untitled target sorts by the `#id` label its chip shows. Rollups and Files keep their current sorting.

**Why.** The stored value is a row ID, which means nothing to the reader; the chip title is what they see. Reading the title at query time can't go stale when a target is renamed or trashed, needs no denormalized copy or invalidation hooks, and works on the postmeta path, which every install has, including SQLite in the desktop app and Playground.

**Trade-off.** A request sorted or grouped by a Relation stays on the postmeta path, so its filters don't use the field-value index, and the sort can't use an index. Only the first chip counts: two rows that share it tie, and the row ID decides.

**Revisit when.** The `rows_sort_relation_title` latency in the benchmark summary pulls well away from the other row-page scenarios. The field-value index already stores target IDs, so an index branch could join titles from there without changing the order.

## 2026-11-30: Where a document lives is stored, not derived from its traits

**Decision.** A document's place and its traits are independent. A page lives in the page tree with or without traits; a row lives only in its collections and keeps at least one trait. Rows carry a private `_cortext_outside_tree` meta, exposed read-only as `cortext_in_tree`, and the tree queries filter on it instead of on "has no trait term". A row has no parent while moving documents between the tree and collections is unsupported.

**Why.** Pages need to carry traits without leaving the tree ([#445](https://github.com/Automattic/cortext/issues/445)). A top-level page and a row both have `post_parent = 0`, so once pages can carry traits nothing else tells them apart. Only rows are marked because fewer paths create them, and a missed mark shows a row in the tree instead of hiding a page.

**Trade-off.** Every path that creates a row has to set the mark, and the tree query swaps a taxonomy `NOT EXISTS` for a meta `NOT EXISTS`.

## 2026-11-30: A collection can be a kind of another, and its documents carry both traits

**Decision.** A collection can be a kind of another one: Authors is a kind of People. The link is `cortext_kind_of` post meta on the more specific collection. A document that gets a trait also gets the `crtxt_trait` term of every collection that trait is a kind of, so "every author is a person" is stored on the document instead of worked out when reading it. Where one collection stands for a document, the most specific one wins. There is one link per collection for now; the meta already holds several.

**Why.** Everything that reads memberships matches one exact term: collection tables, relation targets, the field-value index, manual order and the check on property writes. Storing the terms leaves all of that alone and changes only the places that write memberships. Working it out at read time meant changing each of those reads, and manual order had nowhere to go: it lives in `term_order`, one value per document and term, so a document without the People term has no position in the People table.

**Trade-off.** Linking a collection that already has documents has to add the term to each of them, and unlinking leaves it there. Removing Authors from a document, or moving the Authors collection to Trash, leaves its documents as people. The term is written even while the more general collection is archived or in Trash, where it stays hidden like any other retired membership, so bringing that collection back needs no second pass. Adding a document to Authors doesn't check that you can edit People; linking the two collections already required it.

## 2026-11-23: Cortext needs `publish_posts`; properties belong to their collection

**Decision.** Documents and fields still use `capability_type => 'post'`, but their `edit_posts` cap maps to `publish_posts` (`Document::CAPABILITY`); core derives `create_posts` from it. The admin menu and the workspace-level `cortext/v1` routes (lists, favorites, recents, home, import) check the same constant; routes for one document check that document. A field stores its collection in `post_parent` when it's created, and `read_post` / `edit_post` / `delete_post` on a field map to the same check on that collection. A collection's `cortext_fields` list only accepts its own fields. Deleting one side of a relation also needs `edit_post` on the other side's collection, since the pair goes together. Nesting a document under a parent needs `edit_post` on the parent (joining a collection is checked by the traits endpoint and `Document::validate_membership_update()`). Collection terms can't be written outside the plugin (their `assign_terms` maps to `do_not_allow`), and XML-RPC can't create, edit or delete Cortext documents, properties or templates at all (`Compat\XmlRpcGuard`). The parent check runs on REST writes. This supersedes the "shell is gated on `edit_posts`" part of the 2026-04-23 entry below. Sending a document to Trash, restoring it or deleting it for good takes everything inside it along, whoever created it; the permission check runs on the document you act on, since subdocuments and rows follow the access of their parent or collection.

**Why.** Documents are private by default and creating private posts needs `publish_posts`, so Contributors could open Cortext but most of their actions failed. Properties were checked against whoever added them, so an Author couldn't change a property an Editor added to the Author's own collection. The owning collection lives on the field because the `cortext_fields` list is post meta, which wp-admin custom fields and any PHP code can write, so it can't be trusted to decide permissions. REST writes to a document ignore the list; the server keeps it (fields endpoints, import, duplicate).

**Revisit when.** Workspace membership and per-document access (issue #553) replace blog roles; `Document::CAPABILITY` becomes the membership capability then. Revisit the Trash rule when a subdocument can have different access from its parent.

## 2026-05-30: One `crtxt_document` post type for pages, collections, and rows

**Decision.** Pages, collections, and rows are all one post type, `crtxt_document`. A document's role comes from its state: a `cortext_fields` schema makes it a collection (mirrored as a `crtxt_trait` taxonomy term), carrying a collection's `crtxt_trait` term makes it a row, and neither makes it a plain page. (Since 2026-11-30, a trait no longer makes a document a row; see the entry above.) Field definitions stay in `crtxt_field` posts; row values stay in row post meta with the optional `cortext_field_values` sidecar. This replaced registering a dynamic post type per collection.

**Why.** A post type per collection made per-request boot cost grow with the number of collections, paid on every request whether or not a collection was in use. One document type keeps boot flat. It also keeps document bodies in `wp_posts`, which is non-negotiable: that is what gives Cortext the block editor, revisions and autosaves, the REST conventions the shell relies on, search, and post locks. Native taxonomy membership (`crtxt_trait`) turns "which collection is this row in" into a `tax_query` instead of a postmeta scan. Beta data is reseed-able, so there was no migration cost to adopting the cleaner model directly.

**Trade-off.** "Collection" is no longer a stored entity. It is the set of documents that carry a trait term, so code that thinks in collections resolves membership through the taxonomy rather than a post type. Multi-collection membership was possible by design and is now in the UI: a document with several traits shows in several collections. The `cortext_field_values` sidecar for indexed reads stays a separate, still-proving track (see the 2026-05-23 entry).

**Revisit when.** Per-request registration or the taxonomy-membership query becomes a measured bottleneck, or WordPress core ships first-class content types that cover what Cortext gets from this model today.

## 2026-05-29: Document editing stays in the Cortext shell

**Decision.** `crtxt_document` no longer exposes the core wp-admin editing screens. The Cortext menu goes straight to the React shell, and the document post type uses `show_ui => false` while staying available over REST. The inspector also leaves out WordPress's permalink and parent-page panels. Page hierarchy and order stay in the Cortext sidebar, where users already move pages around.

**Why.** Cortext has one editing surface: the shell. The core list table, `post.php`, and generic inspector panels would give users a second, half-compatible way to edit the same documents. They also surface things we do not want here, like slug editing and a parent selector that does not behave well in Cortext.

**Trade-off.** Bulk actions from the core list table are gone for now. When we need them, they should come back as shell features instead of as a fallback to WordPress screens.

## 2026-05-27: Row properties have their own drag and drop

**Decision.** Reordering, hiding and showing a row's properties uses drag-and-drop code of its own instead of sharing the table's row reorder. `src/components/RowProperties.js` owns the `DndContext`, the `DragOverlay` and the hidden-properties target; `src/hooks/useDetailLayoutEditing.js` turns each drop into a `cortext_detail_layout` save; and `src/components/RowDetailView.scss` styles the handle, the dragged row and the empty hidden section.

**Why.** The two do different jobs. The table's reorder is an adapter over DataViews markup that writes the order of the rows ([td-dataviews-row-reorder](tech-debt.md#td-dataviews-row-reorder)). The properties list is Cortext's own markup, writes the collection's detail layout, and also has a `Hidden properties` divider with a drop target for when nothing is hidden. No other surface has a list like it, so a shared primitive would have one user.

**Trade-off.** It's custom code to look after: it measures the dragged row so relation chips wrap the same way in the overlay, keeps stale dnd-kit state off the source row, and blurs the handle after a drop. A change to property spacing, chip wrapping or the overlay has to be checked here, since how the table behaves says nothing about it.

**Revisit when.** Another surface needs the same list of visible and hidden properties, which would justify a small shared primitive, or Gutenberg or DataViews offers a reorderable field list with hidden items and drop zones.

## 2026-05-23: Field values stay in postmeta while the sidecar proves itself

**Decision.** Row field values still live in `wp_postmeta`. Cortext can also maintain a derived `cortext_field_values` table for row `field-*` values. If the host can create the table and the index is enabled, Cortext installs it and schedules a background rebuild/verify. Production reads stay on postmeta until the materialization benchmark shows at least a 10x filter or sort win at 50K rows without unacceptable write cost. The index covers row values only; collection schema, field definitions, column order, options, relation config, and rollup config stay in collection/field posts and postmeta.

**Why.** WordPress REST, the editor, external plugins, and ad-hoc scripts already know how to work with row values in postmeta. The sidecar lets us test indexed filters, sorts, and aggregate reads without making custom table support mandatory. If table creation fails, sync drifts, or a host disables the feature through `cortext_field_values_index_enabled`, Cortext can fall back to the postmeta path.

**Trade-off.** The index adds operational work: schema install, cron rebuild, verification, stale/ready status, hook-based sync, and extra writes. Keeping postmeta as the source of truth also means sidecar-owned storage would need a separate migration later, after the compatibility story is proven.

**Update.** Since [#266](https://github.com/Automattic/cortext/pull/266), supported row reads use the index when it's ready, and fall back to postmeta otherwise.

**Revisit when.** The materialization suite in `wp cortext perf-bench --suite=materialization` shows a 10x+ filter or sort win at 50K rows, or when real row filters/sorts get slow enough that postmeta becomes the bottleneck.

## 2026-04-23: Page URLs are id-based, slug is cosmetic

**Decision.** Page URLs encode the post id as the authoritative identifier: `?page=cortext&p=/<slug>-<id>` (e.g. `?p=/about-us-42`), falling back to `?p=/<id>` when the slug is empty. `src/router/useResolveEntity.js` extracts the trailing digits via `parseIdFromUri` and fetches `GET /wp/v2/crtxt_pages/<id>?context=edit` (now `crtxt_documents`). The slug prefix is cosmetic. When autosave assigns a real slug, `Sidebar` rewrites the URL via `history.replace` so the visible URL reflects the latest title.

**Why.** The previous URL shape followed a pattern other apps use: a hierarchical slug path (`?p=/about-us/team`) resolved by walking one segment at a time through the REST collection endpoint. That works for titled pages but fails in two ways the shell hit in practice:

- Fresh drafts have an empty `post_name`, so the segment walker cannot address them. Creating a new page could not open it.
- Core never regenerates `post_name` from `post_title` after the first committed slug, so renames leave the URL stuck on the original slug (see next entry).

Id-based URLs sidestep both issues. The id is stable from creation, renames cannot break URLs, and cold-path resolution is one round-trip instead of N.

**Trade-off.** URLs lose the "glance and know the page" property of slug paths. For a `public: false` admin workspace this is cosmetic: URLs are not shared externally, and the sidebar carries the hierarchy view. If Cortext ever exposes pages at public URLs, a slug-path resolver can be layered on top; the id remains in the URL as a fallback identifier.

**Revisit when.** Cortext publishes pages at public URLs and wants SEO-friendly paths, or the URL shape becomes user-visible in a context (export, share link, breadcrumb display) where readability matters more than stability.

## 2026-04-23: New pages use `draft` status; slug is generated on first rename

**Decision.** The "New page" action creates a post with `status: 'draft'` and no title. The first autosaved title change promotes status to `private` through `maybePromoteStatus` in `src/hooks/useAutosave.js`. Core runs `wp_unique_post_slug(sanitize_title(title))` on that transition and stores the result as `post_name`.

**Why.** Core regenerates `post_name` from `post_title` only on the transition out of `draft`, `pending`, or `auto-draft`, and only when `post_name` is empty. The previous code created pages as `private` with a placeholder title (`Untitled`), which committed `post_name: 'untitled'` at creation. Since core never regenerates after that point, every page's URL was stuck on `untitled` forever. Deferring slug assignment until there is a real title gets slug generation, uniqueness, and localization for free from core.

`draft` rather than `auto-draft` because `auto-draft` is registered as an internal status and excluded from the REST schema's `status` enum; `POST /wp/v2/crtxt_pages` with `status: 'auto-draft'` returns 400. `draft` has identical slug-regeneration behavior and is REST-valid. `draft` is also not subject to `wp_scheduled_auto_draft_delete`'s 7-day GC, so abandoned blank pages stay until explicitly deleted.

**Trade-off.** Pages already in the database with `post_name: 'untitled'` from before this change keep that slug. Renaming them does not regenerate it because at rename time they are `private`, not `draft`, so the status-gated promotion does not fire. No migration is planned; id-based URLs (previous entry) mean the stale slug no longer breaks navigation.

**Revisit when.** Legacy `untitled`-slugged pages surface in a user-visible context where their slug matters (export, share link, breadcrumb), or product decides to hide abandoned blank drafts from the sidebar.

## 2026-04-23: `crtxt_page` uses core post capabilities

`crtxt_page` is `crtxt_document` since 2026-05-30; the decision still holds.

**Decision.** `crtxt_page` is registered with `capability_type => 'post'` and `map_meta_cap => true`. Caps map to `edit_posts` / `edit_others_posts` / `publish_posts` / etc.

**Why.** The Cortext admin shell is gated on `edit_posts` in `Cortext\Admin\Screen::register_menu` (`includes/Admin/Screen.php`). Aligning the CPT with the same capability set means the shell and the REST endpoints share a single authorization surface, with zero activation-time plumbing. Capability mappings are derived at runtime (not stored in `wp_posts`), so the decision is reversible without a data migration.

**Trade-off.** A future workspace-member role model (e.g. `edit_crtxt_pages`, workspace-scoped sharing) will require:

- An activation hook to grant the new caps to administrator and editor roles.
- A `map_meta_cap` filter to derive meta caps from primitive caps.
- Updating the admin menu cap in `Screen::register_menu`.

None of this requires touching existing post rows.

**Revisit when.** Cortext needs role-based sharing of workspace pages that diverges from WordPress's post-editor permission model, like a "workspace viewer" role that can read but not edit, or per-page ACLs that don't fit the post-author model.
