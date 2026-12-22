#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" == Darwin ]]; then
  mkdir -p src/assets/packaging/haptics
  xcrun clang -fobjc-arc -framework AppKit -o src/assets/packaging/haptics/control-haptics services/macos/Haptics/main.m
fi
