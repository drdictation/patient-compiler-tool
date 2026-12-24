#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
PLIST_PATH="${HOME}/Library/LaunchAgents/com.patientcompiler.local.plist"
NODE_BIN="$(command -v node)"
NEXT_BIN="${REPO_DIR}/node_modules/.bin/next"
DOMAIN="gui/$(id -u)"

if [ ! -f "${REPO_DIR}/.next/BUILD_ID" ]; then
  echo "No production build found. Running npm run build..."
  (cd "${REPO_DIR}" && npm run build)
fi

mkdir -p "${HOME}/Library/LaunchAgents"

cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.patientcompiler.local</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${NEXT_BIN}</string>
    <string>start</string>
    <string>--hostname</string>
    <string>127.0.0.1</string>
    <string>--port</string>
    <string>3210</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${REPO_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PATH</key>
    <string>$(dirname "${NODE_BIN}"):/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/patient-compiler-local.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/patient-compiler-local.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "${DOMAIN}/com.patientcompiler.local" 2>/dev/null || true
launchctl bootstrap "${DOMAIN}" "${PLIST_PATH}"
launchctl kickstart -k "${DOMAIN}/com.patientcompiler.local"

echo "Installed and started com.patientcompiler.local at http://127.0.0.1:3210"
