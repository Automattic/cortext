# Desktop decisions

Running log for desktop-specific runtime and packaging decisions. Keep the detailed benchmark numbers in PR comments or artifacts unless they become stable product guidance.

## 2026-12-08 — Package Windows as a per-user NSIS installer

**Decision.** `apps/desktop` now declares a `win` target building `nsis` for
x64, alongside the existing macOS DMG and zip. It keeps electron-builder's
defaults of `oneClick: true` and `perMachine: false`, so Cortext installs into
`%LOCALAPPDATA%\Programs` for the current user without prompting for elevation.
The Windows icon comes from the existing 256x256 `assets/icon.png`, which
electron-builder converts to an ICO at build time, so there is no second icon
asset to keep in sync. `extraResources` selects the PHP runtime with a filter
over `runtime/bin` instead of naming the file, so one entry covers `php` on
macOS and `php.exe` on Windows. `nsis.artifactName` names the installer
`Cortext-Setup-<version>-x64.exe`. electron-builder's default name has spaces,
and for that name `latest.yml` points at a hyphenated one that only its own
GitHub publisher produces. Release assets here are uploaded with
`gh release upload`, so the file on disk has to match the feed.

**Why per-user and not per-machine.** Cortext ships its own PHP and extracts its
site into the user's data directory, so it has nothing to install for other
accounts. Per-user also keeps `electron-updater` able to apply NSIS updates
silently; a per-machine install would ask for elevation on every update.

**Out of scope, deliberately.** Signing, CI, and publishing are not here. #396
already verifies the Azure Artifact Signing setup on the Buildkite `windows`
queue, though nothing has been signed there yet, and that work attaches to a
real installer rather than being developed against a build that does not exist
yet. The auto-update feed for Windows (`latest.yml`
plus the installer and its blockmap) belongs with signing, since assets are only
uploaded once signature checks pass.

**Limitation.** Build on the target platform. electron-builder copies whichever
PHP binary is present, so a Windows package cross-built from macOS would carry
the macOS `php`. The release path builds each platform on its own agent, so this
only affects local experiments.

## 2026-07-30 — Harden and test the packaged Electron app

**Decision.** The dedicated `persist:cortext` session denies permissions by
default. HTTP and HTTPS frames may use fullscreen. Only the exact runtime origin
may write sanitized clipboard data. That origin and HTTPS embeds may use DRM
and third-party storage. Cortext blocks camera and microphone access, display
capture, location, notifications, clipboard reads, filesystem and device
access, input locks, requests to open external apps, and any permission it does
not recognize. The existing window-open and navigation handlers still control
external links.

Packaged builds turn off DevTools and remove "Toggle Developer Tools" from the
View menu. Application code lives in `app.asar`. Electron fuses disable Node
execution modes, Node environment and CLI inspector options, browser-process V8
snapshot loading, code outside `app.asar`, and extra `file://` privileges. They
also enable ASAR integrity checks. During packaged validation, `loadFile()`
failed with these ASAR and fuse settings. Cortext now serves loading and error
pages through an exact-match `cortext-shell://` handler in the dedicated
session, under a restrictive CSP.

After signing and notarizing the app, Buildkite reads the fuse settings from the
executable and checks the ASAR layout, bundled runtime files, and arm64 PHP
binary. It then starts the same `.app` with a temporary profile and update
checks disabled. The smoke test attaches only to Chromium's renderer through
CDP on loopback. It loads the canvas, confirms that a request without the token
gets `403`, checks that a second instance exits, and waits for Electron, PHP,
and the runtime port to shut down. Buildkite runs all of this before it uploads
the artifact.

**Why.** Tests launched from source skip `app.isPackaged`, ASAR paths, copied
resources, fuse bits, and the signed executable. Code signing and Gatekeeper can
accept an app that crashes on launch. The smoke test has already caught this
once: with extra file-protocol privileges disabled, the old `loadFile()` startup
path no longer worked.

**Deferred.** Cookie encryption remains disabled because enabling its fuse
migrates profiles in a way older builds cannot reverse. It needs a separate
rollout. This change leaves entitlements alone. HTTP and HTTPS embeds may still
render and use fullscreen; the Cortext origin and HTTPS embeds may also use DRM
and third-party storage. Only the smoke command enables loopback CDP, and the
test attaches to the renderer. Normal app launches do not open a debugging
port.

## 2026-07-28 — Give each desktop profile its own runtime origin

**Decision.** New desktop profiles take the first free loopback port in the
9403-9498 band and save it in that profile's settings. Later launches reuse it
so browser-backed preferences remain under a stable Chromium origin. If the saved port is occupied, Cortext scans the band again and
saves the new choice. Profiles upgraded from the fixed-port build try their
legacy port first to preserve the same origin-scoped data.

