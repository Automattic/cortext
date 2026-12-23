#!/usr/bin/env bash
# Check that a plugin ZIP is the one "Release plugin ZIP" built from main, and
# that nobody replaced it on the GitHub Release.

set -euo pipefail

zip_path=${1:?Usage: scripts/verify-plugin-zip.sh <zip> [owner/repo]}
repo=${2:-${GITHUB_REPOSITORY:-Automattic/cortext}}

gh attestation verify "$zip_path" \
	--repo "$repo" \
	--signer-workflow "$repo/.github/workflows/release-plugin.yml" \
	--source-ref refs/heads/main \
	--deny-self-hosted-runners
