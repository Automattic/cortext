# Data model

How Cortext stores its data today. None of this is a public API yet: post types, meta keys, REST responses and block attributes can still change, so don't build integrations against them. What should hold is the principle: Cortext data stays WordPress data unless there's a strong reason to leave.

## Documents

Everything is one post type, `crtxt_document`. A document's role comes from its state, not from a separate type:

-   A document with a `cortext_fields` schema is a **collection**. It mirrors itself as a term in the `crtxt_trait` taxonomy (term slug = the collection's post id).
-   A document carrying a collection's `crtxt_trait` term **belongs to that collection** and shows in its table, wherever it lives.
-   Where a document lives is stored apart from its traits. A **page** lives in the page tree, where `post_parent` carries the hierarchy. A **row** lives only in its collections: it has `_cortext_outside_tree` meta, no parent, and keeps at least one trait.
-   `cortext_kind_of` meta on a collection holds the id of the collection it's a kind of. A document with a trait also carries the `crtxt_trait` term of every collection that trait is a kind of.

One post type, instead of one per collection, keeps the per-request boot cost flat as collections grow. It also keeps every document in `wp_posts`, so the block editor, revisions, REST, search and post locks work without special cases. The [decision log](../decisions.md) has the reasoning.

## Properties and values

-   `crtxt_field` posts hold property definitions.
-   A document's values live in its post meta, keyed `field-<id>`.
-   A place keeps its text (name or address) in `field-<id>` and its coordinates as `lat,lon` in `place-coords-<id>`. That key has no `field-` prefix, so code that walks `field-*` keys never mistakes it for a value.
-   A person property keeps site users as one `field-<id>` row per user id, and people without an account (guests) in `person-guests-<id>`, a JSON list of `{ name, email? }`, again without the `field-` prefix. Users show first, then guests. Only editors get guests' emails.
-   Dates and dates with times are ISO strings (`2026-03-01`, or RFC 3339 in UTC). A value with an end date joins both with a slash (`2026-03-01/2026-06-30`). The start comes first, so sorting the raw string still sorts by start.
-   The `cortext_field_values` table is a derived index of those values, used for filters and sorts that post meta can't do fast. It can be rebuilt from post meta at any time (`wp cortext field-values rebuild`), and Cortext falls back to meta queries while it isn't ready.

## Lifecycle

-   **Archived** documents use the `crtxt_archived` post status. `_cortext_archive_meta_status` remembers the status to go back to, and `_cortext_archived_by_parent` / `_cortext_archived_by_collection` mark the documents that followed their parent or collection, so unarchiving the root brings exactly those back.
-   **Trash** is WordPress's own trash, with the same follow-the-parent cascade. A collection with thousands of rows takes longer than a request may, so trashing, restoring and deleting for good work for a few seconds and answer with a `cortext_more_to_move` error until everything has moved; the app sends the same request again (`moveInParts`). What's inside goes first, so a cascade cut short leaves the document where it was and can be asked for again. See `CascadeBatch`.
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