The PHP and experimental Caddy runtimes receive the selected origin through
their environment. A bootstrap defines `WP_HOME` and `WP_SITEURL` before the
preserved `wp-config.php` loads, so both new snapshots and existing sites
generate URLs for the active origin without replacing salts or user config.
Every runtime requires the exact loopback `Host`; an `Origin` header may be
absent, but if present it must match exactly. Caddy also binds explicitly to
`127.0.0.1`.

Only one Electron process may use a profile at a time. A second launch focuses
the existing window instead of starting another runtime against the same
SQLite database.

**Why the port is stable per profile, not per launch.** Chromium partitions
local storage by the complete origin, including the port. Rotating it on every
launch would make theme and layout preferences disappear. The per-launch authentication token remains the
security credential; the port is collision avoidance and origin scoping, not a
secret.

**Why a fixed band instead of asking the kernel.** Binding port 0 returns a port
from the ephemeral range (49152+ on macOS, 32768+ on Linux), which is the range
the kernel hands out for outbound sockets. That is the right answer for a port
that lives seconds and the wrong one for a port saved across launches: loopback
traffic from local servers, proxies and other apps churns through it constantly.
The 9403-9498 band is never handed out spontaneously, so only software that
explicitly binds there can take a saved port. When the whole band is occupied
Cortext still falls back to port 0, trading origin stability for starting at all.

**Collision trade-off.** If another process takes the saved port, moving the
profile to a new origin strands browser-only preferences under the old origin.
The user may need to re-enter those preferences.
WordPress settings and uploads are unaffected, but documents are only partly so:
blocks that embed uploaded media keep the previous origin in their markup and
nothing rewrites them, at save or at render, so those images need re-inserting.
That is a property of how block content stores URLs, not of the port change.

## 2026-07-24 — Authenticate every local runtime request

**Decision.** Each Electron launch generates a new random 256-bit token, keeps
it in memory, and passes it to the local runtime through its environment.
Every app window uses a dedicated Electron session. Its browser storage remains
persistent so theme, layout, and integration preferences survive restarts, but
the token is never stored there. HTTP caching is disabled, and cookies, service
workers, and Cache API data for the runtime are cleared at launch. The session
adds the token as an internal header to requests for the selected runtime origin
that come from a Cortext frame, reading the frame origin Chromium already
resolved instead of inferring trust from `Sec-Fetch-Site` or the current window
URL. Embedded third-party frames render, so the Embed block keeps working, but
they stay outside the boundary: origin inheritance covers frames nested inside
them and popups they open, and a request with no frame behind it, such as one
from a service worker, is never authenticated. External top-level links leave
the app through the system browser; an embedded frame cannot steer the app
window; document redirects to another origin are blocked; internal popups use
the same protected session. A request chain that leaves the runtime cannot
regain the token by redirecting back.

The PHP, FrankenPHP, and PHP-FPM runtime paths reject requests without the
matching token before serving WordPress or static files. Caddy then removes the
header before proxying to PHP and filters it from error logs. The benchmark
follows the same contract with its own ephemeral token and never includes it in
the recorded results. The loopback address remains unchanged; the runtime port
is selected per profile as documented above.

**Why.** The desktop-only autologin makes every accepted WordPress request an
administrator request. Requiring a per-launch secret prevents web pages and
accidental localhost clients from reaching that session just because they know
the port. The secret is not persisted, logged, or placed in a URL.

**Limit.** This is a boundary against browser-originated and accidental local
requests, not against hostile native software running as the same macOS user.
Such a process can already read the user's Cortext application data.

**Product boundary.** Desktop hides publishing and copy-link affordances, and
published localhost routes remain behind the same token. They are not shareable
in Safari or another client. Public publishing remains a feature of Cortext on
a WordPress web site.

**Migration note.** Moving from Electron's default session to the dedicated
partition resets existing browser-only desktop preferences once. The WordPress
database, documents, uploads, and application settings are unaffected.

## 2026-06-19 — In-place auto-updates over GitHub Releases

**Decision.** The signed desktop app now updates itself from GitHub Releases with `electron-updater`. The mac build ships both `dmg` and `zip`: users download the DMG for first install, while Squirrel.Mac installs the zip. The `github` publish config makes electron-builder write `latest-mac.yml` and `app-update.yml`, and Buildkite uploads the zip, blockmap, and `latest-mac.yml` to the same draft Release as the DMG. The plugin workflow still owns the Release; Buildkite only attaches desktop assets. Drafts remain hidden from the updater. Once a human publishes a Release, the installed app can pick it up. The app menu has one `autoInstallUpdates` checkbox plus a "Check for Updates..." / "Restart to Apply Update" item. On first launch after an app update, Cortext also refreshes the bundled WordPress and plugin code in the extracted site, preserving the SQLite database, uploads, and wp-config. WordPress handles any database upgrade on the next load.

