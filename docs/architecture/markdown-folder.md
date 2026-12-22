# Keeping documents in a folder

Behind the "Keep documents in a folder" experiment, the desktop app keeps every document as a Markdown file in a folder the person picks. They can open the files in any editor, keep them in Git or let an agent edit them, and changes go both ways. Elsewhere it only runs on a site that defines `CORTEXT_MARKDOWN_FOLDER`, for development.

The database stays where Cortext reads from: rows need SQL to filter and sort. The files hold everything needed to build it again, and `wp cortext folder rebuild` does that, as a check that nothing lives only in the database.

## The folder

```
Welcome to Cortext.md            a page
Welcome to Cortext/Ideas.md      its subpage
Library/Books.md                 a collection
Library/Books/Dune.md            one of its rows
.trash/                          files of trashed documents
.cortext                         how Cortext recognizes the folder
```

-   A file is named after its document's title. Subpages sit in a folder named like their page. A row outside the page tree sits in the folder of the collection its file is in, or its first one.
-   Two documents that would share a name get a number (`Dune 2.md`). A file keeps its name until its title or place changes.
-   Files and folders whose names start with a dot are left alone.

## A file

```markdown
---
id: 7ab57363-5a8f-4a2a-811f-67bcb8060afb
title: Dune
created: 2026-12-08T04:37:16Z
traits: ['Books']
Author: Frank Herbert
Year: 1965
Read?: true
---

Body as Markdown. [A mention](../Authors/Frank%20Herbert.md) links to the other file.
```

