# Desktop decisions

Running log for desktop-specific runtime and packaging decisions. Keep the detailed benchmark numbers in PR comments or artifacts unless they become stable product guidance.

## 2026-12-29: Put the site on the computer's time zone, once

**Decision.** The app passes the computer's time zone to PHP. The first request
sets it as the site's, unless someone already chose one in WordPress, and
converts the times saved until then, which were typed on the computer's clock
but saved as UTC: 10:00 stays 10:00. Saved views' filters go too. It's all one
database transaction, with the option that says it's done inside, so a
conversion that's cut short changes nothing and starts over, and one that ends
never runs again. The old values stay in the `cortext_time_zone_backup` table.
Later changes of the computer's time zone are ignored.

**Why.** With the site on UTC, a created date or an imported time showed
another hour, and "today" changed at one or two in the morning in Madrid.
Following the computer on a trip isn't safe: dates with a time are saved as
moments, so a dentist at 10:00 would become 04:00 in New York, and a midnight
would move to the day before.

**Trade-off.** Someone who moves to another country keeps the old time zone, and
the app has no setting for it yet. Times that came from an import and nobody
edited were right already, so their moment is kept and the hour shown changes to
the right one. The same goes for times a default of today filled in: the
property has that default now and the time is within two seconds of the
document's creation. If the default was removed since, or filled in a document
that was added to the collection later, the time counts as typed and keeps the
hour it shows. An imported time at exactly midnight UTC can't be told from a day
without a time, so it keeps showing midnight. Default values aren't converted:
the browser saved them on the computer's clock. If the first launch happens
during a trip, the site gets that place's time zone.

**Revisit when.** The app can ask whether to change it when the computer's time
zone changes.

## 2026-12-25: Keep the key for saved secrets behind the keychain

**Decision.** Each profile has a random key that encrypts the secrets in its
database, like the Notion token. The app saves the key in `settings.json`,
encrypted with Electron's `safeStorage`, whose own password is in the macOS
keychain, and gives it to PHP when it starts. Without the keychain PHP gets no
key: a secret saved then lasts until the app closes, and a token saved by an
older version stays as it was until there is a key.

**Why.** The site's salts can't be the key. The app changes them on every
launch, and the ones in `wp-config.php` come with the download, so they're the
same for everybody.

**Trade-off.** The key travels in PHP's environment, like the runtime token, so
a program running as the same person can read it. The keychain protects copies
of the profile, not a Mac that is already compromised. Moving the profile to
another Mac without its keychain means entering the secrets again. Dev runs use
a mock keychain, since macOS asks for permission again whenever the Electron
binary changes.

**Revisit when.** PHP can ask the app for the key without the environment.

## 2026-12-23: Keep SQLite's planner statistics up to date

**Decision.** After each start, and every 10 minutes while it's open, the app
runs `ANALYZE` in a short PHP process of its own, reading about 400 rows per
index and all of `wp_term_taxonomy`. It only runs with the default `php -S`
runtime.

**Why.** Without statistics, SQLite guesses which index to use, and in a large
workspace it often picked one that read every document. The server answers one
request at a time, so doing this inside a request would make the next one wait.
`PRAGMA optimize`, which SQLite recommends, does nothing on a new connection
before SQLite 3.46, and the bundled PHP has 3.45.2.

**Trade-off.** A few queries choose a slightly slower index. The limit isn't
only for speed: reading 100 or 200 rows, or whole indexes, gave worse plans at
10,000 documents, and 700 or more slowed search down at 100,000. The term table
is read whole because its first rows hide how many terms the mentions have,
which left Trash and Archived slow when the biggest collections weren't the
oldest. The first session with this version starts without statistics, and a
large import can run on the old ones for up to 10 minutes.

**Revisit when.** The bundled PHP moves to SQLite 3.46 or later, or Cortext's
indexes or main queries change.

## 2026-12-23: Answer several requests at once

**Decision.** On macOS and Linux, `php -S` forks two workers. With the process
that forks them, three answer requests. Windows can't fork, so it keeps one.
Quitting waits for all of them, even when the first one has crashed. If the app
itself crashes, a small shell process notices and stops PHP.

**Why.** Opening the app makes about 40 requests, and one process answers them
one by one. SQLite allows many readers and one writer, and a write waits up to
10 seconds for its turn. Four workers used another 100 MB and weren't faster.

Workers were on for ten days in August 2026 and turned off because the packaged
app sometimes opened to an empty canvas. They weren't the cause. If the browser
delayed the first page transition, a document that loaded sooner was dropped.
It happened with one process too, and #474 fixed it.

**Trade-off.** About 110 MB more memory.

