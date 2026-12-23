# Keeping documents in a folder

Behind the "Keep documents in a folder" experiment, the desktop app keeps every document as a Markdown file in a folder the person picks. They can open the files in any editor, keep them in Git or let an agent edit them, and changes go both ways. Elsewhere it only runs on a site that defines `CORTEXT_MARKDOWN_FOLDER`, for development.

The database stays where Cortext reads from: rows need SQL to filter and sort. The files hold everything needed to build it again, and `wp cortext folder rebuild` does that, as a check that nothing lives only in the database.

## The folder

```
Welcome to Cortext.md            a page
Welcome to Cortext/Ideas.md      its subpage
Library/Books.md                 a collection
Library/Books/Dune.md            one of its rows
Library/Books/.order             the order of its rows and subpages
Library/Books/.templates/        its templates
attachments/tram.png             an image, for every document that shows it
attachments/plan.pdf             a PDF, audio, video or any other file
.order                           the order of the top pages
.templates/                      templates for pages
.trash/                          files of trashed documents
.cortext                         how Cortext recognizes the folder
```

-   A file is named after its document's title. Subpages sit in a folder named like their page. A row outside the page tree sits in the folder of the collection its file is in, or its first one.
-   Two documents that would share a name get a number (`Dune 2.md`). A file keeps its name until its title or place changes.
-   Other files and folders whose names start with a dot are left alone.

### Order

`.order` has the order of the documents in its folder, when it isn't the one they were created in. Each line has a UUID and, only for people, a title:

```
7ab57363-5a8f-4a2a-811f-67bcb8060afb Dune
9e94629a-4a9d-4c0e-9d5e-0a1f5c1b7d11 Emma
```

-   Moving something rewrites that one file and no document. A collection nobody sorted by hand has none.
-   It only ever orders. What it doesn't list goes last, by creation date. A line that's missing, repeated or can't be read, a Git merge left half done, or no file at all means nothing was said: Cortext keeps the order it has and writes the file again. A line for a document that isn't there yet keeps its place for it.
-   When both sides changed, what moved in the file moves in Cortext too and the rest stays, so there's never a conflict.

See `FolderOrder`.

### Templates

A template is a file like a document's: its text, `default: true` when New starts from it, and the values it gives by property name. The order of a collection's templates goes in an `.order` in their folder.

-   When `.templates` is missing, or has no templates left, Cortext writes them again: a sync service that skips hidden files, like Obsidian Sync, looks the same as someone deleting them all. When one file is gone and others are still there, and the template hasn't changed since, it goes to Cortext's trash, with a copy of the file in `.trash`.
-   An entry that isn't there keeps the value the template has, an empty one clears it, and an emptied file is written again.
-   Nothing in the app asks about templates, so when both sides changed, Cortext's version stays and the file's goes to `.trash`. A file with Git conflict markers waits until they're gone.

See `FolderTemplates`. The names of both are in `Folder::ORDER` and `Folder::TEMPLATES`, and the desktop app gets them from there.

### Images

An image added in Cortext has its original in `attachments/`, one file however many documents or templates show it: in the text, as a cover or as an icon. Two that would share a name get a number (`tram-2.png`).

```markdown
![A yellow tram|560](../attachments/tram.png 'Line 28, on its way up')
![A yellow tram](../attachments/tram.png)<!-- image {"align":"right"} -->
```

