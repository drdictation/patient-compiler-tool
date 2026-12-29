#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
PLIST_PATH="${HOME}/Library/LaunchAgents/com.patientcompiler.genie-watcher.plist"
NODE_BIN="$(command -v node)"
TSX_BIN="${REPO_DIR}/node_modules/.bin/tsx"
DOMAIN="gui/$(id -u)"

if [ ! -x "${TSX_BIN}" ]; then
  echo "tsx binary not found at ${TSX_BIN}. Run npm install first."
  exit 1
fi

mkdir -p "${HOME}/Library/LaunchAgents"
mkdir -p "${HOME}/GenieExports/processed"

cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.patientcompiler.genie-watcher</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${TSX_BIN}</string>
    <string>${REPO_DIR}/scripts/genie-exports-watcher.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>$(dirname "${NODE_BIN}"):/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/patient-compiler-genie-watcher.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/patient-compiler-genie-watcher.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "${DOMAIN}/com.patientcompiler.genie-watcher" 2>/dev/null || true
launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"
launchctl kickstart -k "${DOMAIN}/com.patientcompiler.genie-watcher"

echo "Installed and started com.patientcompiler.genie-watcher watching ~/GenieExports"