## 2026-12-23: Ask before an AI tool reads, and hide documents in the database

**Decision.** A tool needs the person's answer before its first read. Answers and activity live in files next to the site, not in its database, so the relay can check them without opening WordPress. A tool is recognized by who signed its program or, without a signature, by its file. When neither can be told, as on Windows, it asks every session. A document can be hidden from every tool, and a tool can be limited to chosen documents.

**The switch lives there too.** The one in Settings, off until someone turns it on, is saved in `state.json`, and a file without it means off. Like the answers, the relay reads it before opening WordPress and again before an answer leaves, so turning it off also holds back an answer in progress. Turning it back on doesn't ask again about the apps already allowed.

**How hiding works.** `AiReach` puts temporary SQLite views in front of the posts, post meta, term relationships and field index tables, without the documents out of reach, and makes the connection read-only. It only does so in a message's own process. A hidden document can show through relations, rollups, formulas, mentions, counts and filters, and checking each of them would miss the next one. Formulas are calculated again from what the tool can reach, and read-only keeps those partial results from replacing the saved ones. Each message reads the site as it was at one moment, so something the app saves halfway can't slip in.

**Several processes at once.** The app answers with more than one PHP process, and each connected tool runs its own, so all of them share the files. Every change to `state.json` happens under one lock and replaces the file whole. Before an answer leaves, the relay checks again: if the person stopped the tool, changed what it can read or hid a document meanwhile, the answer isn't sent. The page sends its changes one at a time, in order.

**Trade-off.** It depends on the desktop site using SQLite, so it doesn't cover connections over the web. On 20000 documents with 60 hidden, it added about 50 ms to a message, and 150 ms to a search. A formula that reads other documents can't be filtered or sorted by while something is hidden. A program running as the same user can still read the database file directly: this limits what tools do through Cortext, not what programs on the computer can do.

**How the app finds out.** Electron watches the folder and tells the page, so nothing asks while nothing happens. A page that hears nothing checks every 30 seconds, and only while a tool is connected.

**Revisit when.** AI tools can make changes, which can't work on a read-only connection, or the web needs hiding too.

## 2026-12-23: Move to Electron 45 and require macOS 13

**Decision.** The desktop app moves from Electron 42, which stopped getting
security fixes on 20 October 2026, to Electron 45, supported until 27 April
2027. Electron 44 and later don't run on macOS 12, so the app now requires
macOS 13. The release build adds `minimumSystemVersion: 22.0.0` to
`latest-mac.yml`. The updater compares it with the kernel version, and Darwin 22
is macOS 13, so installed apps on macOS 12 stay on their version.

**Why.** Electron supports its latest three major versions. 44 also drops macOS
12 and loses support eight weeks earlier, and 43 loses it in January 2027.
Without the line in the feed, the updater would replace a working app on macOS
12 with one that can't open.

**Trade-off.** On macOS 12, "Check for Updates…" says Cortext is up to date.

## 2026-12-22: Connect AI tools to the desktop site through short PHP processes

**Decision.** An AI tool on the same computer reaches the desktop site over MCP by starting `runtime/mcp/relay.php` with the bundled PHP. The relay stays running with the tool but never opens WordPress. For each message it runs `message.php`, which loads the site, answers through WordPress's MCP Adapter and ends. The adapter plugin ships in the snapshot, pinned to a version, and a mu-plugin loads it only in those processes. While `refreshSiteIfOutdated()` copies the data and swaps the site's folder, it holds a file lock that every message also takes.

**Why not the local server.** It only runs while Cortext is open, and it rejects anything without a token that changes on every launch. Standard input and output works with the app closed and doesn't open a port.

**Why one process per message.** An app update replaces the WordPress folder and copies the database. A process that stayed open would keep writing to the old copy, and the AI tool would hear that its change was saved. On Windows an open database would also stop the folder from being renamed.

**Why a lock held by PHP.** Without it, a change saved between the copy of the database and the swap is lost. PHP's `flock()` is released by the system if either side stops halfway, so nothing has to clean up after a crash. Node has no equivalent, so the app runs `hold.php` for the duration. If a message takes more than ten seconds, the app gives up on the refresh and tries again on the next launch.

**What it offers.** Only the Cortext tools that read. The desktop site exists for Cortext, so WordPress's own abilities would only add ways to get lost. On the web, where the connection belongs to the site, they stay.

**Off until someone turns it on.** The tools stay listed while it's off, and each call gets a refusal that says why. An AI tool asks for the list once, when it starts, so a shorter list would stay short after turning it on.