**Why GitHub Releases and not a self-hosted feed.** WordPress Studio uses the same Squirrel path, but its feed comes from WordPress.com and the Apps CDN. Cortext does not have that infrastructure. Reading assets from GitHub Releases keeps the release path small: we already create the Release, sign the app, and upload assets there. We borrowed Studio's runtime behavior (state tracking, manual vs silent dialogs, move-to-Applications prompt, retrying transient network errors), not its feed. The version marker refresh follows the same idea: swap code, leave user data alone.

**Revisit when.** We ship Intel or universal builds, add beta/nightly channels, need wp-config migrations instead of carrying the old file forward, or replace the checkbox with a real preferences window.

## 2026-06-16 — Buildkite owns the signed macOS DMG

**Decision.** GitHub Actions prepares the plugin ZIP, validates the release milestone, writes release notes, and creates or updates the draft GitHub Release. Buildkite is the only macOS DMG publisher: the release tag build builds the bundled PHP runtime and distribution snapshot, runs electron-builder, signs and notarizes the app, verifies the signed app, and uploads the DMG to the same draft Release.

**Why.** Keeping the desktop artifact in one CI system avoids two automation paths racing to build or upload the same DMG. Buildkite also has the macOS signing and notarization environment needed for the release artifact.

**Revisit when.** Desktop releases need additional architectures, auto-update artifacts, or a different release owner.

## 2026-06-02 — Package the desktop app as an unsigned arm64 DMG

**Decision.** `apps/desktop` packages to a macOS DMG with electron-builder. `npm --prefix apps/desktop run dist` runs the build against a `build` block in `package.json`: appId `com.automattic.cortext`, product name `Cortext`, a single arm64 `dmg` target, `identity: null` so it is unsigned, and `snapshot.zip` plus `runtime/bin/php` listed as `extraResources`. The output lands in `apps/desktop/dist`. `main.js` reads the bundled snapshot and PHP from `process.resourcesPath` when `app.isPackaged`, and DevTools stay closed in the packaged build. The distribution snapshot is built with `CORTEXT_DESKTOP_DISTRIBUTION=1`, which ships only the autologin mu-plugin and drops the timing and runtime-probe ones; the autologin mu-plugin is now inert unless `CORTEXT_DESKTOP` is defined.

**Release flow.** This original GitHub Actions desktop release flow was superseded by the 2026-06-16 Buildkite release flow. `release.yml` still handles the release milestone, version bump, plugin ZIP, notes, draft GitHub Release, and milestone finalization. Buildkite is now the only desktop DMG publisher: release tag builds sign, notarize, verify, and upload the DMG to the same Release. The shipped app checks GitHub Releases on launch and links to the download when a newer version exists; installing updates in place is not done, since that needs Squirrel.Mac.

**Why unsigned and arm64 only.** This is an alpha for technical testers, so we skip the Apple Developer ID, signing, and notarization for now and live with the Open Anyway step on first launch. arm64 is the only target because static-php-cli does not cross-compile on macOS, so a second architecture means a second native runner.

**Revisit when.** We have an Apple Developer ID and want a signed, notarized build (which is also what unblocks in-place updates), an Intel or universal build earns its second runner, or a Homebrew cask is worth adding.

## 2026-05-18 — Desktop startup avoids WordPress work in readiness checks

**Decision.** The desktop runtime checks readiness with a static WordPress asset, not `wp-admin`. The generated desktop `wp-config.php` also sets `DISABLE_WP_CRON` to `true`.

**Why.** Readiness should only prove that the local server is accepting requests. Loading `wp-admin` does real WordPress work before the window navigates. In a fresh single-worker `php -S` snapshot, that path can trigger WP-Cron. Cron then makes an HTTP loopback request to the same local server and waits behind the current request until PHP times out. That was enough to send the Electron smoke test to `error.html`, even though the app loaded manually once the timeout cleared.

**Trade-off.** Desktop snapshots no longer run WP-Cron automatically. That is fine for the local single-user app: scheduled publishing, background update checks, and cron-style jobs are not part of the v1 desktop flow. Startup is more predictable without self-HTTP work.

**Revisit when.** Cortext desktop needs scheduled jobs, sync, import/export queues, or any feature that depends on WordPress cron semantics. If that happens, use an explicit job runner or a separate controlled process. Do not hang it off startup readiness.

## 2026-05-18 — Merge the desktop runtime baseline before deeper PHP tuning