-   **What goes where:** the width, or both sizes (`|400x300`), goes after the alternative text, the way Obsidian reads it. The caption is the image's title. The rest, like its alignment, a size that isn't the usual one or a caption with formats, goes in a comment right after it. Obsidian doesn't show the title, and shows the comment only while editing. An image block with something else, like a border, keeps its `block` fence, with its address as a path (`tram.png#1024x768` for one of its sizes) and `"id":"file"` instead of its ID. A cover is a path (`cover: ../attachments/hills.png`), and so is an icon (`{"type":"image","file":"../attachments/flag.png"}`).
-   **Images already in the folder**, anywhere outside hidden folders, show in Cortext too. They're copied to the media library when the file that links to them is read, unless the same image is there already. They stay where they are, linked as typed. A path can be from the file or from the folder, and a file name alone finds the image wherever it is, as in Obsidian. Only images WordPress takes, that are what their name says and are really inside the folder, are copied.
-   **Embedded images** (`![[photo.png]]`, `![[photo.png|300]]`, `![[photo.png|A tram|300]]`), which is how Obsidian links a pasted image, show as images too and go back as typed. Obsidian puts those in the top folder by default, as `Pasted image 20261223150548.png`.
-   **An image that isn't there yet** leaves its link waiting. Obsidian saves the image first and the document two seconds later, a sync service in any order: when the image arrives, the document is read again.
-   **Edited or replaced outside:** Cortext takes the new content, in the text, covers, icons and templates. The copy in uploads gets a new file name (`tram-05efba23.png`), so nothing shows the old one from a cache, and the old addresses still find the image until no document or version has them. It isn't an edit of the documents, so there are no conflicts. An image the owner may not edit stays as it was.
-   **Renamed or moved outside:** Cortext recognizes it by its content. Documents that only have it as cover or icon are written again right away. Those with it in the text wait for the next sync, because Obsidian changes those links itself, but not `cover` or `icon`. Until then the old path still finds the image.
-   **Half-written files:** an image is taken only once it's whole, its end included. Until then the document keeps showing what it had.
-   **Cortext shows its own copy** in uploads, so documents look right while the folder is out of reach and nothing in it is served.
-   **Deleting:** taking an image off a document, or trashing the document, leaves its file. Deleting it from the media library moves the file to `.trash` when nothing uses it, trashed documents included; while a document or template in the folder shows it, WordPress refuses to delete it, and the media window, the Media screen and the REST API say which one (`KeptFiles`). A document the person can't open isn't named or counted; when there's no other, they get WordPress's own error. Cortext never touches a file it didn't put there, or one edited since. A file deleted outside comes back at the next start while a document uses it.
-   **Over 100 MB** they aren't copied, either way, and keep their address. Where one of the folder would go, on its own in a paragraph or as the cover, the document has a notice (`LargeFile`, the `cortext/large-file` block) that only the editor shows: its name and size and, in the desktop app, "Show in folder". Published pages have nothing there. The Markdown stays as typed. The notice follows the file: a smaller one with the same name takes its place, and it goes away when the file does. One in the middle of text, in a list or inside a link has no notice.
-   **Copies** go to a temporary file first, so one cut short, by a full disk for instance, never has the file's name. The next one cleans up what it left. A document's file isn't written while one of its images can't be copied, so no link leads nowhere. Copying a file can't be split, so a document with several large ones takes several requests, and its own file is written last.
-   **Smaller sizes** are made only when the image fits in the memory PHP has. When it doesn't, or this PHP can't open its format, as with JPEG, WebP and AVIF in the desktop app, the image shows at its full size. Editing a document there also takes a smaller size it had chosen, like medium, out of its file.
-   A page called "Attachments" goes in `Attachments 2.md`, so what it holds doesn't mix with the images.

See `FolderFiles` and `ImageBlock`.

### Audio, video, PDFs and other files

They go in `attachments/` too, and everything above about images is so for them: found by path or name, followed when they're edited, renamed or deleted, taken only once whole, never over 100 MB, and only while the folder's owner can open them.

```markdown
![fado.mp3](../attachments/fado.mp3 'Fado at night')
![ride.mp4](../attachments/ride.mp4)<!-- video {"loop":true} -->
![plan.pdf](../attachments/plan.pdf#height=320)
[maps.zip](../attachments/maps.zip)

![Tram](../attachments/tram.png)
![Hills](../attachments/hills.png)<!-- gallery {"columns":2} -->
```

