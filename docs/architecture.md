# Architecture

Cortext keeps its data in WordPress and puts a focused app on top. This page is the map; the notes it links to have the details. None of it is a public API contract yet.

## The pieces

-   **Storage.** Every document (page, collection or row) is a `crtxt_document` post. Properties are `crtxt_field` posts, and their values are post meta on each document. See the [data model](architecture/data-model.md).
-   **The app.** A full-screen React app inside wp-admin, with a sidebar, a block editor canvas for every document, and collection views built on DataViews. See the [shell](architecture/shell.md) and the [blocks](architecture/blocks.md) it allows.
-   **Public pages.** Published documents render through a thin plugin template. By default they take the Cortext look the site picks for readers, in place of the active theme's styles; the site can hand them back to its theme instead. See [theming](theming.md).
-   **Imports.** Notion pages and databases come in through Notion's API or an export file, and can be imported again to pick up changes. See [importing from Notion](architecture/importing-from-notion.md).
-   **Agents and automation.** Abilities for AI agents and other tools, WP-CLI commands, and the REST routes the app uses. See [agents and automation](architecture/abilities-and-cli.md).
-   **Desktop.** An Electron app that runs its own WordPress on PHP and SQLite. See the [desktop README](../apps/desktop/README.md) and [desktop decisions](desktop-decisions.md).
-   **Documents in a folder.** Behind an experiment, the desktop app also keeps every document as a Markdown file. See [keeping documents in a folder](architecture/markdown-folder.md).

Why things are shaped this way lives in the [decision log](decisions.md).