**Decision.** Merge the runtime baseline first: bundled-PHP discovery, `php -S` workers, runtime flags, and the benchmark harness. Leave detailed benchmark results in the PR discussion and deeper PHP tuning for follow-up PRs.

**Why.** This branch already changes process lifecycle and packaging assumptions. It is enough to review on its own. The Library workflow bottleneck is request concurrency, and static PHP with `PHP_CLI_SERVER_WORKERS=4` gets the useful win without making FrankenPHP or PHP-FPM the default. The remaining ideas need separate proof: file cache changes cold/warm start behavior, APCu has coherency risk across workers, preload changes boot behavior, and JIT requires a new PHP build because the current static binary was compiled without OPcache JIT.

**Follow-up order.** After merge, measure each idea against the merged baseline:

-   OPcache `file_cache` first, because it is runtime-configurable and does not need a PHP rebuild.
-   Request/query profiling for the Library workflow before adding object cache, so we know whether APCu is fixing real repeated reads or just adding cache coherency risk across CLI server workers.
-   Preload or targeted `opcache_compile_file()` only after the hot PHP files are known from profiling.
-   A JIT-enabled PHP rebuild last. If tested, verify `opcache_get_status()['jit']['buffer_used'] > 0` after warmup and measure memory at 4 and 8 workers.

**Not in this branch.** Do not make FrankenPHP the default, do not switch v1 desktop back to Playground/WASM, and do not bundle PHP-FPM/Caddy unless a follow-up benchmark shows a real Library workflow win that justifies the packaging cost.

**Trade-off.** This branch is not the final performance ceiling. Follow-up work should measure each optimization independently and keep only changes that move the real Library workflow. Single-endpoint p50 wins are not enough.

**Revisit when.** The runtime baseline is merged, the PHP bundle build is automated for supported architectures, or the Library workflow is still too slow after worker concurrency is enabled.

## 2026-05-15 — Desktop keeps `php -S`, but PHP bundling needs a tuned build

**Decision.** Keep `php -S` as the default desktop runtime. The app and snapshot builder now prefer `apps/desktop/runtime/bin/php` when present, so a signed app can run without PHP installed on the user's machine. The current packaging candidate is a custom static PHP 8.5 CLI bundle with OPcache and `CORTEXT_PHP_CLI_SERVER_WORKERS=4`. FrankenPHP worker mode and PHP-FPM + Caddy stay as spike paths behind `CORTEXT_RUNTIME`.

**Why.** The local benchmark runs did not give us a reason to leave `php -S`. Endpoint timings were close across system PHP, bundled static PHP, and PHP-FPM + Caddy. FrankenPHP did not win the endpoint benchmark either, though it helped show the real issue: Library hydrates several DataViews, and row detail opens trigger more requests. One-worker `php -S` serializes too much of that burst. `PHP_CLI_SERVER_WORKERS=4` gives the static PHP CLI bundle the needed concurrency without Caddy or a long-running WordPress worker. The detailed numbers live in the PR discussion rather than committed docs.

Reviewers can exercise the bundled paths without committing binaries by running `npm --prefix apps/desktop run runtime:php` or `npm --prefix apps/desktop run runtime:franken`; both commands write ignored files under `apps/desktop/runtime/bin/`.

**Trade-off.** Desktop still needs a reproducible PHP artifact before signed/notarized distribution. The packaging PR should build the custom PHP CLI for arm64 and x64, verify checksums, copy the selected binary into the Electron bundle, and run the smoke test on a machine without PHP on `PATH`.

**Revisit when.** The custom PHP bundle regresses on another architecture, a WordPress-safe worker adapter exists, FrankenPHP publishes a smaller/checksummed macOS bundle, or a static PHP-FPM bundle proves substantially faster with production-equivalent PHP binaries.

## 2026-05-15 — Desktop app runs on native PHP, not Playground

**Decision.** The Electron desktop app starts the bundled site with `php -S` and a `wp-content/db.php` SQLite drop-in. It no longer starts `wp-playground-cli`. The build pipeline downloads and installs WordPress directly with wp-cli, then activates the plugin and seeds demo data.

**Why.** On the same machine and workspace, Playground REST endpoints took ~600-1000 ms per request. Native PHP took ~30-60 ms. Shell paint dropped from ~1 s to ~80 ms. With the seed dataset open in DataViews, that is the difference between "this needs work" and "this is fine".

**Trade-off.** The desktop app needs PHP at runtime. In development that can be `apps/desktop/runtime/bin/php`, `CORTEXT_PHP_BIN`, or `php` on `PATH`. The signed app should bundle PHP per architecture.

**Revisit when.** We bundle PHP for distribution, or another runtime gives us the same packaging story without giving up native-PHP performance.