-   **Audio, video and PDFs with a preview** are written like images, which Obsidian shows as a player or a viewer. The title is the caption, and `#height=` a preview that isn't 600 pixels tall, as Obsidian has it. Other settings go in a comment. One the comment has no place for, like a video's subtitles or a size that isn't its file's, keeps the block in a `block` fence.
-   **Any other file**, and a PDF without a preview, is a link alone in its paragraph, and such a link becomes a File block. One that's only a link in Cortext has `<!-- link -->` after it, to stay one. In the middle of text or in a list, a link is just a link.
-   **A gallery** is its images in one paragraph, a line each, with one comment after the last. Without the comment they're separate images. Obsidian shows them one after another.
-   **Files properties** are lists of links (`Tickets: ["[plan.pdf](../attachments/plan.pdf)"]`), which Obsidian shows as links and changes when it renames the file. When one of them can't be found, the property keeps what it had until it's there.
-   **Typed another way** (`![[fado.mp3]]`, `[[plan.pdf|The plan]]`, `![[plan.pdf#page=2&height=320]]`, a path or name in a files property), they show the same and stay as typed. One embedded in the middle of text is a link in Cortext, since text can't hold a player.
-   **Whole files:** a PDF, a ZIP or Office file, an MP4 and a WAV say where they end. The others are taken once they've been the same for two seconds, and the server lists them in `unsettled` so the app asks again.
-   **Never copied:** web pages, scripts, styles, SVG, XML and programs, and a file that isn't what its name says.

See `FileBlock`, `GalleryBlock` and `Properties`.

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

