#!/usr/bin/env bash
# Same dev loop as scripts/run.sh, but the local admin skips the first visit
# (the look picker and the tour) and lands straight in the workspace.
set -euo pipefail
CORTEXT_SKIP_FIRST_VISIT=1 exec "$(dirname "$0")/run.sh"
