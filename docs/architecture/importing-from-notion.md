# Importing from Notion

As of #275, Cortext can import content from Notion, provided the right _connection token_.

## Implementation highlights

The client stores the Notion token in `localStorage`, but all request to the Notion API are handled by the server, mediated by `Cortext\Notion\Client`. This mediator understands Notion's response properties `has_more` and [`next_cursor`](https://developers.notion.com/reference/post-search#response-next-cursor-one-of-0) in order to make serial requests until all paginated results have been fetched.

The REST controller, `Cortext\Rest\NotionController`, can be divided in two tasks:

- Discovering available databases in Notion (`/notion/collections`), which consists of querying the Notion API repeatedly for `data_source` objects, and standalone pages (`/notion/pages`), one batch of `page` search results per request, leaving out database rows. The client asks for the next batch until there's none and builds the page tree from each page's `parent_id`.

- Importing a database by [fetching pages of a database](https://developers.notion.com/reference/query-a-data-source) in batches, creating Cortext rows with each new fetched batch. This is achieved using three endpoints (`notion/import/start`, `notion/import/tick`, `notion/import/finish`), explained below.

### Batching architecture

To minimise the complexities of server-side async jobs, **imports are orchestrated by the client**.

Once an import starts, the client calls the `start` endpoint. It will then keep calling the `tick` endpoint until the server signals that there are no more rows to import, at which point the client will call the `finish` endpoint.

Throughout this process, the client doesn't see any actual Notion data. It's merely acting as a scheduler for the server, instructing it to process the import the next batch of rows. In turn, each `tick` response contains a _count_ of rows processed so far, which we can feed into the UI to show progress. All this is encapsulated in `runImport`.

Meanwhile, the server relies on the three endpoints to 1) create, 2) update, then 3) delete a WordPress option — `cortext_notion_import_{$uuid}` — that represents the ongoing import job. This option contains all the necessary data for each new tick to query the Notion API with the right _cursor_ data.

### Page content

A job runs in up to three phases, reported as `phase` in every tick response:

1. **`pages`**, only when importing a page (see below).
2. **`rows`**: each tick imports one page of rows, as described above, from each data source in turn. Every new row id goes into a queue.
3. **`content`**: once the last document exists, ticks fill in the bodies, one document after another. Doing this after everything exists means links between pages and rows can find their target.

A row's content is its Notion block tree. The server fetches it with [Retrieve block children](https://developers.notion.com/reference/get-block-children) (100 blocks per request) and fetches again for every block that has children of its own, except child pages and databases, which are separate documents. A long page can take many requests, and the API allows about 3 per second, so a content tick keeps fetching only for a few seconds (`cortext_notion_content_tick_seconds`, 8 by default) and then returns. The queue and the fetches still pending for the current page live in a second option, `cortext_notion_import_{$uuid}_content`, saved after every row and at the end of every tick, including one that fails. A tick that runs out of time, or that Notion rate-limits, therefore picks up exactly where it stopped. `content_done` counts rows whose content is in.

The client retries a tick that fails with a server error or without an answer, waiting 2, 4, 8, 16 and 32 seconds, and gives up after five failures in a row; rate limits wait for Notion's `Retry-After` as before. A page or block Notion answers with a 403 or 404, for example a row deleted in Notion after the rows came in, is recorded as skipped and the import carries on. Writing a row's content saves its first revision, so the content as imported can always be restored. Only one tick of a job runs at a time: a tick that arrives while another holds the job's lock gets a 429 and tries again shortly, and each row's progress is saved as soon as it's written, so a retry never writes a row twice.

When a page's tree is complete, `Cortext\Notion\BlockConverter` turns it into block markup, and the importer appends that markup after the row's header blocks. The markup has to match what each block's `save()` produces, or the editor shows the block as invalid. Rich text is serialized with the same format nesting the editor uses for that reason. Mentions of other Notion pages, links to them and "link to page" blocks point at the documents those pages were imported as, found by the Notion id the importer stores on every row and collection. A copy of a synced block has no children of its own, so the server fetches the original's content and places it under the copy; if the integration can't see the original, the copy is counted as skipped and the rest of the page still comes across. Blocks with no Cortext counterpart keep their text as a paragraph when they have any, and are counted as skipped.

### What an import skipped

Everything that doesn't come across goes into the job's `skipped` report, a `Cortext\Import\Report`. It groups losses by reason, then by kind (the Notion block or property type), and lists the documents where each happened, so they can be fixed by hand:

| Reason | What | Document listed |
| --- | --- | --- |
| `unsupported_block` | a block with no Cortext counterpart | the document it was in |
| `unreadable` | a page or block Notion answered with a 403 or 404 | the document it was in |
| `link_not_imported` | a mention, link or "link to page" pointing at a page that wasn't imported; it stays a link to Notion | the document it was in |
| `unsupported_property` | a property type Cortext doesn't have yet, like relations and rollups; the property name is kept as a label | the collection |
| `save_failed` | a row or a nested page or collection (kind `document`, its title kept as a label), or a document's content (kind `content`), that couldn't be saved | where it belonged: the collection or the page, or the document itself |
| `image_not_copied` | an icon or cover that couldn't be copied into the media library | the page or collection |