-   **Front matter:** the document's UUID (`id`), title, creation date, author, icon, cover, `published`, `draft`, `archived` and `frozen` when set (an archived one also says what it goes back to, and a scheduled one is `published` with a `created` date still to come), its collections by title, and each property by name. A property name that clashes gets the collection's name in parentheses. Calculated properties and unticked checkboxes aren't written.
-   **Collections with the same title:** while two share one, files name each with its UUID after the title, inside its folder too: `traits: ['Tasks (7ab57363-5a8f-4a2a-811f-67bcb8060afb)']`. The same goes for `kind_of`, for the collection a relation or a rollup points at, and for property names that clash (`Status (Tasks (7ab57363-…))`). A title that is a UUID, or ends in one in parentheses, always gets its own after it, and a collection with no title goes by its UUID alone. When a title starts or stops repeating (a new collection, a rename, the trash), Cortext writes the files that name it again. Typed by hand, the title alone still works: it means the one the document is in already, or else the first one, and the file then gets the UUID. A UUID that matches nothing never falls back to another collection with that title: the document stays where it was, and the file keeps the line and its values. See `Names`.
-   **A collection also writes:** its singular name, the collections it's a kind of, its detail layout, its `color` (0 to 5), its saved `views`, one JSON record per line with properties by UUID (`field-<uuid>`), `view_defaults` when they aren't Cortext's own, and `properties`, one JSON record per line with names instead of IDs and the field's UUID, so a property renamed in the file keeps its values. With no properties it's `properties: []`, which is what tells a collection from a page.
-   **ID numbers:** a row writes its unique ID number under the property's name, without the prefix. The file can't change it. A copied file gets the next number, and so does a row from a new file with none. The next number isn't written: a `rebuild` goes on from the highest, the trash included.
-   **Color, views and ID numbers that aren't there**, or can't be read, stay as they are in Cortext, which writes them again.
-   **Body:** each block is written as Markdown only when reading it back gives the same block. Anything else, like a collection view or columns, is kept whole in a `block` fence. IDs inside fences become UUIDs. One whose document or property isn't in the database is kept as `missing-<uuid>`, which no code takes for a number, so it never points at another document.
-   **Tables:** a table goes as a Markdown one, with its columns lined up. Markdown tables always have a header, so one without it gets an empty header row, which reads back as none. Tables with a caption, a footer, merged cells, several header rows, colored text or a column aligned in different ways keep their `block` fence.
-   **Alerts and details:** a GitHub alert (`> [!NOTE]`, `> [!WARNING]` and the rest) becomes a callout with that alert's icon and color, and goes back to the file as the same alert, marker as typed. `<details>` with a `<summary>` becomes a details block and goes back as HTML. The idea comes from [Mark Bricks](https://github.com/t-hamano/mark-bricks); no code is taken from it.
-   **The writer's style:** each block remembers how its file wrote it, when that's not Cortext's own form: a list's `*`, `+` or `1)`, a `~~~` or longer code fence and its info string, an underlined heading, and `_emphasis_` or `__strong__`. It's kept in the block's `markdownStyle` attribute and used when the file is written again, so a file keeps its look. The approach follows [Mark Bricks](https://github.com/t-hamano/mark-bricks); no code is taken from it.
-   **People** go by login in person properties (`Who: ["ana","luis"]`, or `Who: ana` when the property is for one person), mentions (`data-crtxt-user="ana"`) and templates, like authors. Only the login counts, never the name or the email, and one without its accent is another one. See `Logins`.
    -   **A login that isn't here,** someone who can't open the document, or a second person in a property for one, stays in the file as typed, and nobody takes that place. It stays when the property or the document is edited in Cortext; only taking it out of the file removes it. The document keeps them in `_cortext_file_people`, and a mention as `missing-<login>`, which published pages leave out. Once someone has that login, the next sync finds them.
    -   **A changed login** is written again at the next sync, and a file edited meanwhile still finds the person by the former one. **Someone deleted** keeps their last login in the files, and whoever gets it later doesn't take their place in documents that had them. Someone deleted before they were in any file isn't in it, and stays in Cortext.
    -   **A login that's a number** is `login:123`. A plain number is from before (see "Folders from before").
-   **Addresses of the media library** in URL and text properties, also in templates, are links: `Link: "[plan.pdf](../attachments/plan.pdf)"`. In captions with formats and in `srcset` they're paths. Other sites' addresses, links to pages and those of files the owner can't open stay as they are. In a text property, a link with words of its own (`[the plan](../attachments/plan.pdf)`) is just text. These files count as used, and the addresses change when one is edited outside.
-   **Images typed in a file** go back as typed while they're still the same image: relative addresses, spaces and encoding, titles, and an HTML `<img>` with its width. Images that share a paragraph still do. A link to a file that isn't there stays as text, and doesn't offer "Create document". An image written with a reference (`![Desk][1]`) becomes a plain one. See `Images` and `Embeds`.
-   **Comments:** one in the text (`One <!-- ask --> two`) stays there as an HTML comment: the editor shows it as a label, it moves with the text around it and people can delete it. One on its own, or on an image's line, is a paragraph with only the comment, and goes back to that line. What WordPress would change or read as its own (`<!-- wp:list -->`, `<!--more-->`, `[//]: # (ask)`) is remembered as typed. One before or after a table row's pipes goes in the cell next to it, and one in a link to a document goes after the link. Obsidian's `%%ask%%` is plain text. Public pages leave the comments out, source included. See `Comments`.
-   **Editing front matter:** when Cortext writes a file that's already there, it changes the front matter line by line, the way [Mark Bricks](https://github.com/t-hamano/mark-bricks) does: entries Cortext doesn't own (like Obsidian's `tags` or `aliases`), comments and blank lines stay as they are and where they are, an entry whose value didn't change keeps its line as written, and new entries go after the last one Cortext owns. An entry with a name Cortext uses but a value it can't read (another app's `published: 2024-03-01`, `layout: post`, a `cover` that isn't there, an author with no user here, a relation that finds nothing) keeps its line too, until that value is set in Cortext. When a file's `id` is another app's, the document's own goes in `cortext_id`. Obsidian writes all the front matter again in its own style when someone edits a property there, with records as indented blocks and long text over several lines; that reads the same. It also takes the quotes off words like `No` and `on`, so those are text, and only `true` and `false` are not; a checkbox, and entries like `archived`, still take `yes` and `no`.
-   **Values:** a relation is written as a link to the related row's file (`Author: "[Jane Austen](../Authors/Jane%20Austen.md)"`). Reading it back, the link is followed first, then the title, and a wiki link (`[[Jane Austen]]`) works too. When an entry finds nothing, the others are linked, the relation keeps what it had, the file keeps its line, and the sync log says so. In the body, a wiki link (`[[Plan]]`, `[[Plan|text]]`, `[[Folder/Plan]]`) that finds a document becomes a mention and goes back to the file as typed; a document is found by its file name, letter case not counting, or by its path from the folder, and when several files share the name, the one next to the file wins. A Markdown link that finds nothing from where its file is gets the same treatment, since Obsidian can write those as the shortest path or from the root. One typed in Cortext is written as typed and becomes a mention when the file is next read. If the document is renamed, the link follows it and keeps its `#part` and `|text`.
-   **Links to missing documents:** a wiki link that finds nothing stays as text. In the editor it gets a dashed underline, and clicking it, or moving the caret into it, offers "Create document" (Cmd+Enter or Ctrl+Enter from the keyboard). Creating it turns every link to it in the open document into a mention. `[[Plan]]` goes next to the document the link is in, or at the root when that's a row, so it doesn't add a row to the collection. `[[Ideas/Plan]]` goes in `Ideas`, which is made, with a page for it, when it isn't there. The underline is only painted: published pages, and people who can't create documents, see plain text. The idea comes from [Whitman](https://github.com/bacoords/whitman).

## Access

Files don't carry Cortext's access: anything that can read the folder, like a sync service, Spotlight or a Git remote, reads every file in it. So the folder belongs to the person who chose it.

-   It holds only the documents its owner can open in Cortext, private ones they can read included. The file of a document they can no longer open goes away; one edited outside since goes to `.trash`, because those edits are nowhere else. When what the owner may do changes, the next sync looks at every document again.
-   An image is in the folder only while its owner can open it, and the document it was uploaded to. When they no longer can, or no document they can open shows it, Cortext takes away the file it put there; one edited since goes to `.trash`.
-   While the owner can't use Cortext at all, like a contributor, nothing is read, written or taken away.
-   Changes from files are applied as the owner, through the same REST routes as the app, so they can only do what the owner can do there. A change they may not make stays in the file: the document goes into conflict (`refused`) until they write its version over the file. Deleting the file of a document they may not delete brings the file back.
-   The file leaves out related documents the owner can't open. Reading it back keeps those links.
-   A collection the owner can't open goes by its UUID in `traits`, `kind_of` and `properties`, and so do its properties when a relation or a rollup points at them, as the app lists it with an ID and no name. One that shares its title with a collection the owner can open doesn't count as repeating it, so nothing in the files gives it away. A document's values for its properties aren't written. Folders are named after documents too, so the file of a row or a subpage whose collection or page the owner can't open sits at the root. Reading the file back changes none of it, even without the line that has the UUID. `rebuild` refuses, unless forced, while a file stands for something like that.
-   What comes from files is filtered like an author's post, without `unfiltered_html`, even for an administrator: a file can come from anywhere, and a script in it would otherwise run in Cortext. This is on purpose, and it means HTML only an administrator may save, like a script in a Custom HTML block, is filtered out when its file is read back. On multisite a super admin's files aren't filtered.
-   Choosing a different folder, or the same folder for someone else, starts over. Files already in it are matched to documents by `id`. One that differs from the document is a conflict, and the rest become new documents.
-   `rebuild` only throws away the documents the owner can read. Other people's documents stay.
-   The front matter keeps whether a document is published or a draft, and its author by login. A new author only applies when the owner may edit other people's documents.

## Sync

Each document keeps two fingerprints from the last time it agreed with its file: the file's, and that of what the document itself holds. How its links are written depends on other documents, so that doesn't count. When only one side changed, the change goes to the other one. When both did, nothing is overwritten: the document shows a notice to keep the file or this version, and `wp cortext folder conflicts` lists them. Before a file goes over something written in Cortext, that's kept as a version, even without a conflict: another app that had the file open can save over a change it hasn't seen. "Keep this version" does the same the other way round: the file's title and text become a version first, and when the file has something else of its own, like another value for a property or a half-finished merge, all of it is also copied to `.trash`. A file that changed without saying anything new isn't a conflict, and isn't read in: its front matter in another style, another app's entries, or a link written another way that goes to the same document. Every word of the text has to be the same, and the document as it was when they last agreed; with any doubt it stays a conflict.

-   **A folder out of reach:** Cortext leaves a hidden `.cortext` file in the folder and only trusts a folder that has it. A disk that isn't mounted, even when its empty mount point stays behind, isn't a folder of deleted files: nothing is read, trashed or written, and changes made meanwhile are written once it's back. If that file is lost, choose the folder again.
-   **Long work:** the desktop app's server answers one request at a time and stops any that takes 30 seconds, and a large folder takes minutes. So each request works for half a second (`Folder::SLICE`), saves how far it got and says how much is `left`. The desktop app asks for more (`POST /cortext/v1/folder/work`) until nothing is, and shows how it goes on its icon and at the bottom of the sidebar (`FolderProgress`). See `FolderWork`.
-   **Archived and trashed documents:** files are archived last, once every one has gone in, the outer ones first, because what's archived takes no more pages or rows. Only the folder may edit an archived document. A document in the trash has no file: files that mention it keep the block with its UUID, relations leave it out and keep the link in the database, and both are written again when it's restored.
-   **Rebuilding:** `wp cortext folder rebuild` is long work too. It throws documents away one at a time, each before what holds it, and then reads the files back. Everyone's favorites and home are noted by UUID first and put back at the end (`FolderPeople`), since those aren't in the files. No file is written until they're all gone, and a document edited meanwhile stays, with its collections.
-   **Order and templates:** each `.order` and each folder of templates has its own mark, and they're looked at last, when every document is in its place. The same step goes both ways (`FolderSync::sync_own()`), and doing it twice changes nothing.
-   **Folders from before:** the first sync of a folder written before orders, templates, colors, views, ID numbers, images and other files went in files writes only what's missing (`Folder::FORMAT`). Those going in isn't an edit, so there's no conflict. If another app already used one of those names, its entry stays. A person by number becomes a login, also in a file edited meanwhile, but only where the document already has that very person. On another computer a number is nobody's and stays.
-   **Work cut short:** a document whose file is to be written is marked in the database before the change goes in, and the mark stays until the file is written. Files are read in passes over all of them (make the documents, then the properties, then the images, then the content), and each document says when its file is halfway in. A document, a collection's properties or a file's changes go in whole or not at all. So whatever was cut goes on from there, and doing part of it twice changes nothing. A document edited in Cortext while its file is halfway in becomes a conflict.
-   **A document that brings Cortext down:** one that stops two requests, by running out of memory for instance, is left out until the next sync, so the rest goes on.
-   **Catching up:** on launch, every file's fingerprint is compared with the last one agreed on, and only the files that differ are read.
-   **Safe writes:** a file is written to a temporary file next to it, flushed to disk, and then takes the file's place in one step, keeping its permissions. Right before that, the file is checked again: if it changed since Cortext read it, nothing is written and the document goes into conflict.
-   **Cortext to files:** every change to a document, its meta, traits or a property marks its file, and the marked files are written when the request ends, for up to half a second; the rest is left as long work. With the experiment off, changes are still marked, for when it's back on. Renaming or deleting a property takes its old line out of every file. Moves and renames move the file and the folder of what it holds, and the files that link to them are written again. After one made outside, only the title in the file and the folder of what it holds change right away. The files that link to it wait for the next sync, or for another change to them, because Obsidian changes those links too: by default it asks first, and then changes them in the places they had when it asked, so a file written in between would get its text mangled. Until then the old path still finds the document (`FolderPaths::FORMER`). A file edited outside meanwhile, when only a link in it has to change, is left to be read first.
-   **Files to Cortext:** the desktop app watches the folder and posts the changed paths of documents, images and other files to `POST /cortext/v1/folder/changes`. The server says which extensions count, and answers with the `images` that look different and the documents that show them (`looks`). The app loads those again, except a document with unsaved edits, which gets the new addresses when it's saved. macOS names a folder that was moved, renamed or deleted, and not its files, so a folder's path stands for the files in it and the ones that were. On launch it catches up with `POST /cortext/v1/folder/sync`. Changes go through the same REST routes as the app, so relations, formulas, the field index and the trash behave as usual.
-   **Git merges:** a file with conflict markers (`<<<<<<<` … `>>>>>>>` outside code) is held, not read: its document goes into conflict, says the file has a merge to finish, and offers only to write its own version over the file. A new file with markers waits, and so do the new files in its folder. A file the merge also renamed keeps its document. A document moved into a page that's waiting waits there with it. Once the markers are gone, the file is read as any other change. The idea comes from [Whitman](https://github.com/bacoords/whitman).
-   **New and missing files:** a new file becomes a document (a row when it names the collection whose folder it's in), and only an `id` line is added to it. A file that's gone sends its document to the trash. An empty file of a document that has one is left alone: other apps empty a file before they write it again. One that's there but can't be read is left alone, and so is its document.
-   **Folders without a file:** in a folder from elsewhere, like an Obsidian vault, a subfolder with no file of its own (`Projects/` without `Projects.md`) becomes a page holding its documents, so they keep their place. The page gets a file only once it holds something besides its title. When a document's file moves there later, as when someone moves a folder in Obsidian and then the file named like it, that document takes what the page holds, and the page goes.
-   **Open editor:** a document whose file changed loads the file's version when it has no unsaved edits. The block editor only counts typing as an edit after a second's pause, so Cortext waits that long and looks again before it lets go of anything. With unsaved edits, they stay, and the document goes into conflict (`POST /cortext/v1/folder/hold/<id>`): saving them doesn't touch the file until someone picks "Use the file" or "Keep this version", which saves the edits first. This follows what [Whitman](https://github.com/bacoords/whitman) and [Mark Bricks](https://github.com/t-hamano/mark-bricks) do. Each time a file changes a document, its file revision goes up. The app sends the revision it last saw with every save (`X-Cortext-File-Revision`), and a save made before the latest change is refused with a 409 and puts the document in conflict, so a save already on its way can't overwrite the file's change.

## On another computer

Opening a copy of the folder in an empty workspace makes the documents again, with their files: images, covers, icons, galleries, audio, video, PDFs, files properties and those of templates. The address of the workspace and its owner's login can be others. What the folder doesn't have:

-   **The media library's own details:** an image's title, caption, description and alternative text there, when they were uploaded and by whom. The alternative text and captions in documents are in the files.
-   **Files no document in the folder uses**, or only ones in the trash.
-   **People nobody there has the login of:** they stay in the file (see "People" below), and Cortext shows a property without them and a mention as plain text. When nobody has an author's login, the document belongs to the folder's owner.
-   **People in a view's filters**, which still go by the user's number, so there a view can filter by someone else or by nobody.
-   **Links to the old workspace's pages** keep their address. An image's `srcset` arrives as paths, but WordPress takes it out of what's read from a file.
-   What a `rebuild` loses too (see "Not yet"), plus favorites, home and the trash.

## Tests

`tests/integration/` tests all this on a real database: WordPress with SQLite, like the desktop app, so it needs no server. It needs a copy of the `sqlite-database-integration` plugin:

```
CORTEXT_SQLITE_PLUGIN=/path/to/sqlite-database-integration vendor/bin/phpunit -c phpunit.integration.xml.dist
```

`test-folder-work.php` cuts each kind of long work at a sample of its database queries, goes on, and compares the result with an uncut run. `CORTEXT_FOLDER_CUTS=0` cuts at every one, and `CORTEXT_FOLDER_PART=1/4` runs a fourth of them.

## Not yet

-   That a person property is limited to one person, people who aren't users, and a rollup of titles aren't written whole, so a `rebuild` loses them.
-   The app says that a file wasn't copied only when it's over 100 MB and would show on its own. A plain link to one, or one in a files property, says nothing.
-   A `rebuild` also loses what files don't say: slugs, versions and edit dates. A page archived on its own before the page around it comes back along with that one.
-   A folder's page stays when its folder is deleted outside Cortext.
-   `rebuild` refuses while a document has something its file doesn't (a conflict, a change not written, no file) unless forced, and leaves the trash alone. It also refuses while something in the trash is in, or links to, what it would make again.
