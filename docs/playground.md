# Playground

Cortext has two WordPress Playground blueprints:

-   `assets/wordpress-org/blueprints/blueprint.json` installs the latest stable
    Cortext release from WordPress.org. The README's "latest release" link and the
    plugin's Preview button on WordPress.org use it.
-   `playground/gallery/blueprint.json` installs a bundled `./cortext.zip`. The
    README's "main" link, PR previews and the `WordPress/blueprints` gallery use
    it, since each of them ships its own build of the plugin.

## Latest release

The README's "latest release" link loads:

```text
https://playground.wordpress.net/?blueprint-url=https://raw.githubusercontent.com/Automattic/cortext/main/assets/wordpress-org/blueprints/blueprint.json
```

That link loads `assets/wordpress-org/blueprints/blueprint.json`, which installs
Cortext from the WordPress.org plugin directory:

```text
pluginData.resource: wordpress.org/plugins
pluginData.slug: cortext
```

The demo follows whatever version is currently stable on WordPress.org.

### Sample library

`wp cortext seed` takes about half of the time a demo needs to open, so this one
adds the same samples from `playground/samples/library.zip`, made in advance. The
demo on cortext.digital uses the same file. Both read it from `main`, so a new
library is live as soon as it's merged.

The library has the rows and images the seeder adds and nothing else of the site
it was made on. Adding it moves its dates to the current week, and Cortext runs
its usual upgrade steps on it, so a library made with an older version works with
newer ones.

Make it again before a release if the samples changed, and merge the result:

```bash
composer install
pnpm run demo:samples
```

"Prepare release" stops if it's out of date, on dry runs too. Pull requests that
change the samples don't need to update it. When the library has samples that the
installed Cortext doesn't have yet, such as between that merge and the release,
the demo runs the seeder instead: it takes longer, but shows the right samples.
It does the same if the library can't be downloaded or added.

## WordPress.org preview

The plugin directory looks for a blueprint at
`assets/blueprints/blueprint.json` in the WordPress.org SVN repository. In this
repo, that source file lives at
`assets/wordpress-org/blueprints/blueprint.json` and is deployed with the other
WordPress.org assets.

After the file is live, enable the public Preview button from the plugin's
Advanced view.

## Development version

The README's "main" link opens the newest build of `main`:

```text
https://playground.wordpress.net/?blueprint-url=https://playground.wordpress.net/plugin-proxy.php?org=Automattic&repo=cortext&workflow=Playground%20Preview&artifact=cortext-playground-main&branch=main
```

(The README URL-encodes the `blueprint-url` value.) The `Playground Preview`
workflow runs on every push to `main` and uploads the bundle as
`cortext-playground-main`, kept for 90 days. PR builds use a different artifact
name on purpose: the proxy finds the `main` build by branch name, and a PR
opened from a fork's own `main` branch would otherwise match it.

## PR previews

The `Playground Preview` workflow builds the plugin ZIP for every pull request
and uploads it with `playground/gallery/blueprint.json` as the
`cortext-playground` artifact. Together they form a blueprint bundle. A bot
comment on the PR links to:

```text
https://playground.wordpress.net/?blueprint-url=https://playground.wordpress.net/plugin-proxy.php?org=Automattic&repo=cortext&workflow=Playground%20Preview&artifact=cortext-playground&pr=<number>
```

(The comment URL-encodes the `blueprint-url` value.) PR previews add a step that
turns the tour off for `admin`, so they open straight on the change without the
welcome; the build of `main` keeps it. Playground's plugin proxy
serves the latest artifact from the PR's branch, so the link always opens the
newest build. The proxy looks up the workflow and artifact by name, so renaming
either one breaks the links on open PRs. Artifacts expire after 14 days; push
again to get a fresh one.

PRs from forks still get the artifact, but no comment, because their token can't
write to the PR.

## Gallery submission

Build the plugin ZIP:

```bash
pnpm run build:zip
```

Then copy these files into `blueprints/cortext/` in a fork of
`WordPress/blueprints`:

-   `playground/gallery/blueprint.json`
-   `playground/gallery/screenshot.jpg`
-   `dist/cortext.zip`, renamed to `cortext.zip`

Regenerate `screenshot.jpg` from a working Playground run before opening the
gallery PR.

## Checks

Validate the blueprints:

```bash
jq empty assets/wordpress-org/blueprints/blueprint.json playground/gallery/blueprint.json
```

The release workflow checks the ZIP contents in its run summary. For a local
spot check:

```bash
unzip -l dist/cortext.zip | less
```

The ZIP should include runtime files such as `cortext/cortext.php`,
`cortext/vendor/autoload.php`, `cortext/build/index.js`, and
`cortext/readme.txt`. It should not include source, test, or tooling paths such
as `src/`, `tests/`, `apps/`, `.github/`, `node_modules/`, `composer.lock`, or
`package.json`.
