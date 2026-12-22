#!/bin/bash
set -euo pipefail
exec bash "$(dirname "$0")/unsigned.sh" publish "$@"