**Trade-off.** Every message pays for loading WordPress: about 0.5 s of processor time with the bundled PHP on the sample site, almost all of it compiling code. In the same test an OPcache file cache brought it down to 0.13 s, for 35 MB on disk, so that's the first thing to try if it feels slow. Messages are answered one at a time, so a slow one holds up the rest, and canceling one doesn't stop it. The lock covers crashes and killed processes, not a power cut right after an update.

`message.php` also relies on `StdioServerBridge`, which the adapter offers as part of its WP-CLI command, so moving to another adapter version needs a check. Bundling WP-CLI would avoid that, but it adds almost 6 MB and keeps one process open for the whole session.

**Revisit when.** WordPress includes an MCP server, or the adapter documents a way to serve standard input and output without WP-CLI.

## 2026-07-30: Harden and test the packaged Electron app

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

## 2026-07-28: Give each desktop profile its own runtime origin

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

## 2026-07-24: Authenticate every local runtime request

**Decision.** Each Electron launch generates a new random 256-bit token, keeps
it in memory, and passes it to the local runtime through its environment.
Every app window uses a dedicated Electron session. Its browser storage remains
persistent so theme, layout, and integration preferences survive restarts, but
the token is never stored there. HTTP caching is disabled, and cookies, service
workers, and Cache API data for the runtime are cleared at launch. The session
adds the token as an internal header to requests for the selected runtime origin
that come from a Cortext frame. Both the frame origin Chromium resolved and
`Sec-Fetch-Site` must point to Cortext; the current window URL is never enough.
Downloads carry no `Sec-Fetch-Site`, so they only get the token when they start
in the top frame. Embedded third-party frames render, so the Embed block keeps
working, but they stay outside the boundary: origin inheritance covers frames
nested inside them and popups they open, and a request with no frame behind it,
such as one from a service worker, is never authenticated. External top-level
links leave the app through the system browser; an embedded frame cannot steer
the app window; document redirects to another origin are blocked; internal
popups use the same protected session. A request chain that leaves the runtime
cannot regain the token by redirecting back.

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

## 2026-06-19: In-place auto-updates over GitHub Releases

**Decision.** The signed desktop app now updates itself from GitHub Releases with `electron-updater`. The mac build ships both `dmg` and `zip`: users download the DMG for first install, while Squirrel.Mac installs the zip. The `github` publish config makes electron-builder write `latest-mac.yml` and `app-update.yml`, and Buildkite uploads the zip, blockmap, and `latest-mac.yml` to the same draft Release as the DMG. The plugin workflow still owns the Release; Buildkite only attaches desktop assets. Drafts remain hidden from the updater. Once a human publishes a Release, the installed app can pick it up. The app menu has one `autoInstallUpdates` checkbox plus a "Check for Updates..." / "Restart to Apply Update" item. On first launch after an app update, Cortext also refreshes the bundled WordPress and plugin code in the extracted site, preserving the SQLite database, uploads, and wp-config. WordPress handles any database upgrade on the next load.

**Why GitHub Releases and not a self-hosted feed.** WordPress Studio uses the same Squirrel path, but its feed comes from WordPress.com and the Apps CDN. Cortext does not have that infrastructure. Reading assets from GitHub Releases keeps the release path small: we already create the Release, sign the app, and upload assets there. We borrowed Studio's runtime behavior (state tracking, manual vs silent dialogs, move-to-Applications prompt, retrying transient network errors), not its feed. The version marker refresh follows the same idea: swap code, leave user data alone.

**Revisit when.** We ship Intel or universal builds, add beta/nightly channels, need wp-config migrations instead of carrying the old file forward, or replace the checkbox with a real preferences window.

## 2026-06-16: Buildkite owns the signed macOS DMG

**Decision.** GitHub Actions prepares the plugin ZIP, validates the release milestone, writes release notes, and creates or updates the draft GitHub Release. Buildkite is the only macOS DMG publisher: the release tag build builds the bundled PHP runtime and distribution snapshot, runs electron-builder, signs and notarizes the app, verifies the signed app, and uploads the DMG to the same draft Release.

**Why.** Keeping the desktop artifact in one CI system avoids two automation paths racing to build or upload the same DMG. Buildkite also has the macOS signing and notarization environment needed for the release artifact.

**Revisit when.** Desktop releases need additional architectures or a different release owner.

## 2026-06-02: Package the desktop app as an arm64 DMG

**Decision.** `apps/desktop` packages to a macOS DMG with electron-builder. `npm --prefix apps/desktop run dist` runs the build against a `build` block in `package.json`: appId `com.automattic.cortext`, product name `Cortext`, an arm64 target, and `snapshot.zip` plus `runtime/bin/php` listed as `extraResources`. `main.js` reads the bundled snapshot and PHP from `process.resourcesPath` when `app.isPackaged`, and DevTools stay closed in the packaged build. The distribution snapshot is built with `CORTEXT_DESKTOP_DISTRIBUTION=1`, which drops the timing and runtime-probe mu-plugins; the autologin mu-plugin is inert unless `CORTEXT_DESKTOP` is defined.

