# Glossary

The words Cortext uses in its interface. Check here before adding or changing a user-facing string; [Contributing](../CONTRIBUTING.md#interface-text) covers how to write it. [Using Cortext](using-cortext.md) explains the same ideas for people using the app.

## Terms

| Term       | What it means                                                                                            | Notes                                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document   | Anything in Cortext, including collections and what they hold.                                           | The default word. Not "page", "row", "item", "entry", or "record".                                                                                                                 |
| Collection | A document that defines properties and holds other documents.                                            | Name it only when it behaves differently, such as defining properties or taking its documents with it to Trash. Not "database" or "table"; "database" is fine as a search keyword. |
| Property   | A typed slot that a collection defines, such as Price or Status, and its value on each document.         | The same word in the table, on the document, and in formulas (`prop()`). Not "field", "column", or "attribute". The code, REST API, and wp-admin keep saying "field".              |
| Relation   | A property that links documents across collections.                                                      |                                                                                                                                                                                    |
| Rollup     | A property that calculates something from the documents a relation points to.                            |                                                                                                                                                                                    |
| Trait      | A collection applied to a document: it puts the document in that collection and gives it its properties. | A document can have several. The actions are "Add trait" and "Remove trait". Not "tag", "type", or "membership".                                                                   |
| Kind of    | A collection setting that says its documents also belong to another collection.                          | "Authors is a kind of People." Not "parent" or "extends". A trait that comes this way shows as "inherited from Authors".                                                           |
| Archive    | Keeps a document read only, out of the sidebar and search, in the Archived view.                         | The way back is "Unarchive". "Restore" is only for Trash.                                                                                                                          |
| Trash      | Where documents go before they are deleted for good.                                                     | A proper noun: "Move to Trash", "in Trash", never "the trash".                                                                                                                     |

## Known gaps

DataViews labels its table header item "Hide column". Cortext renames it to "Hide in view" with a translation filter in `src/components/dataViewsFieldTerms.js`. The lasting fix belongs upstream in `@wordpress/dataviews`, and the filter goes away with it.
