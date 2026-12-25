#!/usr/bin/env bash
# Publish the draft that "Prepare release" created, if the desktop build is done
# and nobody changed the draft. Safe to run again.

set -euo pipefail

version=${1:?Usage: scripts/publish-release.sh <version> <release id> <draft hash>}
release_id=${2:?Missing release id}
draft_hash=${3:?Missing draft hash}
repo=${GITHUB_REPOSITORY:-Automattic/cortext}
scripts=$(dirname "$0")

die() {
	echo "::error::$version was not published: $*"
	exit 1
}

if [ "$(gh api "repos/$repo/releases/$release_id" --jq .draft)" = false ]; then
	echo "Release $version is already published."
	exit 0
fi

# Buildkite's latest report on the tagged commit. The commit's `main` build
# reports here too, so the check on the files below is what proves that the tag
# build finished. This one catches failed builds and reruns.
build=$(gh api "repos/$repo/commits/$version/status" --jq '
	.statuses[] | select(.context == "Build, Sign & Notarize Desktop") | "\(.state) \(.target_url)"')
case "$build" in
	success\ *) ;;
	pending\ *) die "the desktop build hasn't finished. ${build#* }" ;;
	'') die "Buildkite hasn't started the desktop build." ;;
	*) die "the desktop build failed. ${build#* }" ;;
esac

"$scripts/check-release-files.sh" "$version" "$repo" ||
	die "its files didn't pass the checks above."

[ "$("$scripts/hash-release-draft.sh" "$release_id" "$repo")" = "$draft_hash" ] ||
	die "somebody changed the draft after it was prepared."

gh api -X PATCH "repos/$repo/releases/$release_id" -F draft=false --jq '"Published \(.html_url)"'