-   **Front matter:** the document's UUID (`id`), title, creation date, author, icon, cover, `published`, `draft`, `archived` and `frozen` when set, its collections by title, and each property by name. A name that clashes gets the collection's title in parentheses. Calculated properties and unticked checkboxes aren't written.
-   **A collection also writes:** its singular name, the collections it's a kind of, its detail layout, and `properties`, one JSON record per line with names instead of IDs and the field's UUID, so a property renamed in the file keeps its values.
-   **Body:** each block is written as Markdown only when reading it back gives the same block. Anything else, like a collection view or columns, is kept whole in a `block` fence. IDs inside fences become UUIDs.
-   **Alerts and details:** a GitHub alert (`> [!NOTE]`, `> [!WARNING]` and the rest) becomes a callout with that alert's icon and color, and goes back to the file as the same alert, marker as typed. `<details>` with a `<summary>` becomes a details block and goes back as HTML. The idea comes from [Mark Bricks](https://github.com/t-hamano/mark-bricks); no code is taken from it.
-   **The writer's style:** each block remembers how its file wrote it, when that's not Cortext's own form: a list's `*`, `+` or `1)`, a `~~~` or longer code fence and its info string, an underlined heading, and `_emphasis_` or `__strong__`. It's kept in the block's `markdownStyle` attribute and used when the file is written again, so a file keeps its look. The approach follows [Mark Bricks](https://github.com/t-hamano/mark-bricks); no code is taken from it.
-   **Editing front matter:** when Cortext writes a file that's already there, it changes the front matter line by line, the way [Mark Bricks](https://github.com/t-hamano/mark-bricks) does: entries Cortext doesn't own (like Obsidian's `tags` or `aliases`), comments and blank lines stay as they are and where they are, an entry whose value didn't change keeps its line as written, and new entries go after the last one Cortext owns. An entry with a name Cortext uses but a value it can't read (another app's `published: 2024-03-01`, `layout: post`, `cover: ../cover.jpg`, an author with no user here, a relation that finds nothing) keeps its line too, until that value is set in Cortext. When a file's `id` is another app's, the document's own goes in `cortext_id`.
-   **Values:** a relation is written as a link to the related row's file (`Author: "[Jane Austen](../Authors/Jane%20Austen.md)"`). Reading it back, the link is followed first, then the title, and a wiki link (`[[Jane Austen]]`) works too. When an entry finds nothing, the relation keeps what it had, the file keeps its line, and the sync log says so. In the body, a wiki link (`[[Plan]]`, `[[Plan|text]]`, `[[Folder/Plan]]`) that finds a document becomes a mention and goes back to the file as typed; a document is found by its file name, letter case not counting, or by its path from the folder, and when several files share the name, the one next to the file wins. One typed in Cortext is written as typed and becomes a mention when the file is next read. If the document is renamed, the link follows it and keeps its `#part` and `|text`. Images are written as URLs.
-   **Links to missing documents:** a wiki link that finds nothing stays as text. In the editor it gets a dashed underline, and clicking it, or moving the caret into it, offers "Create document" (Cmd+Enter or Ctrl+Enter from the keyboard). Creating it turns every link to it in the open document into a mention. `[[Plan]]` goes next to the document the link is in, or at the root when that's a row, so it doesn't add a row to the collection. `[[Ideas/Plan]]` goes in `Ideas`, which is made, with a page for it, when it isn't there. The underline is only painted: published pages, and people who can't create documents, see plain text. The idea comes from [Whitman](https://github.com/bacoords/whitman).

## Access

Files don't carry Cortext's access: anything that can read the folder, like a sync service, Spotlight or a Git remote, reads every file in it. So the folder belongs to the person who chose it.

-   It holds only the documents its owner can read. A document they lose access to loses its file.
-   Changes from files are applied as the owner, through the same REST routes as the app, so they can only do what the owner can do there.
-   What comes from files is filtered like an author's post, without `unfiltered_html`, even for an administrator: a file can come from anywhere, and a script in it would otherwise run in Cortext. This is on purpose, and it means HTML only an administrator may save, like a script in a Custom HTML block, is filtered out when its file is read back. On multisite a super admin's files aren't filtered.
-   Choosing a different folder, or the same folder for someone else, starts over. Files already in it are matched to documents by `id`. One that differs from the document is a conflict, and the rest become new documents.
-   `rebuild` only throws away the documents the owner can read. Other people's documents stay.
-   The front matter keeps whether a document is published or a draft, and its author by login. A new author only applies when the owner may edit other people's documents.

## Sync

Each document keeps two fingerprints from the last time it agreed with its file: the file's, and that of what the document itself holds. How its links are written depends on other documents, so that doesn't count. When only one side changed, the change goes to the other one. When both did, nothing is overwritten: the document shows a notice to keep the file or this version, and `wp cortext folder conflicts` lists them.

-   **A folder out of reach:** Cortext leaves a hidden `.cortext` file in the folder and only trusts a folder that has it. A disk that isn't mounted, even when its empty mount point stays behind, isn't a folder of deleted files: nothing is read, trashed or written, and changes made meanwhile are written once it's back. If that file is lost, choose the folder again.
-   **A sync cut short:** a document and its file only count as agreeing once a change is in on both sides, and a document made for a new file knows its file from the start, so the next sync finishes what's left without duplicates.
-   **Safe writes:** a file is written to a temporary file next to it, flushed to disk, and then takes the file's place in one step, keeping its permissions. Right before that, the file is checked again: if it changed since Cortext read it, nothing is written and the document goes into conflict.
-   **Cortext to files:** every change to a document, its meta, traits or a property queues its file, and the queue is written when the request ends. Moves and renames move the file and the folder of what it holds, and the files that link to them are written again.
-   **Files to Cortext:** the desktop app watches the folder and posts changed paths to `POST /cortext/v1/folder/changes`. On launch it catches up with `POST /cortext/v1/folder/sync`. Changes go through the same REST routes as the app, so relations, formulas, the field index and the trash behave as usual.
-   **Git merges:** a file with conflict markers (`<<<<<<<` … `>>>>>>>` outside code) is held, not read: its document goes into conflict, says the file has a merge to finish, and offers only to write its own version over the file. A new file with markers waits, and so do the new files in its folder. A file the merge also renamed keeps its document. A document moved into a page that's waiting waits there with it. Once the markers are gone, the file is read as any other change. The idea comes from [Whitman](https://github.com/bacoords/whitman).
-   **New and missing files:** a new file becomes a document (a row when it names the collection whose folder it's in), and only an `id` line is added to it. A file that's gone sends its document to the trash. One that's there but can't be read is left alone, and so is its document.
-   **Folders without a file:** in a folder from elsewhere, like an Obsidian vault, a subfolder with no file of its own (`Projects/` without `Projects.md`) becomes a page holding its documents, so they keep their place. The page gets a file only once it holds something besides its title.
-   **Open editor:** a document whose file changed loads the file's version when it has no unsaved edits. The block editor only counts typing as an edit after a second's pause, so Cortext waits that long and looks again before it lets go of anything. With unsaved edits, they stay, and the document goes into conflict (`POST /cortext/v1/folder/hold/<id>`): saving them doesn't touch the file until someone picks "Use the file" or "Keep this version", which saves the edits first. This follows what [Whitman](https://github.com/bacoords/whitman) and [Mark Bricks](https://github.com/t-hamano/mark-bricks) do. Each time a file changes a document, its file revision goes up. The app sends the revision it last saw with every save (`X-Cortext-File-Revision`), and a save made before the latest change is refused with a 409 and puts the document in conflict, so a save already on its way can't overwrite the file's change.

## Tests

`tests/integration/` tests all this on a real database: WordPress with SQLite, like the desktop app, so it needs no server. It needs a copy of the `sqlite-database-integration` plugin:

```
CORTEXT_SQLITE_PLUGIN=/path/to/sqlite-database-integration vendor/bin/phpunit -c phpunit.integration.xml.dist
```

## Not yet

-   Tables go to the file in a `block` fence once Cortext writes the document, even when the file had them as Markdown.
-   A change in Cortext isn't written if the app is killed right after saving it, until that document changes again. `rebuild` refuses while there's one.
-   Media stays in WordPress uploads, so the folder alone doesn't carry images.
-   The order of rows in a collection's manual sort, favorites and the workspace home aren't written.
-   A folder's page stays when its folder is deleted outside Cortext.
-   `rebuild` refuses while a document has something its file doesn't (a conflict, a change not written, no file) unless forced, and leaves the trash alone.
