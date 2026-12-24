#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_DIR="${HOME}/Applications"
APP_PATH="${APP_DIR}/PatientCompilerLauncher.app"
SOURCE_HELPER="${REPO_DIR}/scripts/open-local-app.sh"
EMBEDDED_HELPER="${APP_PATH}/Contents/Resources/open-local-app.sh"
PLIST_PATH="${APP_PATH}/Contents/Info.plist"
LOG_FILE="/tmp/patient-compiler-launcher.log"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

chmod +x "${SOURCE_HELPER}" "${REPO_DIR}/Local Patient Compiler.command"
mkdir -p "${APP_DIR}"
rm -rf "${APP_PATH}"

TMP_SCPT="$(mktemp /tmp/patient-compiler-launcher.XXXXXX.applescript)"
trap 'rm -f "${TMP_SCPT}"' EXIT

cat > "${TMP_SCPT}" <<EOF
on run
	do shell script quoted form of "${EMBEDDED_HELPER}" & " '' " & quoted form of "${REPO_DIR}" & " >>${LOG_FILE} 2>&1 &"
end run

on open location this_URL
	do shell script quoted form of "${EMBEDDED_HELPER}" & " " & quoted form of this_URL & " " & quoted form of "${REPO_DIR}" & " >>${LOG_FILE} 2>&1 &"
end open location
EOF

osacompile -o "${APP_PATH}" "${TMP_SCPT}"

# Embed helper script inside the .app bundle so launchd/AppleScript avoids ~/Documents TCC prompts
cp "${SOURCE_HELPER}" "${EMBEDDED_HELPER}"
chmod +x "${EMBEDDED_HELPER}"

python3 - "${PLIST_PATH}" <<'PY'
import plistlib
import sys

plist_path = sys.argv[1]
with open(plist_path, "rb") as f:
    data = plistlib.load(f)

data["CFBundleIdentifier"] = "com.patientcompiler.launcher"
data["CFBundleName"] = "Patient Compiler Local"
data["CFBundleDisplayName"] = "Patient Compiler Local"
data["CFBundleURLTypes"] = [
    {
        "CFBundleURLName": "Patient Compiler Local Launcher",
        "CFBundleURLSchemes": ["patientcompiler"],
    }
]

with open(plist_path, "wb") as f:
    plistlib.dump(data, f)
PY

# Re-sign the entire bundle AFTER editing Info.plist and copying embedded resources
codesign --force --deep --sign - "${APP_PATH}"
codesign --verify --deep --strict --verbose=2 "${APP_PATH}"

if [ -x "${LSREGISTER}" ]; then
    "${LSREGISTER}" -f "${APP_PATH}"
fi

echo "Installed, signed, and registered ${APP_PATH} (patientcompiler://)"
