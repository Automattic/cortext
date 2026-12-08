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

-   **Front matter:** the document's UUID (`id`), title, creation date, icon, cover, `archived` and `frozen` when set, its collections by title, and each property by name. A name that clashes gets the collection's title in parentheses. Calculated properties and unticked checkboxes aren't written.
-   **A collection also writes:** its singular name, the collections it's a kind of, its detail layout, and `properties`, one JSON record per line with names instead of IDs and the field's UUID, so a property renamed in the file keeps its values.
-   **Body:** each block is written as Markdown only when reading it back gives the same block. Anything else, like a collection view or columns, is kept whole in a `block` fence. IDs inside fences become UUIDs.
-   **Values:** relations are written as titles and found again within the related collection. Images are written as URLs.

## Sync

Each document keeps two fingerprints from the last time it agreed with its file: the file's, and the Markdown Cortext made for it. When only one side changed, the change goes to the other one. When both did, nothing is overwritten: the document shows a notice to keep the file or this version, and `wp cortext folder conflicts` lists them.

-   **Cortext to files:** every change to a document, its meta, traits or a property queues its file, and the queue is written when the request ends. Moves and renames move the file and the folder of what it holds, and the files that link to them are written again.
-   **Files to Cortext:** the desktop app watches the folder and posts changed paths to `POST /cortext/v1/folder/changes`. On launch it catches up with `POST /cortext/v1/folder/sync`. Changes go through the same REST routes as the app, so relations, formulas, the field index and the trash behave as usual.
-   **New and missing files:** a new file becomes a document (a row when it names the collection whose folder it's in), and only an `id` line is added to it. A file that's gone sends its document to the trash.
-   **Open editor:** the app reloads a document whose file changed while it's open, so autosave doesn't write the old version back.

## Not yet

-   Media stays in WordPress uploads, so the folder alone doesn't carry images.
-   The order of rows in a collection's manual sort, favorites and the workspace home aren't written.
-   Relations by title can't tell apart two documents with the same title in one collection.