Counts stay exact; each reason lists up to 50 documents. The report has no Notion-specific fields, so other sources and later Notion work add a reason and its wording in `src/components/importReport.js` rather than a new format.

The first time a job is saved stopped, done or with an error, it's added to `Cortext\Import\ReportStore`, an option (`cortext_import_reports`) that keeps the site's last 10 imports. It doesn't wait for `finish`, which deletes the job and which the client may never send. When the client gives up on a job the server still runs (Notion refusing a request, too many failed ticks, a stall), it sends `finish` with its error message, and the job is stopped and reported as an error with what it skipped so far. While a tick still holds the job, even one that died, `finish` answers 429 and the client keeps trying for just over the lock's 60 s, without holding back the error it shows. A tab closed mid-import sends nothing, so that job isn't reported. Tick responses only carry each reason's counts; the documents come from the recent imports. `GET /cortext/v1/imports` returns them with every document resolved into a link for the current user; documents in Trash, archived or not theirs to edit are left out of the list but still counted. The Import screen shows them under Recent imports, so the report is there after closing the pane or reloading.

### Standalone pages

`start` with a `page_id` creates the page's document at the top of the page tree and queues the page for the `pages` phase. For the first page in line, ticks fetch the page itself (for its icon and cover), its whole block tree with the same resumable loop as the content phase, and every database on it (`GET /databases/{id}`, then the schema of each of its data sources). Once all of that is in, the tick creates, in the order they sit on the page:

- a document under the page for each child page, queued for the `pages` phase;
- a collection under the page for each data source of each database, queued for the `rows` phase.

Child pages can only be found by walking a page's blocks, since they can sit inside toggles or columns, and content has to wait until every target exists. So the tick keeps the walked tree in an option of its own, `cortext_notion_import_{$uuid}_blocks_{$document_id}`, and queues the page for the `content` phase, which writes it from there without asking Notion again. The tree marks each child page and database block with what it became, so the content shows a mention of the child page, a collection view of an inline database and a mention of a full-page one. A database the integration can't open, such as a linked view of one elsewhere, keeps its title and is counted.

Rows don't go through this step. A row's content is fetched in the content phase as in a database import, so a child page or database inside a row keeps only its title and is counted as skipped. Rows live outside the page tree and can't have child documents, so where their child pages should go is still open.

Each import makes a new copy. Every page and row stores its Notion id, and links resolve to the newest document with that id, which is the copy being imported. Icons and covers are copied into the media library, since the cover is the featured image and Notion's file links expire after an hour; one that fails to download is counted as skipped. People properties come across as text with the names Notion shares.

## Notes on importing content from Notion

This is a rolling document containing findings and recommendations related to the problem of importing data from Notion to Cortext. It centers on the structure of the external data and our own internal data models (WordPress posts, fields, and meta).

With the introduction of `Cortext\Notion\Importer`, this section becomes increasingly less important, as knowledge is codified in actual code.

Tip: appending `.md` to any of the Notion reference URLs below returns a plain-text version that is easier to read. For example, https://developers.notion.com/reference/retrieve-a-data-source.md

### Data sources and databases

- https://developers.notion.com/reference/retrieve-a-data-source
- https://developers.notion.com/reference/query-a-data-source
- https://developers.notion.com/reference/retrieve-database

Note: Notion's endpoint "supports paginating through up to 10,000 results per query. If a data source contains more matching entries than this limit, pagination will stop at the 10,000th result." ([source](https://developers.notion.com/reference/query-a-data-source#pagination-limit))

```js
dataSourceObjectResponse = {
    object,
    id,
    title array,
    description,
    parent,
    database_parent,
    is_inline,
    in_trash,
    created_time,
    last_edited_time,
    created_by,
    last_edited_by,
    properties,
    icon,
    cover,
    url,
    public_url,
}
```

`id` is a Notion data source id. In the 2026-03-11 API the parent "database" is a container and one database may hold multiple data sources; this importer treats each data source as a standalone Cortext collection. `parent_database_id` is the container's id and is preserved so siblings can be grouped at import time.

### Data source properties

Effectively, a collection's schema. Read the full reference for type-specific objects (e.g. `relation`, `multi_select`, etc.).

- https://developers.notion.com/reference/property-object#data-source-properties

#### A note on property IDs

Notion property IDs are short opaque tokens, not friendly names. Real-world examples: `pQqa`, `D{}j`, `=Ha=`, `>PdC`, `title`. The `title`-type property is conventionally `"title"` in every database; the rest are generated by Notion and stable across renames.

Property IDs may contain characters that need URL-encoding (`>`, `=`, `{`, `}`, `[`, `]`, `@`, `;`, …). The extractor normalises every property ID to its **decoded** form so callers can cross-reference `fields[].id` and `entries[].values` keys without per-site encoding logic.

#### Relations

Relations store **entry IDs**, not resolved objects. The importer resolves them by looking up the target entry in the extracted payload, so there is no need for a separate lookup pass.
