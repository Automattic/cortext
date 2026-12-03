# Importing from Notion

As of #275, Cortext can import content from Notion, provided the right _connection token_.

## Implementation highlights

The server keeps each user's Notion token in user meta, through `Cortext\Notion\Connection`, and never sends it back to the browser. All requests to the Notion API are handled by the server, mediated by `Cortext\Notion\Client`. This mediator understands Notion's response properties `has_more` and [`next_cursor`](https://developers.notion.com/reference/post-search#response-next-cursor-one-of-0) in order to make serial requests until all paginated results have been fetched.

The REST controller, `Cortext\Rest\NotionController`, can be divided in two tasks:

- Discovering available databases in Notion (`/notion/collections`), which consists of querying the Notion API repeatedly for `data_source` objects, and standalone pages (`/notion/pages`), one batch of `page` search results per request, leaving out database rows. The client asks for the next batch until there's none, and the Import screen adds each batch to its tree as it comes. The tree shows both: pages under their `parent_id`, and each collection under the page its database sits on (`parent_id`, from the data source's `database_parent`). Picking a page brings everything inside it, so what it holds can't be picked on its own. A page or collection Notion keeps inside a block, like a column, a toggle or a synced block, has the block as its parent in the search results, so the server walks up with [Retrieve a block](https://developers.notion.com/reference/retrieve-a-block), one request per block, to the page that holds it. Only those items cost requests. Each block's parent is saved as soon as it's read, per user, until ten minutes after the last one (the `cortext_notion_block_parents_{$user_id}` transient), so items that share a column or a toggle don't ask again, and changing or removing the token drops them. When the integration can't read a block (403 or 404), the item shows at the top, and the next list asks again, since sharing the block's page makes it readable. Any other error fails the request, and the client tries it again the way it tries a tick again, picking up from the blocks it already read, even when the request ran out of time. A collection also lists the data sources its relations point to (`relation_targets`), so the screen can suggest picking them together. Each picked page imports in a job of its own, after the jobs picked before it finish, so they don't compete for Notion's rate limit; relations form within a job or with a collection that exists by the time the linking one imports, so the screen warns only about links that wouldn't: to a collection that isn't imported, or, for a one-way relation, to one that comes in with a later job. A two-way relation forms from the target's own import too. Every item an earlier import brought in carries the document importing it again would update (`document_id`, `document_slug`), found for the whole batch in one query by `Importer::find_imported`.

- Importing a database by [fetching pages of a database](https://developers.notion.com/reference/query-a-data-source) in batches, creating Cortext rows with each new fetched batch. This is achieved using three endpoints (`notion/import/start`, `notion/import/tick`, `notion/import/finish`), explained below.

### Batching architecture

To minimise the complexities of server-side async jobs, **imports are orchestrated by the client**.

Once an import starts, the client calls the `start` endpoint, with a page or with every collection picked on the Import screen. Collections picked together import as one job, so properties that point from one to another can find their target. `start` reads every schema, and checks that every collection an earlier import made can be updated, before writing anything. Then it creates a collection for each data source, or updates the earlier one, each with its own import run (see [Importing again](#importing-again)); if one fails to save, the ones this `start` created are removed, and the ones it updated stay. When Notion rate-limits `start`, which happens before anything is written, the client tries it again after the wait Notion asks for. It will then keep calling the `tick` endpoint until the server signals that there are no more rows to import, at which point the client will call the `finish` endpoint.

Throughout this process, the client doesn't see any actual Notion data. It's merely acting as a scheduler for the server, instructing it to process the import the next batch of rows. In turn, each `tick` response contains a _count_ of rows processed so far, which we can feed into the UI to show progress. For picked collections, `collections` repeats the counts for each one, along with what its documents left out and the collection it made, which the Import screen's tree opens. All this is encapsulated in `runImport`.

Meanwhile, the server relies on the three endpoints to 1) create, 2) update, then 3) delete a WordPress option — `cortext_notion_import_{$uuid}` — that represents the ongoing import job. This option contains all the necessary data for each new tick to query the Notion API with the right _cursor_ data.

