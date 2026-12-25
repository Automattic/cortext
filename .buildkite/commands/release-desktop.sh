#!/usr/bin/env bash

set -euo pipefail

# Build the Cortext desktop DMG. Only `main` and version tags are signed and
# notarized; every other build is unsigned and gets no secrets.

# Release tag builds publish to the GitHub Release.
if [[ "${BUILDKITE_TAG:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  version="$BUILDKITE_TAG"
  publish=true
  sign=true
else
  base_version="$(python3 -c 'import json; print(json.load(open("apps/desktop/package.json"))["version"])')"
  version="${base_version}-${BUILDKITE_COMMIT:0:7}"
  publish=false
  # A pull request's branch can be called `main` too.
  if [[ "$BUILDKITE_BRANCH" == main && "$BUILDKITE_PULL_REQUEST" == false ]]; then
    sign=true
  else
    sign=false
  fi
fi

# Dependencies and build tools run a lot of third-party code, so keep the secrets
# out of its environment. Signed builds pass each one only to the command that
# needs it. This doesn't replace limiting them in Buildkite: a pull request can
# edit this script.
github_token="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
unset GH_TOKEN GITHUB_TOKEN
signing_secrets=(
  MATCH_S3_ACCESS_KEY MATCH_S3_SECRET_ACCESS_KEY MATCH_PASSWORD
  APP_STORE_CONNECT_API_KEY_KEY APP_STORE_CONNECT_API_KEY_KEY_ID APP_STORE_CONNECT_API_KEY_ISSUER_ID
)
if "$sign"; then
  export -n "${signing_secrets[@]}"
else
  unset github_token "${signing_secrets[@]}"
fi

# A tag build compiles, signs and notarizes the app before it uploads anything,
# so check up front that the upload can work.
if "$publish"; then
  echo "--- :closed_lock_with_key: check GitHub Release access"
  [[ -n "$github_token" ]] || {
    echo "No GitHub token on this agent (GH_TOKEN or GITHUB_TOKEN). See docs/release.md."
    exit 1
  }
  # "Prepare release" creates the draft before it pushes the tag.
  GH_TOKEN="$github_token" gh release view "$version" --repo Automattic/cortext >/dev/null || {
    echo "No GitHub Release for $version. Run \"Prepare release\" first."
    exit 1
  }
fi

echo "--- :package: install JS + PHP dependencies"
corepack enable
corepack prepare "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")" --activate
# The xcode-* agent image ships no composer; brew pulls php in as a dependency.
command -v composer >/dev/null || brew install composer
composer install --no-dev --optimize-autoloader --no-interaction
pnpm install --frozen-lockfile
npm --prefix apps/desktop ci

# Electron doesn't download its binary during `npm ci`; fetch it so
# electron-builder packages a complete app.
( cd apps/desktop && npx install-electron )

echo "--- :hammer_and_wrench: install static-php-cli build toolchain"
# static-php-cli source-builds any library without a pre-built binary (e.g.
# libxml2), which the minimal agent image can't do unaided.
brew install cmake autoconf automake libtool bison re2c
export PATH="$(brew --prefix bison)/bin:$PATH"

echo "--- :php: build bundled arm64 PHP runtime"
# Compiling PHP takes two and a half minutes. The binary depends on nothing but
# the installer, which lists the extensions, and the pinned downloads, so their
# hashes are a safe key. A restored binary still gets checked: install-runtime.mjs
# skips the build but verifies the version and modules it found. If the agent has
# no cache bucket, both commands fail and PHP builds as usual.
#
# Signed builds always compile PHP: pull request builds can write to the cache.
php_cache_key="cortext-php-$(uname -m)-$(hash_file apps/desktop/scripts/install-runtime.mjs)-$(hash_file apps/desktop/scripts/downloads.mjs)"
"$sign" || restore_cache "$php_cache_key" || echo "Cache restore unavailable; building PHP."
npm --prefix apps/desktop run runtime:php
"$sign" || save_cache apps/desktop/runtime/bin/php "$php_cache_key" || echo "Cache save unavailable."

echo "--- :card_index_dividers: build distribution snapshot"
CORTEXT_DESKTOP_DISTRIBUTION=1 npm --prefix apps/desktop run snapshot

app="$PWD/apps/desktop/dist/mac-arm64/Cortext.app"

if "$sign"; then
  echo "--- :key: install Developer ID cert into the agent keychain"
  # Not `install_gems`: it restores gems from the cache.
  (
    cd apps/desktop
    bundle install
    export MATCH_S3_ACCESS_KEY MATCH_S3_SECRET_ACCESS_KEY MATCH_PASSWORD
    bundle exec fastlane set_up_signing
  )

  echo "--- :apple: build, sign, notarize DMG"
  # electron-builder signs from the match-installed keychain cert (mac.identity)
  # and notarizes via its built-in @electron/notarize, driven by APPLE_API_*.
  # APPLE_API_KEY must be a path to the .p8, so materialize the key the agent
  # carries as APP_STORE_CONNECT_API_KEY_KEY into a temp file.
  apple_api_key_path="$(mktemp -t cortext_asc).p8"
  trap 'rm -f "$apple_api_key_path"' EXIT
  # The secret stores the .p8 with newlines as literal \n; %b turns them back into
  # real newlines so the file is a valid PEM (a no-op if they are already real).
  printf '%b' "$APP_STORE_CONNECT_API_KEY_KEY" > "$apple_api_key_path"

  # Buildkite uploads release assets only after signature and notarization checks
  # pass. Keep electron-builder from trying to publish during the build step.
  APPLE_API_KEY="$apple_api_key_path" \
  APPLE_API_KEY_ID="$APP_STORE_CONNECT_API_KEY_KEY_ID" \
  APPLE_API_ISSUER="$APP_STORE_CONNECT_API_KEY_ISSUER_ID" \
    npm --prefix apps/desktop run dist -- -c.extraMetadata.version="$version" --publish never

  echo "--- :white_check_mark: verify signature + notarization"
  # electron-builder signs, notarizes and staples the .app, then wraps it in an
  # unsigned .dmg — so the notarized artifact to verify is the app, not the dmg.
  codesign --verify --strict --deep --verbose=2 "$app"
  spctl --assess --type exec --verbose=2 "$app"
  xcrun stapler validate "$app"
else
  echo "--- :apple: build unsigned DMG"
  # Apple silicon only runs signed code, so sign ad hoc (`-`), without a
  # certificate. The hardened runtime would refuse to load Electron's framework.
  npm --prefix apps/desktop run dist -- -c.extraMetadata.version="$version" --publish never \
    -c.mac.identity=- -c.mac.hardenedRuntime=false -c.mac.notarize=false
  codesign --verify --strict --deep --verbose=2 "$app"
fi

echo "--- :mag: verify packaged app"
npm --prefix apps/desktop run verify:app -- --app "$app"

echo "--- :test_tube: smoke-test packaged app"
node apps/desktop/scripts/packaged-app-smoke.mjs --app "$app"

echo "--- :scroll: check auto-update files"
# Name each file instead of globbing, so a missing one fails the build rather
# than dropping out of the upload.
dist=apps/desktop/dist
binaries=(
  "$dist/Cortext-$version-arm64.dmg"
  "$dist/Cortext-$version-arm64-mac.zip"
  "$dist/Cortext-$version-arm64-mac.zip.blockmap"
)
feed="$dist/latest-mac.yml"
for file in "${binaries[@]}" "$feed"; do
  [[ -f "$file" ]] || { echo "Missing $file; did the mac zip target run?"; exit 1; }
done

# Electron needs macOS 13. electron-updater compares this with the kernel
# version (Darwin 22 is macOS 13), so apps on macOS 12 stay on the version they
# have instead of installing one that can't open. electron-builder has no option
# for it. Keep it in step with `mac.minimumSystemVersion` in package.json.
echo "minimumSystemVersion: 22.0.0" >> "$feed"

if ! "$publish"; then
  echo "--- :information_source: no release tag; DMG and update feed stashed as Buildkite artifacts"
  exit 0
fi

echo "--- :rocket: attach DMG and auto-update feed to the GitHub Release"
# electron-updater reads latest-mac.yml from the Release, then downloads the
# signed zip. Squirrel.Mac installs the zip; the DMG stays for first installs.
# Upload the feed last so apps never see it pointing at files not there yet.
GH_TOKEN="$github_token" gh release upload "$version" "${binaries[@]}" --repo Automattic/cortext --clobber
GH_TOKEN="$github_token" gh release upload "$version" "$feed" --repo Automattic/cortext --clobber
