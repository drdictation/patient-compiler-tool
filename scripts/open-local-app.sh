#!/bin/bash
set -euo pipefail

export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

RAW_URL="${1:-}"
REPO_DIR="${2:-$(cd "$(dirname "$0")/.." && pwd)}"
LAUNCHER="${REPO_DIR}/Local Patient Compiler.command"
BASE_URL="http://127.0.0.1:3210"
LOG_FILE="/tmp/patient-compiler-launcher.log"

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Launch requested: url='${RAW_URL}' repo='${REPO_DIR}'" >> "${LOG_FILE}"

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
echo "[$(date '+%Y-%m-%d %H:%M:%S')] Target URL: ${TARGET_URL}" >> "${LOG_FILE}"

if ! curl -sf --max-time 1 "${BASE_URL}/login" >/dev/null 2>&1; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Local server not responding; opening Terminal launcher: ${LAUNCHER}" >> "${LOG_FILE}"
    open -a Terminal "${LAUNCHER}" >> "${LOG_FILE}" 2>&1
    for _ in $(seq 1 85); do
        if curl -sf --max-time 1 "${BASE_URL}/login" >/dev/null 2>&1; then
            echo "[$(date '+%Y-%m-%d %H:%M:%S')] Local server ready" >> "${LOG_FILE}"
            break
        fi
        sleep 0.3
    done
else
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Local server already running" >> "${LOG_FILE}"
fi

if [ -d "/Applications/Google Chrome.app" ]; then
    open -a "Google Chrome" "${TARGET_URL}" >> "${LOG_FILE}" 2>&1
else
    open "${TARGET_URL}" >> "${LOG_FILE}" 2>&1
fi
