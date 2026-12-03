#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
source scripts/release/targets.sh
printf 'Local version: %s\nCommit: %s\n' "$(node -p 'require("./package.json").version')" "$(git rev-parse HEAD)"
git status --short --branch
status=0
for target in "$source_repo" "$unsigned_repo" "$signed_repo"; do
  printf '\n%s\n' "$target"
  gh repo view "$target" --json visibility,description --jq '[.visibility, .description] | join(" · ")' || status=1
  gh release list --repo "$target" --limit 5 || status=1
done
exit "$status"
