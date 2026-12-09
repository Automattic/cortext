# Design decisions

Significant design decisions, newest first. Each entry says why, so you can tell whether the constraints still hold. Entries keep the names of their time; when one was renamed since, the entry says so.

Desktop runtime and packaging decisions live in [desktop decisions](desktop-decisions.md).

## 2026-12-09: The peek lives in the address

**Decision.** The peek is part of the address: `?page=cortext&p=/<page>&peek=side:<uri>`, or `center:` for a centered peek, where `<uri>` is the document's full-screen address. `src/router/peekSearch.js` reads and writes it. The parameter can repeat, one per peek in the order they stack; only the last one opens for now. Opening and closing a peek add a history step, while switching modes and moving to the previous or next row replace it. Navigating to another page drops `peek` unless the side peek is pinned, and the pin itself stays out of the address. On a reload or a link, the peek is rebuilt: it uses the page's table when that table holds the document, then the page itself when it's one of the document's collections, then the document's first collection. A document that's gone, in the Trash or out of reach leaves the page without a peek.

**Why.** Reloading closed the peek, Back skipped past it, and there was no way to link to a page with a document open next to it ([#809](https://github.com/Automattic/cortext/issues/809)). With the address as the source of truth, Back, Forward and reloads go through the same transitions as the buttons, including saving the open editor before the peek closes.

**Trade-off.** What the peek held only in memory has to be worked out again from the address: a reload fetches the document to find its collections, and previous and next only come back once the page's table has mounted. A centered peek now closes when you move to another page, like an unpinned side peek. Rows opened from a table write their bare id, since table rows don't carry a slug; a reload rewrites it to `<slug>-<id>`.

## 2026-12-08: Relations sort by their first chip's live title

**Decision.** A Relation sorts by the title of its first chip: the earliest stored target that isn't in the Trash, read live from the target row. The postmeta row query orders by a correlated subquery per row, the same shape as the Created by and Last edited by sorts, so grouping by a Relation uses it too. Rows with no visible target sort last in both directions, and an untitled target sorts by the `#id` label its chip shows. Rollups and Files keep their current sorting.

**Why.** The stored value is a row ID, which means nothing to the reader; the chip title is what they see. Reading the title at query time can't go stale when a target is renamed or trashed, needs no denormalized copy or invalidation hooks, and works on the postmeta path, which every install has, including SQLite in the desktop app and Playground.

**Trade-off.** A request sorted or grouped by a Relation stays on the postmeta path, so its filters don't use the field-value index, and the sort can't use an index. Only the first chip counts: two rows that share it tie, and the row ID decides.

**Revisit when.** The `rows_sort_relation_title` latency in the benchmark summary pulls well away from the other row-page scenarios. The field-value index already stores target IDs, so an index branch could join titles from there without changing the order.

## 2026-12-08: Cortext is for workspace members, not for everyone who can publish

**Decision.** Using Cortext takes the `cortext_member` capability (`Membership::CAPABILITY`, which `Document::CAPABILITY` now points to). Administrators are members without being added; anyone else is added by an administrator in Settings > Members and stays a member while they can still publish posts. Reading, editing, publishing or deleting a document also needs membership, on top of what the role allows; reading a published one doesn't. Upgrading made every user who could publish posts a member, so nobody lost access.

**Why.** On a blog with several authors, being able to publish on the blog gave access to the whole workspace (issue [#553](https://github.com/Automattic/cortext/issues/553)). Editors could also read every private document through `read_private_posts`. Membership is the first step: the group is chosen by hand, and per-document access builds on it.

**Trade-off.** What a member can do inside Cortext still follows their role (an Author only opens their own documents), which is why `publish_posts` is still needed. Member lists query `capability__in` with `manage_options`, because administrators' membership comes from a filter rather than their stored capabilities.

**Revisit when.** Documents get their own access (#553): then membership stops depending on the role.

## 2026-11-30: Where a document lives is stored, not derived from its traits

**Decision.** A document's place and its traits are independent. A page lives in the page tree with or without traits; a row lives only in its collections and keeps at least one trait. Rows carry a private `_cortext_outside_tree` meta, exposed read-only as `cortext_in_tree`, and the tree queries filter on it instead of on "has no trait term". A row has no parent while moving documents between the tree and collections is unsupported.

**Why.** Pages need to carry traits without leaving the tree ([#445](https://github.com/Automattic/cortext/issues/445)). A top-level page and a row both have `post_parent = 0`, so once pages can carry traits nothing else tells them apart. Only rows are marked because fewer paths create them, and a missed mark shows a row in the tree instead of hiding a page.

**Trade-off.** Every path that creates a row has to set the mark, and the tree query swaps a taxonomy `NOT EXISTS` for a meta `NOT EXISTS`.

## 2026-11-30: A collection can be a kind of another, and its documents carry both traits

**Decision.** A collection can be a kind of another one: Authors is a kind of People. The link is `cortext_kind_of` post meta on the more specific collection. A document that gets a trait also gets the `crtxt_trait` term of every collection that trait is a kind of, so "every author is a person" is stored on the document instead of worked out when reading it. Where one collection stands for a document, the most specific one wins. There is one link per collection for now; the meta already holds several.

**Why.** Everything that reads memberships matches one exact term: collection tables, relation targets, the field-value index, manual order and the check on property writes. Storing the terms leaves all of that alone and changes only the places that write memberships. Working it out at read time meant changing each of those reads, and manual order had nowhere to go: it lives in `term_order`, one value per document and term, so a document without the People term has no position in the People table.

**Trade-off.** Linking a collection that already has documents has to add the term to each of them, and unlinking leaves it there. Removing Authors from a document, or moving the Authors collection to Trash, leaves its documents as people. The term is written even while the more general collection is archived or in Trash, where it stays hidden like any other retired membership, so bringing that collection back needs no second pass. Adding a document to Authors doesn't check that you can edit People; linking the two collections already required it.

## 2026-11-23: Cortext needs `publish_posts`; properties belong to their collection

**Decision.** Documents and fields still use `capability_type => 'post'`, but their `edit_posts` cap maps to `Document::CAPABILITY` (`publish_posts` then, membership since 2026-12-08); core derives `create_posts` from it. The admin menu and the workspace-level `cortext/v1` routes (lists, favorites, recents, home, import) check the same constant; routes for one document check that document. A field stores its collection in `post_parent` when it's created, and `read_post` / `edit_post` / `delete_post` on a field map to the same check on that collection. A collection's `cortext_fields` list only accepts its own fields. Deleting one side of a relation also needs `edit_post` on the other side's collection, since the pair goes together. Nesting a document under a parent needs `edit_post` on the parent (joining a collection is checked by the traits endpoint and `Document::validate_membership_update()`). Collection terms can't be written outside the plugin (their `assign_terms` maps to `do_not_allow`), and XML-RPC can't create, edit or delete Cortext documents and properties at all (`Compat\XmlRpcGuard`), so these checks only need to run on REST. This supersedes the "shell is gated on `edit_posts`" part of the 2026-04-23 entry below. Sending a document to Trash, restoring it or deleting it for good takes everything inside it along, whoever created it; the permission check runs on the document you act on, since subdocuments and rows follow the access of their parent or collection.

**Why.** Documents are private by default and creating private posts needs `publish_posts`, so Contributors could open Cortext but most of their actions failed. Properties were checked against whoever added them, so an Author couldn't change a property an Editor added to the Author's own collection. The owning collection lives on the field because the `cortext_fields` list is post meta, which XML-RPC custom fields and any PHP code can write, so it can't be trusted to decide permissions. REST writes to a document ignore the list; the server keeps it (fields endpoints, import, duplicate).

**Revisit when.** Per-document access (issue #553) replaces blog roles; `Document::CAPABILITY` became the membership capability on 2026-12-08. Revisit the Trash rule when a subdocument can have different access from its parent.

## 2026-05-30: One `crtxt_document` post type for pages, collections, and rows

**Decision.** Pages, collections, and rows are all one post type, `crtxt_document`. A document's role comes from its state: a `cortext_fields` schema makes it a collection (mirrored as a `crtxt_trait` taxonomy term), carrying a collection's `crtxt_trait` term makes it a row, and neither makes it a plain page. (Since 2026-11-30, a trait no longer makes a document a row; see the entry above.) Field definitions stay in `crtxt_field` posts; row values stay in row post meta with the optional `cortext_field_values` sidecar. This replaced registering a dynamic post type per collection.

**Why.** A post type per collection made per-request boot cost grow with the number of collections, paid on every request whether or not a collection was in use. One document type keeps boot flat. It also keeps document bodies in `wp_posts`, which is non-negotiable: that is what gives Cortext the block editor, revisions and autosaves, the REST conventions the shell relies on, search, and post locks. Native taxonomy membership (`crtxt_trait`) turns "which collection is this row in" into a `tax_query` instead of a postmeta scan. Beta data is reseed-able, so there was no migration cost to adopting the cleaner model directly.

**Trade-off.** "Collection" is no longer a stored entity. It is the set of documents that carry a trait term, so code that thinks in collections resolves membership through the taxonomy rather than a post type. Multi-collection membership was possible by design and is now in the UI: a document with several traits shows in several collections. The `cortext_field_values` sidecar for indexed reads stays a separate, still-proving track (see the 2026-05-23 entry).

**Revisit when.** Per-request registration or the taxonomy-membership query becomes a measured bottleneck, or WordPress core ships first-class content types that cover what Cortext gets from this model today.

## 2026-05-29: Document editing stays in the Cortext shell

**Decision.** `crtxt_document` no longer exposes the core wp-admin editing screens. The Cortext menu goes straight to the React shell, and the document post type uses `show_ui => false` while staying available over REST. The inspector also leaves out WordPress's permalink and parent-page panels. Page hierarchy and order stay in the Cortext sidebar, where users already move pages around.

**Why.** Cortext has one editing surface: the shell. The core list table, `post.php`, and generic inspector panels would give users a second, half-compatible way to edit the same documents. They also surface things we do not want here, like slug editing and a parent selector that does not behave well in Cortext.

**Trade-off.** Bulk actions from the core list table are gone for now. When we need them, they should come back as shell features instead of as a fallback to WordPress screens.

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
