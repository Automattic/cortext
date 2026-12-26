#!/usr/bin/env bash
# Build dist/cortext.zip without changing the local dev install.

set -euo pipefail
cd "$(dirname "$0")/.."

dist_dir="dist"
stage_dir="${dist_dir}/cortext"
zip_path="${dist_dir}/cortext.zip"

command -v zip >/dev/null || {
	echo "Missing required command: zip" >&2
	exit 1
}

pnpm install --frozen-lockfile
pnpm run build

rm -rf "$stage_dir" "$zip_path"
mkdir -p "$stage_dir"

runtime_paths=(
	cortext.php
	uninstall.php
	readme.txt
	LICENSE
	includes
	palettes
	templates
	build
	seed-assets
	composer.json
	composer.lock
)

cp -R "${runtime_paths[@]}" "$stage_dir"

# Keep brand assets under assets/brand/ and the theme fonts under assets/fonts/
# so the admin icon's and the fonts' runtime URLs match the source tree. The
# README banner isn't used at runtime.
mkdir -p "$stage_dir/assets"
cp -R assets/brand assets/fonts "$stage_dir/assets/"
rm "$stage_dir/assets/brand/banner.png"

# Drop developer-only CLI tooling. includes/CLI/Dev/ holds the seeder's remote
# image fetching (Open Library, MusicBrainz, Wikidata, Lorem Picsum); it is not
# part of the distributed plugin, where the seeder runs offline from
# seed-assets/. Removing it before `composer install --optimize-autoloader`
# keeps it out of the generated classmap.
rm -rf "$stage_dir/includes/CLI/Dev"

composer install \
	--working-dir="$stage_dir" \
	--no-dev \
	--no-scripts \
	--optimize-autoloader \
	--no-interaction

rm -f "${stage_dir}/composer.lock"

(
	cd "$dist_dir"
	zip -qr cortext.zip cortext
)

echo "Built ${zip_path}"
