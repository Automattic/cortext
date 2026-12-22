# Importing from Secure Custom Fields

Cortext imports post types that have [Secure Custom Fields](https://wordpress.org/plugins/secure-custom-fields/) (SCF) field groups on the same site. Each post type becomes a collection, its fields and taxonomies become properties, and each post becomes a document in it. SCF stays the source: importing again updates the documents and takes out the ones whose post is gone. The import never writes to the source posts. This page covers how it works on the server and the client.

## Implementation highlights

`Cortext\SCF\Source` reads from SCF: whether it's active, the fields of a post type (`acf_get_field_groups( [ 'post_type' => … ] )`), each field's raw value (`get_field( $name, $post_id, false )`) and the terms of a post. Tests swap it for `FakeSCFSource`. `Cortext\SCF\Importer` maps fields to properties and writes the documents. `Cortext\Rest\SCFController` exposes:

- `GET /cortext/v1/scf/sources`: whether SCF is active, and the post types with fields the user can import, each with its post count and the collection an earlier import made (`document_id`).
- `POST /cortext/v1/scf/import/start`, `…/{job_id}/tick` and `…/{job_id}/finish`: the same client-driven job as a Notion import (see [batching architecture](importing-from-notion.md#batching-architecture)), run through `Cortext\Import\JobRunner` and `runImport`. The job lives in the `cortext_scf_import_{$uuid}` option.

Importing needs `edit_posts`, and for each post type the `edit_others_posts` and `read_private_posts` capabilities of that post type, because drafts and private posts of other people come in too.

The Import screen shows the Secure Custom Fields card only while SCF is active. Its picker lists the post types with their post counts. The ones picked together import as one job, so relations between them come along.

## Phases

1. **`start`** first checks every collection an earlier import made: it doesn't start when one is archived or locked, or when the user can't edit it, with the same messages as a Notion import. Then it makes or updates a collection for each post type, named after the post type with its singular name, and creates the properties. Then it creates relations between the post types picked together and starts a new run of each collection in the shared `Cortext\Sync\RunLedger`.
2. **`rows`**: each tick reads the next 25 posts of each post type in turn, oldest first. It reads from the last post ID it saw instead of from a position, so a post deleted partway doesn't make the next one get skipped. The job keeps that ID and the counts instead of the list of posts, plus each document's links for the next phase (see [`td-scf-links-in-job`](../tech-debt.md#td-scf-links-in-job)). Once a post type is done, the ledger takes out the documents this run didn't see: to Trash, or only out of this collection when the document also belongs to another one. Archived and locked documents stay.
3. **`relations`** fills in each document's relation properties once every document exists.

A tick stops the job with an error when one of its collections was archived or moved to Trash in the meantime, the same way a Notion import stops.

## Mapping

Each collection, property and document records where it came from with `Cortext\Import\Origin`: `scf` as its source and the id shown in parentheses below. The source doesn't name the site, since an import only reads the site it runs on.

| SCF | Cortext |
| --- | --- |
| Post type with field groups | Collection (`post_type:<name>`) |
| Field | Property (`field:<key>`, with SCF's stable `field_…` key) |
| Taxonomy of the post type | Multi-select with the term names (`taxonomy:<name>`) |
| Post | Document (`post:<ID>`). Its content goes in as its body as it is, after the header blocks: classic HTML and blocks Cortext doesn't have aren't converted or reported. The featured image becomes the cover. Its author and creation date come along, and its last edit becomes the document's Last edited |
| `publish`, `private` post | `private` document |
| `draft`, `pending`, `future` post | `draft` document, with the post's date |

Field types:

| SCF field | Cortext property | Note |
| --- | --- | --- |
| text, textarea, wysiwyg | text | wysiwyg loses its formatting |
| time_picker, color_picker | text | |
| user | text | the user's name |
| number, range | number | |
| email | email | |
| url, oembed, link | url | link loses its title |
| select, radio, button_group | select | `choices` become the options; a select with `multiple` becomes a multi-select |
| checkbox, taxonomy | multi-select | |
| true_false | checkbox | |
| date_picker | date | `Ymd` to ISO |
| date_time_picker | date and time | site time to UTC |
| image, file, gallery | files | the same attachments, nothing is copied |
| google_map | place | address and coordinates |
| post_object, relationship | relation | only to one post type, picked in the same import; a two-way SCF relationship pairs with its field on the other side. A field group shown on several post types gives each collection a relation of its own |
| group | one property per subfield | named "Group / Subfield" |

The field's instructions become the property's description.

## What's left out

Presentational fields and passwords (message, tab, accordion, separator, password, icon_picker, output) are left out without a note. Everything else that can't come in goes into the job's `skipped` report, the same `Cortext\Import\Report` a Notion import uses:

| Reason | What |
| --- | --- |
| `unsupported_property` | a field type with no Cortext property, like repeater, flexible_content or page_link |
| `property_not_imported` (cause `relation_target_not_imported`) | a relation field whose post type wasn't picked in the same import |
| `property_not_imported` (cause `relation_target_unsupported`) | a relation field that can point at several post types, or any |
| `save_failed` | a document or relation that couldn't be saved |

Field groups on options pages, users, terms, comments or blocks aren't read. Neither are field groups whose location rules need more than the post type, like a page template or a term: SCF only returns the groups that apply to every post of the type (see [`td-scf-partial-field-groups`](../tech-debt.md#td-scf-partial-field-groups)).

## Importing again

Importing a post type again finds its collection, properties and documents by their `Origin` ids. It adds properties for new fields, adds documents for new posts and updates the ones whose post changed. A hash of what it wrote (`_cortext_source_row_hash`) tells whether a document needs writing again. Documents whose post is gone are taken out as described above. The summary says what changed, ending in "Updated from Secure Custom Fields".
