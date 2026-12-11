#!/bin/bash
set -euo pipefail
if [[ "$(uname -s)" == Darwin ]]; then
  mkdir -p build/haptics
  xcrun clang -fobjc-arc -framework AppKit -o build/haptics/control-haptics macos/Haptics/main.m
fi
