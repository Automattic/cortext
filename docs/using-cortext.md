# Using Cortext

Cortext turns a WordPress site into a knowledge base. You write documents in the block editor, keep structured records in collections, and publish any of it, in Cortext's look or your site's theme. Everything is stored as ordinary WordPress content, so nothing is locked away.

This page covers the main pieces and what you can do with them. Cortext is in beta, so expect some rough edges.

## The pieces

**Documents** are the basic unit, and everything in Cortext is a document. You write a document in the WordPress block editor, and documents nest inside each other to form an outline. A quick note, a full public page, and a collection are all documents, and so is everything inside a collection.

**Collections** are the documents that share a trait, such as Books, People, or Tasks. A collection is a document too, and its page is where you set up that trait's properties and look at its documents.

**Properties** are the typed slots a trait defines, such as Price or Status. When you add a property you pick its type: Text, Number, Select, Multi-select, Date, Date and time, Checkbox, Files & media, Person, URL, Email, Phone, Place, Relation, Rollup, Formula, or ID. The type decides how you enter a value and how Cortext shows it. You can change a property's type later, except for the ones Cortext fills in. A Place keeps a name or address and, when it has them, the coordinates, and links to the spot on OpenStreetMap; type a place and press Enter to look it up there, or type its address and coordinates yourself. An administrator can turn the search off in Settings, Maps. A URL shows the title of the page it links to and the site's icon, with the full address on hover. Edit it with the pencil, or turn "Show link titles" off in the property's settings to see the address instead. The icon loads from the linked site, on published pages too. An ID numbers documents as they join the collection, like TASK-42, and never hands a number out twice. Created, Last edited, Created by and Last edited by are built in: turn them on from View options, under Properties. A Formula works its value out from the document's other properties, with operators like `+`, `and` and `? :`, and functions for text, numbers, conditions, dates and lists, such as `if`, `round`, `dateAdd` and `formatDate`. Multi-select and Files & media properties read as lists, which functions like `map`, `filter` and `join` work through. A Relation reads as a list of the linked documents, and `current.prop("Name")` reads a property of each one. A Rollup reads as the number or date it shows, so `prop("Task count") * 2` works; formulas can't read a rollup that shows several values, or Person properties, yet.

Each **document in a collection** has its own values for its trait's properties. It is a document like any other, so you can open it and write longer content below its properties.

**Layouts** are the ways to look at a collection. The same documents can show as a table, a grid of cards, or a list. Changing the layout or the sort order does not change the underlying data. A table, grid or list can also group its documents by a property from the Group button in the view's toolbar: dates by day, week, month or year, and numbers by each value or in ranges. A **view** saves a layout under a name, together with its visible properties, grouping, sort, and filters, so you can keep several and switch between them. A search is only for the moment and isn't saved.

**Relations** connect documents across collections. A Relation property on Books that points at People lets you link each book to its author, and the link works from both sides.

**Files & media** properties hold attachments from the media library. Each document can have several files, shown as thumbnails for images and PDFs with a preview, and as file names for everything else. Drag them to change the order.

**Person** properties hold people from your workspace, shown with their avatars. Search by name to add someone; only people who can open the document show up. Someone without an account on the site can go in too: type their name and pick "Add". They show with their initials. People imported with an email become that person once they have an account here. A Person property takes several people unless you limit it to one in its settings. Filter by who is on a document, or sort by name.

**Rollups** summarize what a relation points to. A Rollup property can pull a value from the related documents, such as counting them, listing their titles, adding up one of their number properties, or showing how many of their checkboxes are checked.

**Traits** give documents their properties. Every collection has one, named in singular (Author for Authors), and the documents that share it make up the collection. A document with several traits shows up in several collections and is still one document. A trait can also be a kind of another one. If Author is a kind of Person, every author is a person too.

## Doing things

