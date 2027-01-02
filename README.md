![Cortext](assets/brand/banner.png)

# Cortext

**Try Cortext:** [![Latest release in Playground](https://img.shields.io/badge/Playground-latest_release-3858E9?logo=wordpress&logoColor=white&style=flat-square)](https://playground.wordpress.net/?blueprint-url=https://raw.githubusercontent.com/Automattic/cortext/main/assets/wordpress-org/blueprints/blueprint.json) [![Development version in Playground](https://img.shields.io/badge/Playground-main-3858E9?logo=wordpress&logoColor=white&style=flat-square)](https://playground.wordpress.net/?blueprint-url=https%3A%2F%2Fplayground.wordpress.net%2Fplugin-proxy.php%3Forg%3DAutomattic%26repo%3Dcortext%26workflow%3DPlayground%2520Preview%26artifact%3Dcortext-playground-main%26branch%3Dmain) [![Open in WordPress Studio](https://img.shields.io/badge/Open_in-WordPress_Studio-3858E9?logo=wordpress&logoColor=white&style=flat-square)](https://wp.com/open?deep_link=add-site%3Fblueprint_url%3Dhttps%253A%252F%252Fraw.githubusercontent.com%252FAutomattic%252Fcortext%252Fmain%252Fassets%252Fwordpress-org%252Fblueprints%252Fblueprint.json)<br>
**WordPress plugin:** [![Version](https://img.shields.io/wordpress/plugin/v/cortext?label=version&style=flat-square)](https://wordpress.org/plugins/cortext/) [![Requires WordPress](https://img.shields.io/wordpress/plugin/wp-version/cortext?label=WordPress&logo=wordpress&logoColor=white&style=flat-square)](https://wordpress.org/plugins/cortext/) [![Requires PHP](https://img.shields.io/wordpress/plugin/required-php/cortext?label=PHP&logo=php&logoColor=white&style=flat-square)](https://wordpress.org/plugins/cortext/) [![License: GPL-2.0-or-later](https://img.shields.io/badge/license-GPL--2.0--or--later-blue?style=flat-square)](LICENSE) [![Download Cortext from WordPress.org](https://img.shields.io/badge/Download-WordPress.org-21759B?logo=wordpress&logoColor=white&style=flat-square)](https://wordpress.org/plugins/cortext/)<br>
**Desktop app:** [![Download Cortext for macOS on Apple Silicon](https://img.shields.io/badge/macOS-Apple_Silicon-000000?logo=apple&logoColor=white&style=flat-square)](https://github.com/Automattic/cortext/releases/latest)

> [!WARNING]
> Cortext is an early beta. Try it somewhere low-stakes first, and don't make it the only home for important work yet.

Cortext is a knowledge base that lives in WordPress. You write nested documents in the block editor, keep structured records in collections with typed properties, link them with relations and rollups, and see them as a table, grid, list, board or calendar. Anything you write can go public, in Cortext's look or your site's theme.

## Why WordPress

Your knowledge should outlive the tool you write it in. WordPress already does the hard parts: you own the data, it runs anywhere, it exports, it publishes, and its storage is plain enough to read without Cortext. Every document is a post and every property value is post meta, so deactivating or deleting Cortext leaves your content where it was.

## Try it

-   **In your browser:** the Playground badges above open a seeded workspace, either the latest release or the newest build of `main`. Nothing to install.
-   **On your site:** in wp-admin, go to Plugins, then Add New, search for "Cortext", install and activate it. Cortext needs WordPress 7.2+ and PHP 8.1+.
-   **On your own server:** with Docker, one file sets up WordPress, Cortext and https. See [Hosting Cortext with Docker](docs/self-hosting.md).
-   **On your Mac:** download the desktop app from [GitHub Releases](https://github.com/Automattic/cortext/releases/latest). It bundles its own WordPress, so there's no server to set up. Apple Silicon only for now.

Coming from Notion? Cortext imports your pages and databases, either through Notion's API or from an export file.

## Docs

### Using Cortext

-   [Using Cortext](docs/using-cortext.md): documents, collections, properties, traits, and how to get things done.
-   [Hosting Cortext with Docker](docs/self-hosting.md): put your own Cortext online, back it up, and keep it up to date.
-   [Glossary](docs/glossary.md): the words Cortext uses, and the ones it avoids.

### Contributing

-   [Contributing](CONTRIBUTING.md): pull requests, interface text, and checks.
-   [Getting started](docs/getting-started.md): set up from source, run, test.
-   [Vision and principles](docs/vision.md): what drives the design.
-   [Architecture](docs/architecture.md): how the pieces fit, with links to the data model, the shell, blocks and the Notion importer.
-   [Agents and automation](docs/architecture/abilities-and-cli.md): abilities, WP-CLI commands, and the REST API.
-   [Theming](docs/theming.md): looks, palettes, interface and document styles, and how published documents look.
-   [Decisions](docs/decisions.md) and [desktop decisions](docs/desktop-decisions.md): why things are the way they are.

### Maintaining

-   [Release process](docs/release.md): milestones, labels, and shipping to WordPress.org and the desktop.
-   [Playground](docs/playground.md): the demo links, PR previews, and the blueprint gallery.
-   [Tech debt](docs/tech-debt.md): workarounds waiting on upstream fixes.
-   [Desktop app](apps/desktop/README.md): building and running the Mac app.

## Development

```sh
./scripts/setup.sh   # install dependencies and pick a port for this worktree
./scripts/run.sh     # start wp-env, seed sample content, and watch the JS
./scripts/archive.sh # stop this worktree's wp-env
```

It runs on Docker through wp-env. Each worktree gets its own ports, so several branches (or agents) can run side by side. [Getting started](docs/getting-started.md) has the rest of the commands.