The first builds were unsigned, for technical testers. Signing and notarization came with the 2026-06-16 entry, and in-place updates with the 2026-06-19 one.

**Why arm64 only.** static-php-cli doesn't cross-compile on macOS, so a second architecture means a second native runner.

**Revisit when.** An Intel or universal build earns its second runner, or a Homebrew cask is worth adding.

## 2026-05-18: Desktop startup avoids WordPress work in readiness checks

**Decision.** The desktop runtime checks readiness with a static WordPress asset, not `wp-admin`. The generated desktop `wp-config.php` also sets `DISABLE_WP_CRON` to `true`.

**Why.** Readiness should only prove that the local server is accepting requests. Loading `wp-admin` does real WordPress work before the window navigates. In a fresh single-worker `php -S` snapshot, that path can trigger WP-Cron. Cron then makes an HTTP loopback request to the same local server and waits behind the current request until PHP times out. That was enough to send the Electron smoke test to `error.html`, even though the app loaded manually once the timeout cleared.

**Trade-off.** Desktop snapshots no longer run WP-Cron automatically. That is fine for the local single-user app: scheduled publishing, background update checks, and cron-style jobs are not part of the v1 desktop flow. Startup is more predictable without self-HTTP work.

**Revisit when.** Cortext desktop needs scheduled jobs, sync, import/export queues, or any feature that depends on WordPress cron semantics. If that happens, use an explicit job runner or a separate controlled process. Do not hang it off startup readiness.

## 2026-05-15: Desktop keeps `php -S`, but PHP bundling needs a tuned build

**Decision.** Keep `php -S` as the default desktop runtime. The app and snapshot builder now prefer `apps/desktop/runtime/bin/php` when present, so a signed app can run without PHP installed on the user's machine. The current packaging candidate is a custom static PHP 8.5 CLI bundle with OPcache and `CORTEXT_PHP_CLI_SERVER_WORKERS=4`. FrankenPHP worker mode and PHP-FPM + Caddy stay as spike paths behind `CORTEXT_RUNTIME`.

**Why.** The local benchmark runs did not give us a reason to leave `php -S`. Endpoint timings were close across system PHP, bundled static PHP, and PHP-FPM + Caddy. FrankenPHP did not win the endpoint benchmark either, though it helped show the real issue: Library hydrates several DataViews, and row detail opens trigger more requests. One-worker `php -S` serializes too much of that burst. `PHP_CLI_SERVER_WORKERS=4` gives the static PHP CLI bundle the needed concurrency without Caddy or a long-running WordPress worker. The detailed numbers live in the PR discussion rather than committed docs.

Reviewers can exercise the bundled paths without committing binaries by running `npm --prefix apps/desktop run runtime:php` or `npm --prefix apps/desktop run runtime:franken`; both commands write ignored files under `apps/desktop/runtime/bin/`.

**Trade-off.** Desktop still needs a reproducible PHP artifact before signed/notarized distribution. The packaging PR should build the custom PHP CLI for arm64 and x64, verify checksums, copy the selected binary into the Electron bundle, and run the smoke test on a machine without PHP on `PATH`.

**Revisit when.** The custom PHP bundle regresses on another architecture, a WordPress-safe worker adapter exists, FrankenPHP publishes a smaller/checksummed macOS bundle, or a static PHP-FPM bundle proves substantially faster with production-equivalent PHP binaries.

## 2026-05-15: Desktop app runs on native PHP, not Playground

**Decision.** The Electron desktop app starts the bundled site with `php -S` and a `wp-content/db.php` SQLite drop-in. It no longer starts `wp-playground-cli`. The build pipeline downloads and installs WordPress directly with wp-cli, then activates the plugin and seeds demo data.

**Why.** On the same machine and workspace, Playground REST endpoints took ~600-1000 ms per request. Native PHP took ~30-60 ms. Shell paint dropped from ~1 s to ~80 ms. With the seed dataset open in DataViews, that is the difference between "this needs work" and "this is fine".

**Trade-off.** The desktop app needs PHP at runtime. In development that can be `apps/desktop/runtime/bin/php`, `CORTEXT_PHP_BIN`, or `php` on `PATH`. The signed app should bundle PHP per architecture.

**Revisit when.** We bundle PHP for distribution, or another runtime gives us the same packaging story without giving up native-PHP performance.
