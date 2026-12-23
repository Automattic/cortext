#!/usr/bin/env bash
# Check that a GitHub Release has every file, uploaded by CI, before publishing
# it. Published releases are immutable: a missing file can't be added later.

set -euo pipefail

version=${1:?Usage: scripts/check-release-files.sh <version> [owner/repo]}
repo=${2:-${GITHUB_REPOSITORY:-Automattic/cortext}}
mac_zip="Cortext-$version-arm64-mac.zip"

# Each file and the account that uploads it: GitHub Actions or Buildkite.
expected=(
	"cortext.zip github-actions[bot]"
	"Cortext-$version-arm64.dmg wpmobilebot"
	"$mac_zip wpmobilebot"
	"$mac_zip.blockmap wpmobilebot"
	"latest-mac.yml wpmobilebot"
)

die() {
	echo "Error: $*" >&2
	exit 1
}

[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
	die "Version must use the WordPress-style format 0.1.0"

work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

# The endpoint for one release by tag doesn't return drafts.
gh api --paginate "repos/$repo/releases" \
	--jq ".[] | select(.tag_name == \"$version\")" > "$work_dir/release.json"
[ -s "$work_dir/release.json" ] || die "No GitHub Release for $version"

actual=$(jq -r '.assets[] | select(.state == "uploaded") | "\(.name) \(.uploader.login)"' \
	"$work_dir/release.json" | sort)
wanted=$(printf '%s\n' "${expected[@]}" | sort)
if [ "$actual" != "$wanted" ]; then
	diff <(echo "$wanted") <(echo "$actual") >&2 || true
	die "Release $version doesn't have exactly the expected files (< missing, > unexpected). Wait for the desktop build, or rerun it."
fi

gh release download "$version" --repo "$repo" --dir "$work_dir" \
	--pattern cortext.zip --pattern latest-mac.yml --pattern "$mac_zip"

# Installed apps read the feed to find the ZIP and check its hash.
feed="$work_dir/latest-mac.yml"
feed_hash=$(awk '/^sha512:/ { print $2; exit }' "$feed")
zip_hash=$(openssl dgst -sha512 -binary "$work_dir/$mac_zip" | openssl base64 -A)
grep -Fxq "version: $version" "$feed" || die "latest-mac.yml is not for $version"
grep -Fxq "path: $mac_zip" "$feed" || die "latest-mac.yml doesn't point at $mac_zip"
[ "$feed_hash" = "$zip_hash" ] || die "latest-mac.yml has the wrong hash for $mac_zip"

"$(dirname "$0")/verify-plugin-zip.sh" "$work_dir/cortext.zip" "$repo"

echo "Release $version has every file."