- **Create a document.** Add a document from the sidebar, then write in the editor. Drag documents in the sidebar to nest them, or pick one up with Space and move it with the arrow keys. "Move to…" in a document's menu puts it inside another without dragging.
- **Create a collection.** Add a collection from the sidebar, or insert the "Collection view" block in a document and create one from there. Name it, then start adding properties.
- **Add properties.** Open the collection, add a property, and choose its type.
- **Add documents to a collection.** Add one from the table and fill in its properties inline, or open it to edit it in full.
- **Nest documents in a collection.** Open View options (the gear above a table or a list) and turn on "Sub-items", or do it from the collection's settings. Then pick "Add sub-item" in a row's menu, or set a document's Parent. It applies to the whole collection. Tables and lists show sub-items under their parent when you open its row. Drag a row up or down to pick its place. Then move it to the right to put it inside the row above, which gets an outline, or to the left to take it out of its parent. Its own sub-items go with it. From the keyboard, pick the row up with Space and move it with the arrow keys. With a search, a filter or groups, every document shows on one level. Published tables and lists nest the same way for readers. Moving a document to Trash or Archive takes its sub-items along. Turning sub-items off keeps the Parent and Sub-items properties and their values, and turning them on again picks up where you left off.
- **Give a date an end.** Turn on "End date" in the date picker to set a start and an end, like a trip or a project. Filters for a day or a stretch of days match any range that overlaps them.
- **Switch layout.** Toggle between table, grid, list, board, and calendar to see the same documents differently. A board puts each document in a column by its Status, Select, or Multi-select value. A calendar puts it on the days of a date, a month or a week at a time; documents without a date wait in a side panel.
- **Save views.** Switch views from their names above a collection. Click the open view, or right-click any, to rename, duplicate, move, or delete it, or to copy a link that opens it; drag a view to reorder it. "+" adds a view with the layout you pick. Views that don't fit go into a "more" menu. A collection's own page and each place that embeds it keep their own views. A collection opens on its first view, and a collection's own page reopens on the view you had open. On a published page, visitors can switch between its views too.
- **Link documents.** Add a Relation property, pick the collection it points to, then connect documents from either side.
- **Summarize with a rollup.** Add a Rollup property on top of a relation to count or total the related documents.
- **Add a trait.** Open a document and choose "Add trait" to give it that trait's properties; it shows up in the trait's collection too. You can also type `#` in the text and pick a trait. That leaves a mention behind; deleting the mention keeps the trait.
- **Remove a trait.** Open the menu on the trait's property group and choose "Remove trait". The document keeps its values for that trait's properties, and they come back if you add it again. A document that isn't in the sidebar lives only in its collections, so it always keeps at least one trait.
- **Name one document.** Open a collection's settings and set "Singular name" under Identity, like "Author" for Authors. Documents use it in their property groups and in "Add trait".
- **Make a trait a kind of another.** Open the collection, find "Kind of" in the settings sidebar, and pick the other trait. Every document with this trait gets that one too, including the ones that have it already. A trait that comes this way shows as "inherited from Author" and comes off only after the trait that brings it.
- **See every trait.** Open the Traits view from the sidebar to list the traits in your workspace, with how many documents have each one. Open a trait to go to its collection.
- **Make a to-do list.** Type `[]` and a space at the start of a line, or insert "To-do list". Click a checkbox or press Cmd+Enter (Ctrl+Enter on Windows) to tick it. Press Tab to nest an item. "Transform" in the list's block menu turns it back into a plain list. Published pages show which items are ticked.
- **Add a subpage.** Type `/page` in a page or a row to create a page inside it. A link to it stays where you typed, and the new page opens so you can name it, in the peek when you typed it there; Back takes you to where you were. Deleting the link keeps the page. Collections can't hold pages, and pages inside a row don't show in the sidebar.
- **Embed a collection.** Inside a document, insert the "Collection view" block to show a collection's documents in place.
- **Make something stand out.** Type `/callout` (or pick Note, Tip, or Warning) to add a tinted box with an icon. Change the icon and color from the toolbar, and put any blocks inside it.
- **Mention a document by its link.** Paste a document's address from your browser and pick Mention in the "Paste as" menu, on an empty line or inside text. It becomes a mention, and the document lists yours in its backlinks.
- **Show a link with its title.** Paste a link to any other page and pick Mention to show it as a chip with the page's title and the site's icon. Click it to open the page in a new tab.
- **Bookmark a link.** Paste a link on an empty line and pick Bookmark in the "Paste as" menu to show it as a card with the page's title, description and image. Pages that can be embedded, like a YouTube video, also offer Embed. You can also insert the "Bookmark" block and paste the link there.
- **Paste from Notion.** Copy blocks in Notion, like a whole template page, and paste them into a document. Callouts, toggles, to-dos, columns and tables are pasted as Cortext blocks, and images from public Notion pages are copied to the media library while you keep writing; a notice says when any couldn't be. Paste on the title and the blocks go below it. Notion leaves databases out of a copy, so they're pasted as links. Cells selected in a database's table are pasted as a table, without column names, and rows only as their titles. To get a whole database, import its page; if it isn't yours, duplicate it into your own Notion first.
- **Publish.** Publish a document to show it on your public site. [Who can see a document](#who-can-see-a-document) explains what changes. Published documents take Cortext's look by default; a site admin can change that look, or hand them to the site's WordPress theme, on Appearance's Readers tab. A published document in a collection shows its properties under its title, as they look in the editor. Empty and hidden properties are left out. A collection view on a published page gives visitors the documents and properties that view shows, and nothing else from the collection. Publishing a page also makes public the collections it shows, but only there: to give a collection a page of its own, publish the collection too. That page shows every property until you hide some in its view.
- **See what's published.** Once something is published, Published shows up in the sidebar, next to Traits. It lists every published document you can edit, with a link to its page, and says which ones ask for a password. A collection that's public only in other pages links to one that shows it. Documents that visitors see only as rows of a published collection aren't listed, since they have no page of their own.

## Who can see a document

```mermaid
flowchart TB
    subgraph states [" "]
        direction LR
        draft["<b>Draft</b><br>No title yet"]
        private["<b>Private</b><br>Its author, administrators<br>and editors"]
        published["<b>Published</b><br>Anyone"]
        draft -->|Add a title| private
        private -->|Publish| published
        published -->|Unpublish| private
    end
    away["<b>Archive</b> or <b>Trash</b><br>Off your site"]
    states -->|Archive or Move to Trash| away
    away -->|Unarchive or Restore| states
    style states fill:none,stroke:#888
```

- **Draft.** A new document without a title is a draft, with no Publish button. It becomes private the first time it's saved with a title.
- **Private.** Only people in Cortext can open it: its author, and the site's administrators and editors. Private doesn't mean "only me".
- **Published.** Anyone can open it on your site.
- **Archive and Trash.** Unarchiving or restoring a document brings back the state it had, so a published one is public again.

Documents in a collection start private too, even without a title. A published view shows visitors the documents that view shows, private ones included, though they can't open them.

## Getting around

- **Home.** Home opens the document you set as your workspace home. Pick one with "Set as home" in its menu.
- **Favorites and recents.** Star a document with "Add to favorites" to keep it at the top of the sidebar. Recents lists the last five documents you opened. Both are yours alone: other people on the site have their own.
- **Search and commands.** Press Cmd+K (Ctrl+K on Windows), or click "Search or run a command", to find a document or run an action. It opens with your recent documents, so Cmd+K and Enter take you back to the last one. Below them are the documents linked to the one you're in, or the last edited ones when you're in a collection. The first letters of a command's words find it too: type `gt` to go to Trash, or `nd` for a new document. Actions that remove something or change who can see it, like Move to Trash or Publish, need their name typed. The highlighted result shows a preview.
- **Mentions.** Type `@` in a document to link another document, or a person. Type `#` to give the document a trait.
- **Backlinks.** A document's backlinks button lists every document that mentions it.
- **Graph.** Graph, in the sidebar, maps your documents and how they link: mentions, relations and subpages. Click one to peek at it. The Graph panel in a document's details shows only the documents around it.
- **Appearance.** Open Appearance from Settings, or from the sun or moon at the bottom of the sidebar, to pick a look, light or dark, and the colors, interface and document style you like. Your choices follow you to any browser, and nobody else sees them.
- **The tour.** A first visit starts with a short setup to pick a look, then a few tips as you go. Leave the setup for later or skip the tips, and run "Take the tour" from the command palette to see them again. An empty workspace offers three ways to start: demo content, a Notion import or a blank document.

## History

Cortext keeps versions of each document, starting when it's created. While you edit, the newest version takes in your changes for 10 minutes, then the next one starts, so the newest always matches the document; History marks it Current. A version a restore brought back stays as it is, and so does how an imported document first looked: the next edit starts a version of its own. The clock in the top bar opens History, and so does History in a document's menu in the sidebar. Pick a version to see the document as it was, properties included, with what changed highlighted; under it, the list says which title, icon, cover and properties that version changed. The bar over the document says which version is open and lets you go from one change to the next, hide them, restore the version or go back to the document. Restoring brings it back at once and keeps the version you replaced: Undo, in the notice that follows, returns to it, and so can History later, where the two versions a restore leaves say "Before the restore" and "Restored from" the date you picked. A trashed, archived or locked document has to be editable again before you restore a version; the bar says what to do. When a document was created and last edited, and by whom, shows at the top of its details.

## Archive, Lock and Trash

- **Archive** a document when you're done with it but want to keep it. It becomes read only and leaves the sidebar and search, and so do the documents inside it. Find it again in the Archived view, at the bottom of the sidebar, and choose "Unarchive" to bring it back.
- **Lock** a document to stop accidental edits. Anyone who can edit it can unlock it.
- **Move to Trash** takes a document, and the documents inside it, out of the workspace. Trash, at the bottom of the sidebar, lets you restore them or delete them for good. Moving a collection to Trash takes its documents with it.

## Import from Notion

Open Settings, then Import, and pick how to bring your Notion content in:

- **Connect Notion** with an integration token, then pick the pages and databases to import. Pages come in as documents and databases as collections, with their properties, views, templates, icons, covers, files and dates.
- **Upload a Notion export**, if you can't add an integration. Export from Notion as HTML, since its Markdown export leaves out what Cortext needs to rebuild your collections. Then upload the ZIP and pick what to import. The file doesn't include views, filters or status groups, so those aren't imported.

"Check first" shows what the picked collections would leave out before anything is written. Once an import finishes, Imports lists what came in and what didn't, and why. Importing the same pages again updates what came in before instead of making copies.

## Import Markdown files

Bring in what you wrote in Mem, Obsidian, Bear or any app that exports Markdown. Open Settings, then Import, then "Import files once", and drop a ZIP, a folder or some `.md` files. Cortext says what's inside before it makes anything. Only you can see what comes in, inside a page named after the ZIP or folder.

- **From Mem.** On a computer, open Mem's Settings, then Exports, and start a new export to "My Computer". Drop the ZIP as it comes. Mem closes on January 15, 2027, so export before then.
- **From Obsidian.** Drop your vault's folder.
- **From Bear, or another app.** Export as Markdown, with attachments if it asks, and drop the result.

Folders become pages, links between files become links between documents, and images and attachments go to your media library. Images from the web stay where they are: Cortext doesn't download them, so your browser loads them when you open the document.

If your files say when they were created and last edited, like Mem's `created_at` and `updated_at` or `created` and `modified` in Obsidian, those become the document's own dates. With only one of them, it counts as both, and a document is never last edited before it was created. Dates without a time zone are on your site's clock, and one that's only some hours ahead counts as now. Everything an import makes, the pages for its folders included, says in its details when you imported it, and only that if its file had no dates. A date that Cortext can't read, or that hasn't come yet, stays with the properties, and Imports says so. History starts with each document as it came.

If your files have tags or other properties at the top, Cortext asks whether to keep them before importing. Kept, they become properties of a collection called after the ZIP or folder, like "Mem export properties", and every document that had any goes in it. Untick the box and your documents come in without that collection or its properties. Changed your mind? Import the same files again with the box ticked: Cortext adds the properties to the documents already there and leaves the rest of them as it is. Unticking it later doesn't take properties away.

If the import stops halfway, open Import again to continue. If you stop it yourself, some documents may have only their title; import the same files again to finish them. Doing that never repeats what's already in: only what's new or changed comes in, as new documents, so what you edited in Cortext stays as it is. If most of the files are new or changed, Cortext takes them for something else and imports them all into a page of their own.

Some things don't come in the way they were:

- Obsidian callouts come in as quotes, and highlights and `#tags` inside the text stay as they were typed.
- Properties that only change how an app shows a file, like Obsidian's `cssclasses`, are left out.
- In files that Cortext wrote, unique IDs get new numbers, and the author, publish state and layout aren't applied.
- Mem's collections become collections, whatever you choose about properties. If a document names one that isn't in the ZIP, the name stays as a property.

Imports lists the files that weren't imported, and why.

## Experiments

Settings, then Experiments, lists features that aren't ready for everyone yet. Site admins can turn them on for the whole site. An experiment can change or go away between releases.

## Connected apps

AI apps like Claude Code can connect to Cortext to find and read your documents. **Settings → Connected apps** has one switch for all of them, off until a site administrator turns it on. While it's off, no app can read anything with Cortext's tools, and an answer that was on its way is held back. What an app had already read stays in its own conversation.

Apps connect through WordPress's [MCP Adapter](https://wordpress.org/plugins/mcp-adapter/) plugin, version 0.6.0 or newer. Once it's installed and active, the same page shows the address to add to the app, which is the same for everyone. Everyone connects with their own account and an [application password](https://wordpress.org/documentation/article/application-passwords/), and the app can only read what that person can read. Cortext's tools never make changes.

The connection belongs to the whole site, so other plugins can offer things on it too, and the switch doesn't change those. "Also on this connection" lists them and marks the ones that can make changes.

In the desktop app there's nothing to install. Turn the switch on, press **Connect an app**, and it gives you one command to paste in Terminal, or the settings to add to an app that doesn't use commands. It works with Cortext closed too. Apps can read there, never edit.

The first time an app connects, Cortext asks you, and says which company the program that started it comes from when macOS can confirm it. You can let it read everything, only this time, or only the documents you choose. Each app can be paused, resumed or removed later. Turning the switch off stops all of them and keeps your apps and hidden documents for when you turn it back on.

Hide a document from every app with **Hide from AI apps** in its details, or from **Hidden documents** on the same page. The documents inside it, its sub-items, and a collection's documents, are hidden too, along with what other documents show of them. Text you typed yourself stays, even if it names a hidden document. Hiding and choosing only apply to apps connected in the desktop app.

While an app is connected, the end of the sidebar shows what it's reading and lets you stop it. **Activity** lists the last 20 times an app read something, up to 30 days back, and that list stays on your computer.

## The desktop app

The Mac app runs Cortext on its own copy of WordPress, so there's nothing to set up. Your workspace lives in `~/Library/Application Support/cortext-desktop/site/`. The app checks for updates on launch and every few hours, and asks before restarting to apply one. Keep it in Applications, since updates need that.

## Where your data lives

Cortext stores everything as WordPress posts and post meta. You can inspect it from the normal WordPress admin and export it the usual way. Deactivating Cortext, or deleting the plugin, leaves your content in place. Deleting it does remove saved secrets, like the one that connects Notion.

Secrets are encrypted with your site's security keys. If those keys change, Cortext asks for the secret again. To use a separate key, add `define( 'CORTEXT_SECRET_KEY', '…' );` to `wp-config.php` with a long random text, before you connect anything.

For the technical shape of the data, contributors can read the [data model notes](architecture/data-model.md).

## Usage statistics

Cortext can count how it gets used, as plain totals in WordPress.com's stats service. Each count adds 1 to a total; it carries no ID, so nothing tells one site from another, and none of your content, titles or names.

- **The desktop app** shares them unless you turn them off.
- **The WordPress plugin** shares nothing until a site administrator turns them on.
- **WordPress Playground demos** never share them.

Change it from the setup of a first visit, which asks until someone chooses, or from **Settings → Usage statistics**. Only administrators see the setting, and it covers the whole site. Defining `CORTEXT_USAGE_SHARING` as `true` or `false` in `wp-config.php` fixes the choice and hides the setting.

These are all the counts, each split between the desktop app and the plugin where it says so:

| Count | When | Split by |
|---|---|---|
| `cortext-first` | The first time Cortext opens with sharing on | Desktop app or plugin |
| `cortext-active` | The first time Cortext opens each day | Desktop app or plugin |
| `cortext-week2` | Once, if Cortext opens again 7 to 13 days after the first time | Desktop app or plugin |
| `cortext-month2` | Once, if Cortext opens again 28 to 34 days after the first time | Desktop app or plugin |
| `cortext-docs` | The first time Cortext opens each week | How many documents there are: none, 1 to 9, 10 to 99, 100 to 999, or 1000 and more |
| `cortext-version` | The first time Cortext opens each day | Cortext version |
| `cortext-tour` | Someone finishes a tour step, or turns the tour off | Step |
| `cortext-import` | A Notion import finishes | Notion API or export, done or error |
| `cortext-feature` | The first time each day someone uses a feature | Table, board, grid or list view; a template; adding a trait; a mention or link mention; a property in text; publishing; a new formula or relation property; loading the demo content |

Every count goes through one class, [`UsageStats`](../includes/Runtime/UsageStats.php), which only sends these counters.
