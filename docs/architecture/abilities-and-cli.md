# Agents and automation

Three ways to work with Cortext from outside its interface: abilities, WP-CLI, and the REST API the app itself uses. Only the abilities are meant for other tools to build on. The REST routes are internal and can change between releases.

## Abilities

Cortext registers its actions with the WordPress [Abilities API](https://developer.wordpress.org/apis/abilities-api/), in the `cortext` category, so AI agents and other tools can discover them with their input and output schemas. They're also available over REST, under `/wp-abilities/v1`. The code lives in `includes/Abilities/`.

| Ability | What it does |
| --- | --- |
| `cortext/documents-query` | Finds documents, collections included, by title or content. Without a search term, returns the most recently changed first. |
| `cortext/collections-query` | Lists collections and the ones each is a kind of. With `properties` in `fields`, also returns the properties of each one, with their keys and how they can be sorted and filtered; `where.ids` limits the list to the collections you need. |
| `cortext/collection-documents-query` | Returns the documents in a collection with their property values, searched, filtered and sorted. |
| `cortext/document-get` | Returns one document with its property values and its content as text. |
| `cortext/document-create` | Creates a document, at the top level or under another one. |
| `cortext/collection-create` | Creates an empty collection, at the top level or under another document. |
| `cortext/collection-document-create` | Creates a document in a collection, with optional property values. |
| `cortext/document-update` | Changes a document's property values. Properties left out keep theirs. |
| `cortext/document-rename` | Changes a document's title. |
| `cortext/document-move` | Puts a document under another one, or at the top level, with everything inside it. |
| `cortext/document-archive` | Archives a document and the documents inside it. |
| `cortext/document-unarchive` | Brings an archived document and the documents inside it back. |
| `cortext/document-trash` | Moves a document and the documents inside it to Trash. Never deletes for good. |
| `cortext/document-restore` | Brings a document back from Trash, with the documents moved there with it. |
| `cortext/document-duplicate` | Copies a document next to it. A collection is copied with its properties, but without the documents in it. |
| `cortext/document-lock` | Locks a document, so its content and properties can't be changed. |
| `cortext/document-unlock` | Unlocks a document, so it can be edited again. |
| `cortext/document-favorite` | Adds a document to the current user's favorites. |
| `cortext/document-unfavorite` | Removes a document from the current user's favorites. |
| `cortext/document-publish` | Makes a document public, along with the collections it shows. |
| `cortext/document-unpublish` | Makes a public document private again. The collections it shows stay public. |
| `cortext/document-icon-update` | Changes or removes a document's icon. |
| `cortext/document-cover-update` | Changes or removes a document's cover image. |
| `cortext/property-create` | Adds a property to a collection. |

The first three return the results in `items`, and how many there are in `pagination` (`total` and `total_pages`), like WordPress's own query abilities. The two that return documents take the page to read in `pagination` too (`page` and `per_page`).

Moving a document to Trash or restoring it takes several calls when thousands go along: until everything has moved, the answer is the error `cortext_more_to_move`, and the same call again goes on from there.

Every ability needs `publish_posts` (`Document::CAPABILITY`), and checks each document on its own, the same way the app does. Writes go through the same REST routes as the app, so they follow the same rules. The read abilities are marked read only and moving to Trash is marked destructive, so clients can tell which ones to ask about first.

### AI apps over MCP

`includes/Abilities/AiTools.php` adds abilities to the server that the [MCP Adapter](https://github.com/WordPress/mcp-adapter) plugin sets up for the whole site, through its `mcp_adapter_default_server_config` filter. Cortext works the same without the plugin.

- Only the four read abilities are offered, each as its own tool, and only once an administrator turns them on in **Settings → Connected apps**. The choice is the option `cortext_ai_tools_enabled`; without it, they're off. The page gets how to connect and what else is on the connection from `/ai-tools`.
- The rules apply to every MCP server on the site, not just this one, since any plugin can add Cortext's abilities to a server of its own. While the adapter answers a tool, a resource or a prompt, `wp_pre_execute_ability` refuses every Cortext ability that makes changes, and the ones that read too while they're off.
- If it's turned off while an answer is being prepared, an answer that read something from Cortext is replaced with an error.
- Outside those answers nothing changes: the app uses all its abilities, and `/wp-abilities/v1` still runs them for anyone with permission. An application password gives access to the whole REST API, which the switch doesn't cover.
- A new ability isn't offered until it's added to the list in `AiTools`.

## WP-CLI

| Command | What it does |
| --- | --- |
| `wp cortext seed` | Adds the sample workspace. `--full` adds the larger catalog; `--reset` deletes Cortext data first (it asks, unless you add `--force`). Safe to run again: it only adds what's missing. |
| `wp cortext field-values install\|status\|rebuild\|verify` | Manages the field-value index (see the [data model](data-model.md)). `rebuild` and `verify` take `--collection=<id>`. |
| `wp cortext backfill-mentions` | Rebuilds the mention index behind backlinks, for content saved before it existed. |
| `wp cortext backfill-media` | Tags existing Cortext media so it shows up in Cortext's media pickers. |
| `wp cortext perf-seed`, `wp cortext perf-bench` | Seed a benchmark dataset and run the backend benchmarks. [Getting started](../getting-started.md#backend-performance-benchmarks) has the details. |

Each command has its options in `wp help cortext <command>`.

## REST API

The app talks to WordPress through `/wp/v2/crtxt_documents` for documents and through its own `cortext/v1` namespace for the rest. Both are internal for now: their shapes follow what the app needs, so don't build on them yet. As a map, `cortext/v1` covers:

- Documents: `/documents` and its actions (archive, unarchive, freeze and unfreeze for Lock, restore, duplicate, reorder, traits, kind of, backlinks, and the editing lock), plus `/rows` for a collection's documents and `/traits`.
- Properties: `/collections/<id>/fields` and `/fields/<id>/…` for options, formulas, rollups, type changes and what else goes when one is deleted.
- Per-user state: `/favorites`, `/recents`, `/workspace-home`, `/sidebar-tree-preferences`, `/tour`.
- People: `/people`, for Person properties and mentions.
- Graph: `/graph`, the links between documents for the Graph view, and `/graph/<id>/properties`, the few properties a document's card shows.
- Imports: `/notion/…` and `/imports`; see [importing from Notion](importing-from-notion.md).
- Site settings: `/experiments`, `/ai-tools`, and `/sample-content/seed` for the sample workspace.

The controllers live in `includes/Rest/`.
