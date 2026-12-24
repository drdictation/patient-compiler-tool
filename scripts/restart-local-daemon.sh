#!/bin/bash
set -euo pipefail

DOMAIN="gui/$(id -u)"
PLIST_PATH="${HOME}/Library/LaunchAgents/com.patientcompiler.local.plist"

if [ ! -f "${PLIST_PATH}" ]; then
  exec bash "$(dirname "$0")/install-local-daemon.sh"
fi

launchctl kickstart -k "${DOMAIN}/com.patientcompiler.local"
echo "Restarted com.patientcompiler.local at http://127.0.0.1:3210"