### Page content

A job runs in up to six phases, reported as `phase` in every tick response:

1. **`pages`**, only when importing a page (see below).
2. **`properties`**, only when a collection has relations, rollups or formulas; see [Relations](#relations), [Formulas](#formulas) and [Rollups](#rollups) below.
3. **`views`**, only when a collection belongs to a Notion database; see [Views](#views) below.
4. **`rows`**: each tick imports one page of rows, as described above, from each data source in turn. Every new row id goes into a queue.
5. **`relations`**, only when rows link to other rows.
6. **`content`**: once the last document exists, ticks fill in the bodies, one document after another. Doing this after everything exists means links between pages and rows can find their target.

A row's content is its Notion block tree. The server fetches it with [Retrieve block children](https://developers.notion.com/reference/get-block-children) (100 blocks per request) and fetches again for every block that has children of its own, except child pages and databases, which are separate documents. A long page can take many requests, and the API allows about 3 per second, so a content tick keeps fetching only for a few seconds (`cortext_notion_content_tick_seconds`, 8 by default) and then returns. The queue and the fetches still pending for the current page live in a second option, `cortext_notion_import_{$uuid}_content`, saved after every row and at the end of every tick, including one that fails. A tick that runs out of time, or that Notion rate-limits, therefore picks up exactly where it stopped. `content_done` counts rows whose content is in.

The client retries a tick that fails with a server error or without an answer, waiting 2, 4, 8, 16 and 32 seconds, and gives up after five failures in a row; rate limits wait for Notion's `Retry-After` as before. A page or block Notion answers with a 403 or 404, for example a row deleted in Notion after the rows came in, is recorded as skipped and the import carries on. Writing a row's content saves its first revision, so the content as imported can always be restored. Only one tick of a job runs at a time: a tick that arrives while another holds the job's lock gets a 429 and tries again shortly, and each row's progress is saved as soon as it's written, so a retry never writes a row twice.

When a page's tree is complete, `Cortext\Notion\BlockConverter` turns it into block markup, and the importer appends that markup after the row's header blocks. The markup has to match what each block's `save()` produces, or the editor shows the block as invalid. Rich text is serialized with the same format nesting the editor uses for that reason. Mentions of other Notion pages, links to them and "link to page" blocks point at the documents those pages were imported as, found by the Notion id the importer stores on every row and collection. A copy of a synced block has no children of its own, so the server fetches the original's content and places it under the copy; if the integration can't see the original, the copy is counted as skipped and the rest of the page still comes across. Callouts become `cortext/callout` blocks with their text and children inside, and their one color maps to the callout palette: `red` to the `red` text color, `red_background` to the `red-tint` background, and `default` to no color. Blocks with no Cortext counterpart keep their text as a paragraph when they have any, and are counted as skipped.

### What an import skipped

Everything that doesn't come across goes into the job's `skipped` report, a `Cortext\Import\Report`. It groups losses by reason, then by kind (the Notion block or property type), and lists the documents where each happened, so they can be fixed by hand:

| Reason | What | Document listed |
| --- | --- | --- |
| `unsupported_block` | a block with no Cortext counterpart | the document it was in |
| `unreadable` | a page or block Notion answered with a 403 or 404 | the document it was in |
| `link_not_imported` | a mention, link or "link to page" pointing at a page that wasn't imported; it stays a link to Notion | the document it was in |
| `unsupported_property` | a property type Cortext doesn't have yet, like verification, or a relation or rollup the import couldn't create (see [Relations](#relations) and [Rollups](#rollups)); the property name is kept as a label | the collection |
| `save_failed` | a row or a nested page or collection (kind `document`, its title kept as a label), or a document's content (kind `content`), that couldn't be saved | where it belonged: the collection or the page, or the document itself |
| `file_not_copied` | an icon, cover or file in the content (kind `icon`, `cover` or the block type), or a file in a files property (kind `files`, the property name kept as a label), that couldn't be copied into the media library; a callout's icon counts as `icon` | the document it belongs to |

Counts stay exact; each reason lists up to 50 documents. The report has no Notion-specific fields, so other sources and later Notion work add a reason and its wording in `src/components/importReport.js` rather than a new format.

The first time a job is saved stopped, done or with an error, it's added to `Cortext\Import\ReportStore`, an option (`cortext_import_reports`) that keeps the site's last 10 imports. It doesn't wait for `finish`, which deletes the job and which the client may never send. When the client gives up on a job the server still runs (Notion refusing a request, too many failed ticks, a stall), it sends `finish` with its error message, and the job is stopped and reported as an error with what it skipped so far. While a tick still holds the job, even one that died, `finish` answers 429 and the client keeps trying for just over the lock's 60 s, without holding back the error it shows. A tab closed mid-import sends nothing, so that job isn't reported. Tick responses only carry each reason's counts; the documents come from the recent imports. `GET /cortext/v1/imports` returns them with every document resolved into a link for the current user; documents in Trash, archived or not theirs to edit are left out of the list but still counted. The Import screen lists them under Imports, so the report is there after closing the pane or reloading.

Imports also shows the imports started on the screen, whatever their source. `useImportActivity` keeps them: a flow calls `track( key, { title, kind, source } )` when it starts one, or adds `status: 'queued'` when it has to wait for the imports before it, and `update( key, changes )` with its progress (`status`, `phase`, `processed`, `contentDone`, `contentTotal`, `retryAfter`, `message`, and `job_id` once there is one). The Notion flow runs its imports one after another, so they don't compete for Notion's rate limit. While one runs, the list shows its progress, and leaving the page while one runs or waits asks first, since closing the tab stops it. Once the recent imports have its `job_id`, it shows as that entry, open on what it couldn't bring across, with the notes the flow passes as `noteLines`. Another source, like a Notion export, uses the same hook and the same report, so its imports land in the same list.

### Standalone pages

`start` with a `page_id` creates the page's document at the top of the page tree and queues the page for the `pages` phase. For the first page in line, ticks fetch the page itself (for its icon and cover), its whole block tree with the same resumable loop as the content phase, and every database on it (`GET /databases/{id}`, then the schema of each of its data sources). Once all of that is in, the tick creates, in the order they sit on the page:

- a document under the page for each child page, queued for the `pages` phase;
- a collection under the page for each data source of each database, queued for the `rows` phase.

Child pages can only be found by walking a page's blocks, since they can sit inside toggles or columns, and content has to wait until every target exists. So the tick keeps the walked tree in an option of its own, `cortext_notion_import_{$uuid}_blocks_{$document_id}`, and queues the page for the `content` phase, which writes it from there without asking Notion again. The tree marks each child page and database block with what it became, so the content shows a mention of the child page, a collection view of an inline database and a mention of a full-page one. A database the integration can't open, such as a linked view of one elsewhere, keeps its title and is counted.

Rows don't go through this step. A row's content is fetched in the content phase as in a database import, so a child page or database inside a row keeps only its title and is counted as skipped. Rows live outside the page tree and can't have child documents, so where their child pages should go is still open.

Every page and row stores its Notion id, and links resolve to the newest document with that id. Importing a page again updates its tree, as described in "Importing again" below. Icons, covers and files are copied into the media library, as described below. People properties come across as text with the names Notion shares. Place properties come across as places: the place's name (or its address, or its coordinates when it has neither) and its coordinates.

### Images and files

Notion serves uploaded files from addresses that stop working about an hour after the API returns them, so the import copies them into the media library and points the content at the copies. That covers image, video, audio, file and PDF blocks, the icon and cover of every page, row and collection, and the icon of every callout. Icons and covers hosted elsewhere are copied too, since the cover is the featured image and a callout can only show an image from the media library; other files hosted elsewhere, embeds and bookmarks keep their address. A workspace's custom emoji is an image too and is copied the same way. Emoji icons are stored as they are, and icons from Notion's own set have no file to copy, so they're left out and counted as `icon`. `Cortext\Notion\MediaLibrary` downloads each file with a 15 second limit (`cortext_notion_media_timeout_seconds`) and up to the site's upload size limit, attaches it to its document, which also marks it as Cortext media, and only makes new copies for users who can upload files.

A block's files are copied as soon as its page's tree is complete: in the pages phase for a page, whose tree then waits for the content phase, and in the content phase for a row. They go one at a time under the tick's time budget, and each copy is marked on its block (`cortext_attachment`), which is what the converter reads. The tick saves which file it's about to download before it starts. A tick that finds that mark follows one that died in the middle of the download: it takes the copy if there is one and counts the file as not copied otherwise, so a file PHP can't handle doesn't stall the import.

A row's icon and cover arrive with the row, long before the content phase reaches a late one. An emoji icon is stored right away; for anything else the rows phase only notes the row, and the content phase fetches the page again with [Retrieve a page](https://developers.notion.com/reference/retrieve-a-page) for a fresh address before copying. A collection imported on its own takes the icon and cover of the database that holds it, fetched with [Retrieve a database](https://developers.notion.com/reference/retrieve-a-database) when the import starts and copied on the first tick, the way a collection nested in a page gets them.

A block file that can't be copied (an expired address, a type or size the site doesn't accept, a download that runs out of time, or a user who can't upload files) is counted as `media` in the job's `skipped` map and keeps its Notion address; an icon or cover is counted as `icon` or `cover`, and so is a callout's icon.

Notion gives hosted files no id, only an address whose signature changes with every fetch. Each attachment stores that address without its query string in `cortext_notion_file` (the whole address for a file hosted elsewhere, whose query can tell one image from another), and a file already in the media library under the same key is reused instead of downloaded, so importing again doesn't duplicate media.

A files property becomes a files property in Cortext, which holds attachments, so every file in it is copied, hosted elsewhere or not. The rows phase looks each file up by its key; when all of a row's files are in the media library already, which includes an empty value, it writes the value right away, in Notion's order. Otherwise it notes the value in the content state (`files`), and the content phase, before the documents in its queue, fetches the row's page again for fresh addresses, one request for all of the row's files properties, and copies the missing files one at a time under the same time budget and the same mark against a download that took its tick down. The value then holds the files that were copied; one that couldn't be is counted as `files` with the property's name. A row whose page Notion no longer answers for keeps the files it has. Importing again follows Notion: files removed there leave the value, and a row Notion doesn't report as edited still gets its files, and counts as updated when they change, without its content being fetched again.

Not covered: files larger than one request can bring.

### Relations

Relations are created in the `properties` phase, once every collection of the job exists: right after `start` for picked collections, and after the `pages` phase for a page, whose databases only exist by then. The phase reads the schemas kept in the content state since the collections were created, and creates the pairs through the same fields endpoint the editor uses, so pairing works as it does in Cortext. A Notion relation becomes a Cortext pair: a two-way relation keeps both of its Notion names, and a one-way relation gets a reverse property on its target, named after the source collection, since Cortext relations always have two sides. A relation to a data source outside the job pairs with the collection an earlier import made of it, the newest copy that isn't in Trash (`Importer::find_collection`), so picking Tasks and Projects separately, or importing Tasks after Projects, keeps the link. The other side of a two-way relation then takes its Notion name and allows several links, since the target's schema isn't in the job; a rollup through the pair reads that collection's properties. The relation isn't created when there's no such collection, when it's archived, locked or can't be edited, when it already holds the other side of the pair (paired with another copy of this collection), or when another import started it and hasn't brought its rows in yet (that job hasn't reached its `relations` or `content` phase). A relation that isn't created is noted: the job's `notes` say which data source it pointed to, for the import's entry under Imports, and the report lists it with the properties left out (`unsupported_property`), for the recent imports. Importing either side again picks the link up once the collection can follow Notion or its rows are in (for a one-way relation, the side that has the property, since the other side's schema doesn't list it). An import left unfinished, like one whose tab was closed, keeps counting as bringing its rows in until its collection is imported again. A collection paired with another copy stays so until that copy is deleted for good, which takes its side of the pair along. `create_collection` doesn't report these types itself (`Importer::PROPERTIES_PHASE_TYPES`), since the phase may still create them. The phase also puts each collection's properties back in Notion's order, since these came last.

Rows store relation values as Notion page ids, and the target row may not exist yet, so `rows` ticks keep each row's links in the content state (`links`) instead of writing them. The `relations` phase then resolves the page ids to rows of the target collection, by the Notion page id on each row, and writes them with `Relations::sync_relation_value`, which fills in the reverse side. Links already as Notion has them aren't written again, and a row whose only change in Notion is its links counts as updated. A row in Trash can't be linked to, so it's left out of the list rather than failing the row's other links. Writing a link fills in the other side too, so links into a collection that's in Trash, archived, locked or can't be edited aren't written; they stay as they are until it can follow Notion again. When both sides of a pair came from Notion and both collections are in the job, only the side created first is written; when the other collection isn't in the run (its `_cortext_sync_current_run` is another), this side is written either way, since a two-way Notion relation holds the same links on both sides. A row lists at most 25 links per relation; when Notion says there are more, the phase pages through [Retrieve a page property item](https://developers.notion.com/reference/retrieve-a-page-property) first. Writing links shares the time budget with those requests, and a link that can't be written is counted as `relation`. When an import updates a collection, a row imported before writes its links again even when Notion has none left, so links Notion dropped go away, and the collection keeps the order its properties have in Cortext instead of taking Notion's; what the phase adds goes at the end.

### Importing again

Importing a database that was imported before updates what's there instead of making a copy. When it was imported more than once, for example inside a page imported twice, the newest copy is the one updated, the same one links point to. Everything is matched by its Notion id: the collection by data source id (`cortext_notion_data_source_id`), a property by property id (`cortext_notion_property_id` on the field) and a row by page id (`cortext_notion_page_id`). Properties and rows added in Cortext have no Notion id, so an import never touches them.

What came from Notion follows Notion:

- A property Notion gained becomes a new field after the existing ones. Select options Notion gained are added and the ones it has take its color; options are matched by their text, which is what rows store, so an option renamed in Notion comes in as a new one. A field keeps the name and type it has in Cortext, and a property deleted in Notion keeps its field and values. A property deleted in Cortext comes back on the next import with its values, since nothing tells it apart from one Notion just gained; importing again is also how to get one back after deleting it by mistake.
- A row's title and Notion values are written again on every import, and a value emptied in Notion is cleared. Formulas and rollups change without the row being edited, so there's no edit time to go by. The import counts a row as updated only when something changed. A place's coordinates follow Notion too; a property made a Place in Cortext keeps the coordinates looked up for its text until that text changes in Notion.
- A row's body is fetched only when Notion's `last_edited_time` differs from the one its body was fetched at, and replaced only when the converted markup differs from what the last import brought in (`_cortext_source_content_hash`; the signed query strings of files Notion hosts are left out of the hash, since they change on every request). When it does, Notion wins: the body as it is in Cortext is saved as a revision first, then everything after the header blocks is replaced. A page Notion answers with a 403 or 404 keeps its body. Files are copied again only when their page changed, and a file already in the media library is reused, so the body comes out the same. A row's icon and cover follow the same rule as its body: when the page was edited in Notion, an emoji icon is set with the row, an image icon or a cover is copied again in the content phase, and an icon or cover the page no longer has is taken away with its header block. That also replaces an icon or cover set in Cortext.
- Every row a run sees is stamped with the run's id (`_cortext_sync_run`). Once the last page of rows is in, rows of the collection with a page id and another stamp are the ones Notion no longer has, and they go to Trash. A run that stopped early never gets there, and one that reached Notion's 10000-row query limit skips this step, since rows past the limit would look deleted. Starting an import makes it the collection's current run (`_cortext_sync_current_run`), and an older run of the same collection stops at its next tick: otherwise it could stamp rows after the newer one and make the newer one take them for deleted, or sweep away rows the newer one already stamped.
- Rows in Trash stay there, and locked or archived rows are left as they are. A collection in Trash is ignored, so importing again creates a new one. An archived or locked collection has to be unarchived or unlocked first, and importing into an existing collection needs the right to edit it.
- Links follow Notion whichever side of a pair is imported: the side in the run writes them, and the pair is matched by the Notion property ids on its two fields, so importing one side again never makes a second pair. A pair an import couldn't make, because the other collection was archived, locked or still being imported, is made when either side is imported again (for a one-way relation, the side that has the property).
- Collections picked together are updated or created each on their own: each gets the job's run, counts its own rows against the 10000-row limit and trashes its own missing rows, and the job stops when a newer run starts on any of them. The job reports their counts of rows created, updated and trashed one by one in `collections`; Imports shows the job's totals.
- A collection's view follows its Notion view only while it has the settings an import wrote: the type, fields, sort, filters, grouping, card image and column widths, hashed in `_cortext_source_view_hash`. A collection gets that hash when an import creates it, with its default view, so an import that stopped before the `views` phase still brings the view in next time, as long as the collection wasn't opened in between: the editor fills in the default view's empty list of fields on open, which counts as a change. Once any of those settings changes in Cortext, the view stays as it is. Collections imported before views came in have no hash and keep their view.
- Values are compared the way saving stores them (text cleaned up, titles trimmed), so a row only counts as updated when something really changed. When a field's type changed in Cortext, a single Notion value becomes a one-item list, and a list becomes its first item for a select or the items joined for text.

Importing a page again works the same way through its tree. The page is found by its Notion id (`cortext_notion_page_id` on a document in the page tree), and so is every child page and database the walk of its blocks finds: each is updated in place, takes the title Notion has, moves under the page it sits on in Notion, and is stamped with the run. A page that's new in Notion is created where it sits. Once the pages phase has gone through the whole tree, pages and collections under the page that came from Notion and weren't stamped go to Trash, with what's under them. If any page or block in the tree couldn't be read, nothing goes to Trash, since a page under it would look deleted. A page's content, icon and cover follow its Notion page by the rules above for rows. Pages and collections in Trash, archived, locked or that you can't edit are left as they are, with what's under them, and the sweep leaves them too; pages added in Cortext are never touched. When a page or database was imported more than once, the copy already in this tree is the one updated, even in Trash, where it stays; otherwise the newest copy that isn't in Trash. A collection inside the page is also stamped with the page import's run, so a newer import of that collection takes its rows over and the page import stops writing them. A page in Trash is imported anew, and an archived or locked one has to be unarchived or unlocked first. Order isn't synced: a child page that moved among its siblings in Notion keeps its place in Cortext, and a new one is placed like any new page, which is after its siblings unless they were reordered in Cortext.

The run stamps, edit times and body hashes are stored under keys that don't name Notion (`_cortext_sync_*`, `_cortext_source_*`), since another source would keep the same records; only the ids that tie a document, field or collection to Notion are Notion's. Live collections (#520) can reuse the same steps: a sync is a run that stamps what it sees and sweeps the rest, and `cortext_notion_imported_at` says when the collection was last brought up to date.

### Formulas

Formulas are created in the `properties` phase between relations and rollups, since a rollup can read a formula (Cortext's rollups can count or show a formula's values, though not add them up). Notion and Cortext both read properties with `prop("Name")`, so `Cortext\Notion\FormulaTranslator` only points the title at Cortext's `Title`, and leaves untranslated what would compile but mean something else: references to Notion's created and edited properties (the import doesn't keep those dates or authors), properties named like a Cortext built-in, `formatDate`, whose date tokens differ, and `dateBetween` units Cortext doesn't have. The fields endpoint compiles the rest. A formula that reads another formula waits for it: each round creates what it can, and when a round adds nothing, the formulas that failed for another reason than a missing property are kept as values, which lets the rest try again.

A formula Cortext can't run comes in as the values Notion calculated, in a property of the type it returns (number, checkbox, date, date and time, or text), with a `formula_static` note. It stays out of the report, since its values came in. Notion's schema doesn't say what a formula returns, so the phase first reads up to 25 rows of each data source with formulas, kept in the content state as `samples`. Rows don't carry values for translated formulas; the importer calculates them as each row is written, so sorting and filtering work right away.

### Rollups

Rollups are created in the `properties` phase after relations, through the fields endpoint too, which validates them and caches what they read. Notion's rollup functions map onto Cortext's aggregators (`average` is `avg`, `unique` is `count_unique`, `latest_date` is `latest`, and so on), and a count of the related rows' titles becomes a plain `count`, since the title isn't a Cortext property. A rollup isn't created, and gets a note and a place in the report, as a relation does, when its relation wasn't (`rollup_relation_skipped`), when the property it reads didn't come in (`rollup_target_not_imported`), when it does more than count the related titles (`rollup_reads_title`), when Cortext has no matching calculation, like `percent_checked` or `count_per_group` (`rollup_unsupported`), or when the endpoint turns it down for the type it reads (`rollup_target_type`). Values are calculated by Cortext when rows are read, so nothing is written for them.

### Views

Each collection shows the way the first view of its Notion database does, as far as a Cortext data view can. The `views` phase runs once every property exists, since a view can show or group by a relation, formula or rollup. It lists the database's views with [List views](https://developers.notion.com/reference/list-views) and fetches each one with [Retrieve a view](https://developers.notion.com/reference/retrieve-a-view), within the tick's time budget; the first one that shows the collection's data source is the one brought in. The phase assumes Notion lists views in the order of their tabs, which Notion doesn't document. Rate limits and server errors are tried again like any tick; any other error keeps the default view, or leaves that one view out, since a view is never worth stopping the rows for.

`Cortext\Notion\ViewTranslator` turns the view into data view settings, and `Importer::apply_view` writes them into the collection's `cortext/data-view` block:

- A table, list or gallery becomes a table, list or grid; a gallery's cards show each row's cover, or the first image of the files property Notion shows on them. A board becomes a table grouped by the board's property. Calendars, timelines, charts, maps and forms become tables.
- A grouping comes in when it puts each value in a group of its own: a select, a checkbox, a status by option, text by value or a date by day. Dates by week or month, numbers by range, text by first letter, statuses by group, and people or multi-select properties don't.
- The properties a view shows, in its order and with its column widths, become the data view's fields. A view that lists none, like a database's untouched first view, shows them all.
- The first sort Cortext can do is kept.
- A filter comes in when it's one condition, or an `and` of conditions, that all have an operator the filter bar offers for that property. Otherwise none of it does, since a filter that only partly matches Notion's would hide rows Notion shows. Relative dates like `today`, dates with a time, people, and created or edited times don't come in.

What doesn't come across goes into the job's `notes`, by reason: `view_layout` (a layout Cortext doesn't have), `view_group` (a grouping it can't do), `view_subgroup` (groups within groups, which Cortext doesn't have; the main grouping still comes in), `view_cover` (cards that show the first image in the page, which Cortext can't), `view_sort` (the sorts it didn't keep), `view_filter` (a filter it didn't bring in) and `view_not_imported` (each of the database's other views, and its dashboards, which show no data source of their own) and `view_unreadable` (a view Notion wouldn't let the import read). They stay out of the report, since no property or document was left out.

### IDs

A Notion unique ID comes in as an ID property with the same prefix, and each row keeps its Notion number. Before a batch of rows is saved, the property's counter moves past the highest number in the batch, so the numbers it hands out never meet one of Notion's. When updating a collection, a Notion number another document has already (one added in Cortext between imports took it) isn't used twice: a row that has a number keeps it, and a new one gets the next. Once a collection's rows are in, rows still without a number, like documents added in Cortext before Notion had the property, are numbered after the highest one.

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
