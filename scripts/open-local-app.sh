#!/bin/bash
set -euo pipefail

RAW_URL="${1:-}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
LAUNCHER="${REPO_DIR}/Local Patient Compiler.command"
BASE_URL="http://127.0.0.1:3210"

TARGET_PATH="$(python3 - "$RAW_URL" <<'PY'
import sys
from urllib.parse import urlparse, parse_qs, unquote

raw = sys.argv[1].strip() if len(sys.argv) > 1 else ""
path = "/"
if raw:
    parsed = urlparse(raw)
    qs = parse_qs(parsed.query)
    if "path" in qs and qs["path"]:
        candidate = unquote(qs["path"][0]).strip()
        if candidate.startswith("/") and not candidate.startswith("//"):
            path = candidate
print(path)
PY
)"

TARGET_URL="${BASE_URL}${TARGET_PATH}"

if ! curl -sf --max-time 1 "${BASE_URL}/login" >/dev/null 2>&1; then
    open -a Terminal "${LAUNCHER}"
    for _ in $(seq 1 85); do
        if curl -sf --max-time 1 "${BASE_URL}/login" >/dev/null 2>&1; then
            break
        fi
        sleep 0.3
    done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
    open -a "Google Chrome" "${TARGET_URL}"
else
    open "${TARGET_URL}"
fi
