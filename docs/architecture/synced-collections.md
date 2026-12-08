# Synced collections

These are contributor notes for an experiment. They are not public API documentation.

A synced collection gets its rows from a source instead of from people adding them, and keeps them current: GitHub issues and pull requests, Linear issues, or the posts of a post type on this site. The properties the source fills in, and each row's title and content, are read-only. Properties added in Cortext are the collection's own, and syncing never touches them. The whole feature sits behind the `synced-collections` experiment.

## Storage

A synced collection is a regular collection with three more meta keys, all protected (leading underscore), so core REST never exposes them:

-   `_cortext_source`: JSON `{ type, config, user_id }`. `type` names a registered source, `config` is what the source checked when the collection was created, and `user_id` is who created it, whose connection a sync uses.
-   `_cortext_source_synced_at`: when the last finished sync started (ISO 8601), so the next one asks for what changed since.
-   `_cortext_source_error`: why the last sync failed, cleared by the next one that finishes.

A row keeps its id in the source in `_cortext_source_id`, and a field the source fills in keeps the source's key for it in `_cortext_source_key`. Rows and fields without those were added in Cortext.

The run records (`_cortext_sync_*`, `_cortext_source_edited_time`, `_cortext_source_content_hash`) are the ones the Notion import keeps, through `Cortext\Sync\RunLedger`; see [Importing from Notion](importing-from-notion.md).

REST shows the collection's source as `cortext_source` (`{ type, name, label, url, synced_at, error, can_sync, stale_after, is_owner }`), each row as `cortext_synced`, and where opening a row should go as `cortext_source_url` (empty to open it in Cortext). Fields report `cortext_capabilities.synced`.

## Sources

A source implements `Cortext\Sources\Source` and registers through the `cortext_sources` filter, keyed by type. It checks what someone asked to sync, describes its properties (`schema`), and lists rows a page at a time (`fetch`), saying whether a listing went through everything it has (`complete`). A source fills properties of type text, number, select, multi-select, date, date and time, URL and checkbox. A page can also bring the options its rows use, like GitHub labels, with their colors.

`stale_after` says how many seconds after a sync opening the collection syncs again. A source that keeps its rows current by itself returns 0.

## Syncing

`Cortext\Sync\SyncRunner` runs a sync in ticks. `POST /cortext/v1/collections/<id>/sync` runs one; the browser calls it again until `done`, waiting `retry_after` seconds on a 429, the same way the Notion import ticks. Each tick takes a lock on the collection, so two tabs never write the same rows at once.

The first tick starts a run: it makes the run the collection's current one, and creates the fields for properties the collection doesn't have yet, after its other fields. A field keeps the name and options it has in Cortext; the source adds options it gains and sets their colors. A tick then fetches pages for up to `TICK_SECONDS`:

-   A row the collection doesn't have is created, private, with its values and content.
-   A row it has gets the source's title, values and content when they differ. Values are compared the way saving stores them, so an unchanged row isn't written or counted as updated. Content is compared by hash, and replaced after the row's header blocks.
-   A row that left the collection, because the source dropped it or someone took the collection off it, joins back.
-   Rows in Trash, archived or locked stay as they are, but count as seen.

A sync asks the source for what changed since the last finished one, unless it's the first or someone asked to sync everything. When the last page comes in and the listing was complete, the rows the run didn't see leave the collection, as with the Notion import: to Trash, or out of only this collection when they live in another one. A listing of what changed never takes anything out, and asking to sync everything while one was left halfway starts over. A rate limit or trouble on the source's side keeps the run where it was, and ticks wait out the time the source asked for without asking it again; any other error ends it and is recorded on the collection.

## What stays read-only

-   `DocumentWriteGuard` refuses writes to a synced row's title or content (`cortext_document_synced`), and its autosaves.
-   `Document::prepare_meta_updates` drops values of source fields from a write, like computed fields, so other values in the same save still go through.
-   `FieldsController` refuses to convert or delete a source field (`cortext_field_synced`). Renaming it is fine.
-   A synced row keeps no revisions (`Sources::no_revisions_for_synced_rows`): only a sync writes its title and content, and the source keeps their history.

## GitHub issues and pull requests

