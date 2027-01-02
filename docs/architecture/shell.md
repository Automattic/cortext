# Shell architecture

Cortext runs as a React app inside wp-admin. The shell is full-screen, but it still uses WordPress authentication, permissions, REST nonces, editor settings, core-data for loading and saving WordPress records, and block assets.

## Server entry

`Cortext\Admin\Screen` registers the Cortext admin page, prints the React mount point, loads the built assets, and adds the full-screen body class. Document editing stays in that shell; Cortext does not expose core's Documents list table or `post.php` editor for `crtxt_document`.

The plugin bootstraps editor settings on the server and exposes them to the client. That lets Cortext mount the block editor without recreating the editor environment from scratch.

## Client shell

The client entry is `src/index.js`. Routing is handled in the React app, while the browser stays on the Cortext wp-admin page.

The shell has one work surface: every routed entity is a `crtxt_document`, rendered through a block editor canvas. Pages are documents without a schema, collections are documents whose body is the locked `cortext/data-view` block, and rows open as documents too (full page) or in a side or center peek (over the collection view they're opened from). The peek is part of the address (`&peek=side:<uri>`), so it survives a reload and Back closes it; see the 2026-12-09 entry in [decisions](../decisions.md).

The sidebar handles page navigation and nesting. Autosave is split between a client debounce and a small server-side revision throttle. When a save drops a Cortext block or more than half of the blocks, the server first keeps the stored content as a revision (`includes/Editor/BlockLossRevision.php`).

A document can be loaded long before it's opened: core-data keeps every record it has read, and never reads it again by itself. So the request that takes the editing lock also sends the fingerprint of the loaded copy (`cortext_fingerprint`, from `includes/PostType/DocumentFingerprint.php`), and the server answers with the whole document when it has changed since. The document stays read-only until then. If it also has changes that weren't saved, the editor asks whether to keep them, and nothing is saved until someone answers. Templates don't take the lock, so they don't have this check.

A document can also change while it's open, for example in another tab of the same person, who holds the lock in both. So each save of an open document says which version it started from of every part it writes (`cortext_seen`, from `includes/PostType/SeenVersion.php`): the title, the text, the cover and each property. The server refuses the save if one of those parts is newer, and the editor asks the same question. Parts the save doesn't write aren't compared, so a rename from the sidebar doesn't stop someone who is typing. A save with no `cortext_seen` goes through as always. That's the case for other apps, imports, templates and values edited from a table while the row isn't open.

## Data fetching: reuse queried records by id

Some surfaces keep running queries, such as `CollectionFieldsProvider`, which fetches the open collection's fields. (The sidebar asks for its tree a branch at a time through `apiFetch`, in `src/components/sidebar/useSidebarTree.js`, then puts the documents in `core-data` and reads them from there. Going through `getEntityRecords` would hold back saves while a branch loads.) When another component needs one of those records by id, it should reuse the query rather than call `useEntityRecord` on its own.

WordPress core-data tracks per-id and queried resolvers as different things ([gutenberg#19153](https://github.com/WordPress/gutenberg/issues/19153)). A per-id read can still hit the network even when the record sits in the queried-data cache, and that duplicate scales with the number of cells the UI renders.

For the open collection's fields, use `useMappedField( recordId )` from `src/components/CollectionFieldsContext.js`: it returns the parsed field from the provider's query, or `null` when the field isn't part of that collection. `useEntityRecord` is still the right call for records outside any running query (rows, media attachments) and for writes.
