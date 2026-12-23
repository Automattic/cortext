#!/usr/bin/env bash
# Print a hash of what "Prepare release" wrote to a release: title, notes,
# prerelease flag, commit and plugin ZIP. It changes if somebody edits the draft.

set -euo pipefail

release_id=${1:?Usage: scripts/hash-release-draft.sh <release id> [owner/repo]}
repo=${2:-${GITHUB_REPOSITORY:-Automattic/cortext}}

content=$(gh api "repos/$repo/releases/$release_id" --jq '{
	id, tag_name, target_commitish, name, body, prerelease,
	zip: [.assets[] | select(.name == "cortext.zip") | .digest]
}')
printf '%s' "$content" | openssl dgst -sha256 -r | cut -d' ' -f1
