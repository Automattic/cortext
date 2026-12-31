# Getting started

This guide covers running Cortext from source to work on it. To just try it, see [Try it](../README.md#try-it) in the README.

## Requirements

-   PHP 8.1+
-   WordPress 7.2+ (provided by wp-env)
-   Docker (recommended runtime for wp-env)
-   Node.js 24.15 or newer in the Node 24 line
-   pnpm 11+
-   Git

## First-time setup

```sh
git clone https://github.com/Automattic/cortext.git
cd cortext
./scripts/setup.sh
```

`setup.sh` installs PHP and JS dependencies, assigns a port for the current worktree (Conductor's `CONDUCTOR_PORT` when set, otherwise one derived from the worktree path), writes a git-ignored `.wp-env.override.json`, and drops two helper plugins under `.wp-env-plugins/`: one labels the admin bar with the branch name, the other auto-logs you in as admin on local hosts so agents and parallel worktrees don't have to juggle credentials.

Each worktree serves its site on its own host, `http://<workspace>.localhost:<port>`, where `<workspace>` is Conductor's workspace name or the worktree folder name. Browsers keep cookies per host but not per port, so this stops every worktree's login cookies from piling up on `localhost`. Any page opened on the plain `localhost:<port>` URL redirects to the same page on the worktree's host.

## Running Cortext

```sh
./scripts/run.sh
```

`run.sh` boots wp-env detached, re-derives the site-title label from the current branch, seeds the Cortext demo workspace, and starts the JS watcher. When the admin URL is ready, sign in and click "Cortext" in the admin menu.

Plain `wp-env start`, `pnpm run env:start`, and `pnpm start` skip the seed. To opt in, use `./scripts/run.sh`, `pnpm run start:seed`, `pnpm run env:start:seed`, or `pnpm run env:seed`. Reruns are safe: existing collections, fields, entries, and non-empty pages are left alone, and only missing demo records get added. The default seed creates a compact page tree and a few representative rows per collection. It also adds an Editor account, Lena Park, who mentions you so your notifications aren't empty; `--reset` keeps that account. Use `pnpm run env:seed:full` when you need the larger catalog.

To stop cleanly:

```sh
./scripts/archive.sh
```

This is not optional. wp-env runs detached and would leak containers if a worktree were removed without archiving first.

## Day-to-day

```sh
pnpm run dev          # JS watcher, when wp-env is already running
pnpm run build        # production build
pnpm run build:zip    # build dist/cortext.zip
pnpm run lint:js      # ESLint, scoped to src/
pnpm run lint:php     # PHPCS via pnpm (same as composer phpcs)
pnpm run lint:style   # stylelint for src/**/*.{css,pcss,scss}
pnpm run format       # Prettier
pnpm run start:seed   # boot wp-env, seed demo data, start the JS watcher
pnpm run env:start:seed # boot wp-env and add any missing demo data
pnpm run env:seed     # add any missing demo data to the dev wp-env
pnpm run env:seed:full # add the full demo catalog to the dev wp-env
pnpm run env:seed:reset # delete Cortext data and recreate the demo set
pnpm run env:seed:reset:full # delete Cortext data and recreate the full demo set
pnpm run test:unit    # Jest
pnpm run test:e2e     # Playwright end-to-end tests

composer phpcs       # WordPress Coding Standards
composer test:php    # PHPUnit (via WorDBless)
```

### Backend performance benchmarks

Before running either backend suite, create the same deterministic dataset that CI uses. Because `--reset` deletes all existing Cortext content in that wp-env instance, run this in a disposable benchmark environment:

```sh
pnpm run env:start
pnpm exec wp-env run cli wp cortext perf-seed \
  --reset \
  --force \
  --collections=3 \
  --rows=1250 \
  --fields=8 \
  --wide-fields=40 \
  --relations=1 \
  --rollups=1
```

Run the paired PR-impact suite first, before anything changes the fixture. It compares `shape=full` with `shape=ids`, including a single request for 1000 IDs. It also compares the projected link-suggestion request used by Gutenberg with its pre-optimization version, which performed extra enrichment work:

```sh
pnpm exec wp-env run cli wp cortext perf-bench \
  --suite=row-shapes \
  --iterations=20 \
  --warmup=2 \
  --pretty
```

Then run the default suite against its performance budgets:

```sh
pnpm exec wp-env run cli wp cortext perf-bench \
  --iterations=10 \
  --warmup=1 \
  --budget=includes/CLI/perf-budgets.json \
  --fail-on-budget \
  --pretty
```

The default suite changes benchmark values, so run `perf-seed --reset --force` again before rerunning `row-shapes`. Add `--scenario=<substring>` to either command to run a specific scenario locally. The paired report shows latency, SQL query count, net retained memory, serialized payload size, and the reduction in each metric. For the 1000-ID comparison, each of the ten full pages counts as a separate request. The report sums latency, query counts, and payload sizes across those requests, but uses the largest per-request net retained memory delta.

The budgets in `includes/CLI/perf-budgets.json` cover SQL queries and memory (a scenario can also set a payload size limit). Those numbers only move when the code changes, so the budgets sit just above today's values: the latest CI number plus the larger of 10% or 3 queries, and plus the larger of 25% or 64 KiB of memory, rounded up (memory to the next KiB). A PR that adds queries or memory on purpose raises its budget in the same diff, with the same rule. The job summary suggests the new number, and it also warns when a scenario got cheaper and its limit can come down. Latency is reported (median, MAD and p95) but never gated, because shared CI runners are too noisy for fixed time limits. The workflow runs on pushes to `main` and on pull requests that touch the benchmarked PHP.

These REST scenarios run inside WordPress from the WP-CLI process, so they never cross an HTTP server or the network. Their timings also exclude JSON encoding. Use the results to compare backend work and response size, not end-to-end browser latency.

### End-to-end tests

E2E tests run against a dedicated wp-env instance on port 8889, separate from the development site:

```sh
pnpm run test:env:start   # boot the test environment
pnpm run test:env:start:seed # boot the test environment and seed demo data
pnpm run test:env:seed    # add any missing demo data to the test wp-env
pnpm run test:env:seed:full # add the full demo catalog to the test wp-env
pnpm run test:env:seed:reset # delete Cortext test data and recreate the demo set
pnpm run test:env:seed:reset:full # delete Cortext test data and recreate the full demo set
pnpm run test:e2e         # run Playwright tests
pnpm run test:e2e:debug   # run with the Playwright UI
```

These run the same seed command as the dev environment, just pointed at `.wp-env.test.json`.

## Parallel worktrees

Under Conductor, wp-env runs on the workspace's `CONDUCTOR_PORT`, so its preview link opens the site. Elsewhere, a new worktree gets a port derived from its absolute path, and later runs keep whatever port is already in `.wp-env.override.json`. Either way, multiple worktrees (one per branch, say) shouldn't collide. The site-title label re-derives from `git branch --show-current` on every `run.sh`, so it survives branch renames and checkouts within the same worktree.

If you use an agent orchestrator (Conductor, Cursor, Cline, or similar), wire:

-   Setup hook: `./scripts/setup.sh`
-   Run hook: `./scripts/run.sh`
-   Archive hook: `./scripts/archive.sh`

Before opening a pull request, read [Contributing](../CONTRIBUTING.md): it covers titles, interface text, and the checks to run.
