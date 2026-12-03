#!/bin/bash
set -euo pipefail
args=()
while (($#)); do
  case "$1" in
    --publish)
      [[ ${2:-} == never ]] || { echo 'Packaging requires --publish never.' >&2; exit 2; }
      shift 2;;
    --publish=never) shift;;
    --publish=*) echo 'Packaging requires --publish never.' >&2; exit 2;;
    *) args+=("$1"); shift;;
  esac
done
exec electron-builder "${args[@]}" --publish never
