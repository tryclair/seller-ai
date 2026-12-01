#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --include=dev --no-audit --no-fund
npm run deploy -- "$@"