`GitHubIssues` syncs a repository with the creator's GitHub connection: a fine-grained personal access token kept in user meta (`cortext_github_connection`), checked against `/user` when saved, and never returned (`GET|PUT|DELETE /cortext/v1/github/connection`). Its config is `{ repo, kinds, history }`: issues, pull requests or both, and the recent history or all of it.

GitHub lists issues and pull requests together, and a new comment updates its issue. Listings go by creation date, so an item updated while a sync pages through stays on the page it was on instead of jumping past the ones still to read. A first sync lists open items and the ones updated in the last 90 days among the closed, or everything; later syncs list what was updated since the last one. Only a sync of the whole history counts as complete, so only that one takes out deleted issues. When GitHub stops taking the token, the connection is forgotten, and the collection asks whoever created it to connect again.

Properties: Number, State (Open, Draft, Closed or Merged), Type when both kinds sync (stored as `issue` or `pull`, shown translated), Labels (with the nearest option color to GitHub's), Assignees, Milestone, Author, Opened, Updated, Closed and Link. A row's content is the body, then each comment in a group headed by who wrote it and when (`Cortext\Sources\Discussion`), all converted from GitHub's rendered HTML by `Cortext\Html\HtmlToBlocks`. That makes them searchable in Cortext. Images keep pointing to GitHub, so attachments in private repositories may not show.

## Linear issues

`LinearIssues` syncs a Linear team's issues with the creator's Linear connection: a personal API key kept in user meta (`cortext_linear_connection`), checked with a `viewer` query when saved, which keeps the workspace's name, and never returned (`GET|PUT|DELETE /cortext/v1/linear/connection`). Linear takes the key in the `Authorization` header as it is. `GET /cortext/v1/linear/teams` lists the teams the current user's key can read, for the settings step to pick one. Its config is the team's id; `check` keeps the team's key, name, workspace and workflow states, for the label, the link to the team's issues and the Status options. `Cortext\Linear\Client` posts GraphQL to `https://api.linear.app/graphql`; a rate limit (HTTP 429, or a `RATELIMITED` error) waits for `Retry-After` or until `X-RateLimit-Requests-Reset`.

A listing goes by creation date, 50 issues a page, each with its first 50 comments; an issue with more fetches the rest on its own. A first sync, or one that syncs everything, lists every issue the team has, so it's complete and takes out issues deleted or archived in Linear. Later syncs list what was updated since the last one. When Linear stops taking the key, the connection is forgotten, and the collection asks whoever created it to connect again.

Properties: ID (like `ENG-12`), Status (the team's workflow states in Linear's order, with the nearest option color to each state's), Priority (stored as Linear's `0` to `4`, shown as No priority, Urgent, High, Medium and Low), Assignee, Labels and Project (with their colors), Estimate, Due date, Created, Updated, Completed and Link. A row's content is the description, then each comment in a group headed by who wrote it and when, laid out by `Cortext\Sources\Discussion` as for GitHub. Linear writes them in Markdown, which `league/commonmark`'s GitHub-flavored converter turns into HTML (HTML in the Markdown shows as text, and unsafe links lose their address) before `HtmlToBlocks`. Images uploaded to Linear need a signed-in request, so they may not show.

## Posts on this site

`PostTypeSource` shows the posts of a post type with an admin screen, to someone who can edit everyone's posts of that type. Each row points to a post and has no content of its own: the post itself is never copied or changed, and opening a row opens the post in its usual editor. Rows show published, scheduled, draft, pending and private posts, with Author, Date, Status (stored as the status's slug, shown with its name), a multi-select per taxonomy with an admin screen, and Link. A listing goes on from the last post it saw, so a post trashed while it runs doesn't make it skip the next one.

While the experiment is on, `PostTypeSync` keeps the rows current as posts are saved, get new terms, go to Trash, come back or are deleted, so these collections never sync on open. A sync only fills a collection in when it's created; Sync now catches up with posts changed while the hooks were off, though a post restored from Trash in that time keeps its row in Trash until it's saved again. The source isn't offered in the desktop app, which hides what leads back to WordPress.

## Not covered

-   Writing back to a source.
-   Syncing in the background, or from webhooks. A collection syncs when someone opens it.
-   Other sources, like another WordPress site or Google Sheets.
