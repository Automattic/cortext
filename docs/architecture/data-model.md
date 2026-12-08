# Data model

These are contributor notes for the current beta. They are not public API documentation.

## Current shape

Cortext stores its main data in WordPress posts and post meta:

-   `crtxt_document` stores every editable record. A document is a page, a collection, or a row depending on its state: a `cortext_fields` schema designates it a collection (which mirrors itself as a `crtxt_trait` term), the `_cortext_outside_tree` meta makes it a row that lives only in its collections, and otherwise it is a page in the tree. A `crtxt_trait` term puts a document in that collection's table, whatever its place.
-   `crtxt_trait` is the taxonomy that wires rows to their collection. Each collection document mirrors itself as a term in this taxonomy (term slug = the collection's post id).
-   `cortext_kind_of` post meta on a collection holds the id of the collection it is a kind of. A document that carries a trait also carries the `crtxt_trait` term of every collection that trait is a kind of.
-   `crtxt_field` stores field definitions.
-   `cortext_sub_items_field` post meta on a collection turns on sub-items. It holds the id of a relation field from the collection to itself that stores each document's parent; the reverse field lists the sub-items. A rows request lists one level only when it asks for one with `parent`; a document then counts as a sub-item only when its parent is listed too, so one whose parent is in Trash shows at the top level.
-   Row values are stored as field-keyed post meta (`field-<id>`) on the row document.
-   A place keeps its text (name or address) in `field-<id>`, like text, and its coordinates as `lat,lon` in `place-coords-<id>`. That key has no `field-` prefix, so code that walks `field-*` keys never mistakes it for a value.
-   A person property keeps site users as one `field-<id>` row per user ID, and people without an account (guests) in `person-guests-<id>`, a JSON list of `{ name, email? }`, with no `field-` prefix for the same reason. Users show first, then guests. Only editors get guests' emails.
-   Date and date and time values are ISO strings (`2026-03-01`, or RFC 3339 in UTC). A value with an end date joins both with a slash (`2026-03-01/2026-06-30`). The start comes first, so sorting the raw string still sorts by start.

This keeps the data inspectable with normal WordPress tools while the product surface can stay focused on knowledge base workflows.

## What can change

Treat post type names, meta keys, REST responses, block attributes, and stored content shapes as internal implementation details until public APIs are documented.

The main thing to preserve is the principle, not the exact current shape: Cortext data should remain WordPress data unless there is a strong reason to leave that path.
