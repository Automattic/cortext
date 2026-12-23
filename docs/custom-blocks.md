# Making a custom block

A custom block shows a collection your own way: a chart, a progress tracker, a countdown. It's a web page with everything in one file, plus a small file that says what it reads. [`examples/custom-blocks/progress-tracker`](../examples/custom-blocks/progress-tracker) is a complete one.

This is a prototype. The format may change.

## The two files

`cortext-block.json` describes the block:

```json
{
	"name": "progress-tracker",
	"title": "Progress tracker",
	"description": "How much of a collection is done, by status.",
	"version": "1.0.0",
	"entry": "index.html",
	"properties": [
		{
			"key": "status",
			"label": "Status",
			"types": [ "select", "checkbox" ],
			"required": true
		}
	]
}
```

-   `name` has lowercase letters, numbers and hyphens, and never changes: an update is the same `name` from the same address.
-   `properties` is everything the block can read besides titles, up to 8. The person adding the block picks a property of their collection for each. `types` can have `text`, `number`, `select`, `multiselect`, `checkbox`, `date` and `datetime`.

`index.html` is the block. Keep its scripts and styles inline and its images as `data:` addresses: nothing loads from the network. Each file can have up to 256 KB. React and other libraries work once a bundler inlines them.

## Reading the collection

Cortext adds `window.cortext` before your code runs. `onUpdate` calls you with the data now, and again whenever a document, a setting or the theme changes:

```js
cortext.onUpdate( ( { collection, properties, documents, total } ) => {
	// collection: { title: 'Tasks' }
	// properties.status: { label, type, options: [ { value, label, color, group } ] }
	// documents: [ { title: 'Book a van', properties: { status: 'Done' } } ]
} );
```

-   A property nobody picked is missing from `properties`.
-   `documents` stops at 1000. When `total` is higher, say that you're showing part of the collection.
-   `group` is `todo`, `in_progress` or `done` for a Status, and `null` for other selects.
-   Titles and values are text people typed. Put them in the page with `textContent`, not `innerHTML`.

Colors follow the theme through `--cortext-text`, `--cortext-text-muted`, `--cortext-accent`, `--cortext-danger`, `--cortext-canvas-surface`, `--cortext-canvas-border`, and `--cortext-option-<color>-fg` and `-bg` for the color of an option. The frame grows with your content, so don't set a height on `html`.

## Publishing and updating

Put both files in one folder on any web host, such as a Space on Spacefast. Anyone with the link has to be able to open them, since Cortext downloads them from your site's server. Then insert "Custom block" in a document and paste the link.

Cortext runs its own copy. To update, publish the new files at the same address with a higher `version`; whoever manages the site picks "Check for updates" and sees what changed in what it reads. The version it replaces stays, one click away.

## What a block can't do

It runs in an isolated frame without network access. It can't change documents, read others, see who's looking, open links or keep anything between visits.

This keeps mistakes and curious code in. It isn't a guarantee against a block written to do harm: in Chromium one can still open a WebRTC connection from a nested frame, and in WebKit a `preconnect` link still reaches its host. Add blocks from people you trust.
