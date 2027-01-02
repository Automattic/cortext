# Data model

How Cortext stores its data today. None of this is a public API yet: post types, meta keys, REST responses and block attributes can still change, so don't build integrations against them. What should hold is the principle: Cortext data stays WordPress data unless there's a strong reason to leave.

## Documents

Everything is one post type, `crtxt_document`. A document's role comes from its state, not from a separate type:

-   A document with a `cortext_fields` schema is a **collection**. It mirrors itself as a term in the `crtxt_trait` taxonomy (term slug = the collection's post id).
-   A document carrying a collection's `crtxt_trait` term **belongs to that collection** and shows in its table, wherever it lives.
-   Where a document lives is stored apart from its traits. A **page** lives in the page tree, where `post_parent` carries the hierarchy. A **row** lives only in its collections: it has `_cortext_outside_tree` meta, no parent, and keeps at least one trait.
-   Every page at the top of the tree has `_cortext_top_level` meta, so the sidebar finds those pages without reading every document. A page that moves under another keeps it, so queries still check the parent. Cortext looks for pages without it each time its version changes.
-   `cortext_kind_of` meta on a collection holds the id of the collection it's a kind of. A document with a trait also carries the `crtxt_trait` term of every collection that trait is a kind of.
-   `cortext_sub_items_field` meta on a collection turns on **sub-items**. It holds the id of a relation property from the collection to itself that stores each document's parent; the reverse property lists the sub-items. `PUT /cortext/v1/collections/<id>/sub-items` turns them on and off: the first time it adds both properties, and off sets `cortext_sub_items_off` and keeps them, so turning on again finds the same hierarchy. The parent property rejects loops either way. A rows request lists every level unless it names one or more parents in `parent` (0 is the top level), and a document then counts as a sub-item only when its parent is listed too, so one whose parent is in Trash shows at the top level, and asking for the sub-items of a parent that isn't listed returns none. A collection keeps one manual order for all its documents, and each level lists in it, so there is no order per level: turn sub-items off and the same order lists everything. The reorder route takes a `parent_id` to change a document's parent and place together. Visitors get `parent` and `child_count`, and can send `parent`, only when the page they read has a table or a list that nests.

One post type, instead of one per collection, keeps the per-request boot cost flat as collections grow. It also keeps every document in `wp_posts`, so the block editor, revisions, REST, search and post locks work without special cases. The [decision log](../decisions.md) has the reasoning.

WordPress writes a whole post on every save, so two saves at almost the same moment could undo each other. For documents, templates and properties, `includes/PostType/UnchangedText.php` leaves the title, text and excerpt out of any save that doesn't change them.

## Properties and values

-   `crtxt_field` posts hold property definitions.
-   A property with `starts_hidden` meta stays out of views, documents and published pages until somebody shows it there. The related property of a relation gets it when "Add related property" is off. It's an ordinary property otherwise, with its values, and filters, formulas and rollups still list it.
-   A document's values live in its post meta, keyed `field-<id>`.
-   A place keeps its text (its name, or its address when it has none) in `field-<id>`, its coordinates as `lat,lon` in `place-coords-<id>` and its address in `place-address-<id>`. Those keys have no `field-` prefix, so code that walks `field-*` keys never mistakes them for values. A new text saved without them clears them.
-   A person property keeps site users as one `field-<id>` row per user id, and people without an account (guests) in `person-guests-<id>`, a JSON list of `{ name, email? }`, again without the `field-` prefix. Users show first, then guests. Only editors get guests' emails.
-   Dates and dates with times are ISO strings (`2026-03-01`, or RFC 3339 in UTC). A value with an end date joins both with a slash (`2026-03-01/2026-06-30`). The start comes first, so sorting the raw string still sorts by start.
-   The `cortext_field_values` table is a derived index of those values, used for filters and sorts that post meta can't do fast. It can be rebuilt from post meta at any time (`wp cortext field-values rebuild`), and Cortext falls back to meta queries while it isn't ready.

## Stable IDs

Post IDs change from one WordPress to another, so documents, properties, templates and attachments also have a UUID in `cortext_uuid` post meta (`Sync\Identity`). A new post gets its own when it is created, a copy never keeps the original's, and a REST save can't change it. Posts from before it existed get one the next time they are saved, or when something asks for it with `Identity::ensure_post_uuid()`, so don't read the meta directly unless a missing value is fine. REST shows it only in the `edit` context.

## Lifecycle

-   **Archived** documents use the `crtxt_archived` post status. `_cortext_archive_meta_status` remembers the status to go back to, and `_cortext_archived_by_parent` / `_cortext_archived_by_collection` mark the documents that followed their parent or collection, so unarchiving the root brings exactly those back.
-   **Trash** is WordPress's own trash, with the same follow-the-parent cascade. A trash, restore or permanent delete too large for one request moves what fits and answers `cortext_more_to_move`, and sending it again goes on (`CascadeBatch`). What's inside goes first and the document itself last, so one left halfway can be asked for again.
-   A row in several collections follows them only when none of them stays live. Collections that are leaving in the same cascade don't count as live.
-   A row that is still live when its last collection is deleted from Trash was never thrown away, so it goes to Trash for its own 30 days. By then it has no collection, so it becomes a page, and restoring it puts it in the sidebar. Its values stay in its post meta, but nothing shows them. If whoever deletes the collection can't delete the row, the row stays live as a page instead.
-   A row can end up living only in a collection that is inside that same row. The two are archived, moved to Trash, restored and deleted together, since neither could be restored before the other.
-   A **frozen** (locked) document has `_cortext_frozen_at` and `_cortext_frozen_by_user` meta.

## Mentions

`crtxt_mention` is a private taxonomy that mirrors the `@` mentions in a document's content: each mentioned document gets a term whose slug is its id, and saving a document syncs its terms. Backlinks and the Graph view's mention links are queries on that taxonomy. `wp cortext backfill-mentions` rebuilds it for content saved before it existed.

## Media

Files added through Cortext get a private `cortext_media` term, so Cortext's media pickers can show them apart from the rest of the library. `wp cortext backfill-media` tags media added before it existed.

## Per-user state

Favorites, recents and the workspace home are user meta: `cortext_favorites`, `cortext_recents` (the last five) and `cortext_workspace_home`.

## Secrets

`Cortext\SecretStore` keeps the secrets for other services, for now only the Notion token. Each one is a user meta of the person who saved it, `cortext_secret_<name>`, encrypted with XChaCha20-Poly1305 through PHP's sodium functions, which WordPress supplies on hosts without the extension. A secret copied to another person or name can't be read.

The key comes from `CORTEXT_SECRET_KEY`, or from the site's `auth` salt when that constant isn't defined. The [desktop app](../desktop-decisions.md) defines it. When the key changes, or the constant is added later, the saved secrets can't be read and Cortext asks for them again.

What this protects, and what it doesn't:

-   A copy of the database alone, like a backup or an export, doesn't reveal the secrets.
-   Anyone who has the database and `wp-config.php`, or can run code on the site, as someone who installs plugins can, is able to read them.
-   When `wp-config.php` has no salts, WordPress keeps them in the database, next to the secrets. There, a copy of the database is enough to read them unless `CORTEXT_SECRET_KEY` is defined.
-   Backups made while Cortext 0.9.0 or earlier was running have the Notion token unencrypted. Creating a new secret in Notion makes the old one useless.

Secrets never go in REST answers, exports or logs. Code that copies data elsewhere has to pick the fields it copies, and `tests/database/test-secrets.php` plants a token and looks for it in each output. Deleting the plugin runs `uninstall.php`, which removes every secret and leaves the documents.
