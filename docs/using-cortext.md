# Using Cortext

Cortext turns a WordPress site into a knowledge base. You write documents in the block editor, keep structured records in collections, and publish any of it through your theme. Everything is stored as ordinary WordPress content, so nothing is locked away.

This page covers the main pieces and what you can do with them. Cortext is in beta, so expect some rough edges.

## The pieces

**Documents** are the basic unit, and everything in Cortext is a document. You write a document in the WordPress block editor, and documents nest inside each other to form an outline. A quick note, a full public page, and a collection are all documents, and so is everything inside a collection.

**Collections** are the documents that share a trait, such as Books, People, or Tasks. A collection is a document too, and its page is where you set up that trait's properties and look at its documents.

**Properties** are the typed slots a trait defines, such as Price or Status. When you add a property you pick its type: Text, Number, Select, Multi-select, Date, Date and time, Checkbox, Files & media, Person, URL, Email, Phone, Place, Relation, Rollup, Formula, or ID. The type decides how you enter a value and how Cortext shows it. You can change a property's type later, except for the ones Cortext fills in. A Place keeps a name or address and, when it has them, the coordinates, and links to the spot on OpenStreetMap; type a place and press Enter to look it up there. An ID numbers documents as they join the collection, like TASK-42, and never hands a number out twice. Created, Last edited, Created by and Last edited by are built in: turn them on from View options, under Properties.

Each **document in a collection** has its own values for its trait's properties. It is a document like any other, so you can open it and write longer content below its properties.

**Layouts** are the ways to look at a collection. The same documents can show as a table, a grid of cards, or a list. Changing the layout or the sort order does not change the underlying data.

**Relations** connect documents across collections. A Relation property on Books that points at People lets you link each book to its author, and the link works from both sides.

**Files & media** properties hold attachments from the media library. Each document can have several files, shown as thumbnails for images and PDFs with a preview, and as file names for everything else. Drag them to change the order.

**Person** properties hold people from your workspace, shown with their avatars. Search by name to add someone; only people who can open the document show up. Someone without an account on the site can go in too: type their name and pick "Add". They show with their initials. People imported with an email become that person once they have an account here. A Person property takes several people unless you limit it to one in its settings. Filter by who is on a document, or sort by name.

**Rollups** summarize what a relation points to. A Rollup property can pull a value from the related documents, such as counting them or adding up one of their number properties.

**Traits** give documents their properties. Every collection has one, named in singular (Author for Authors), and the documents that share it make up the collection. A document with several traits shows up in several collections and is still one document. A trait can also be a kind of another one. If Author is a kind of Person, every author is a person too.

## Doing things

- **Create a document.** Add a document from the sidebar, then write in the editor. Drag documents in the sidebar to nest them.
- **Create a collection.** Add a collection from the sidebar, or insert the "Collection view" block in a document and create one from there. Name it, then start adding properties.
- **Add properties.** Open the collection, add a property, and choose its type.
- **Add documents to a collection.** Add one from the table and fill in its properties inline, or open it to edit it in full.
- **Give a date an end.** Turn on "End date" in the date picker to set a start and an end, like a trip or a project. Filters for a day or a stretch of days match any range that overlaps them.
- **Switch layout.** Toggle between table, grid, list, and board to see the same documents differently. A board puts each document in a column by its Status, Select, or Multi-select value.
- **Link documents.** Add a Relation property, pick the collection it points to, then connect documents from either side.
- **Summarize with a rollup.** Add a Rollup property on top of a relation to count or total the related documents.
- **Add a trait.** Open a document and choose "Add trait" to give it that trait's properties; it shows up in the trait's collection too. You can also type `#` in the text and pick a trait. That leaves a mention behind; deleting the mention keeps the trait.
- **Remove a trait.** Open the menu on the trait's property group and choose "Remove trait". The document keeps its values for that trait's properties, and they come back if you add it again. A document that isn't in the sidebar lives only in its collections, so it always keeps at least one trait.
- **Name one document.** Open a collection's settings and set "Singular name" under Identity, like "Author" for Authors. Documents use it in their property groups and in "Add trait".
- **Make a trait a kind of another.** Open the collection, find "Kind of" in the settings sidebar, and pick the other trait. Every document with this trait gets that one too, including the ones that have it already. A trait that comes this way shows as "inherited from Author" and comes off only after the trait that brings it.
- **See every trait.** Open the Traits view from the sidebar to list the traits in your workspace, with how many documents have each one. Open a trait to go to its collection.
- **Make a to-do list.** Type `[]` and a space at the start of a line, or insert "To-do list". Click a checkbox or press Cmd+Enter (Ctrl+Enter on Windows) to tick it. Press Tab to nest an item. "Transform" in the list's block menu turns it back into a plain list. Published pages show which items are ticked.
- **Embed a collection.** Inside a document, insert the "Collection view" block to show a collection's documents in place.
- **Make something stand out.** Type `/callout` (or pick Note, Tip, or Warning) to add a tinted box with an icon. Change the icon and color from the toolbar, and put any blocks inside it.
- **Bookmark a link.** Paste a link on an empty line and pick Bookmark in the "Paste as" menu to show it as a card with the page's title, description and image. You can also insert the "Bookmark" block and paste the link there.
- **Publish.** Publish a document to render it on your public site with the active WordPress theme.

## Where your data lives

Cortext stores everything as WordPress posts and post meta. You can inspect it from the normal WordPress admin and export it the usual way. Deactivating Cortext, or deleting the plugin, leaves your content in place.

For the technical shape of the data, contributors can read the [data model notes](architecture/data-model.md).
