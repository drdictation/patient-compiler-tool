#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_DIR="${HOME}/Applications"
APP_PATH="${APP_DIR}/PatientCompilerLauncher.app"
HELPER_SCRIPT="${REPO_DIR}/scripts/open-local-app.sh"
PLIST_PATH="${APP_PATH}/Contents/Info.plist"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

chmod +x "${HELPER_SCRIPT}" "${REPO_DIR}/Local Patient Compiler.command"
mkdir -p "${APP_DIR}"
rm -rf "${APP_PATH}"

TMP_SCPT="$(mktemp /tmp/patient-compiler-launcher.XXXXXX.applescript)"
trap 'rm -f "${TMP_SCPT}"' EXIT

cat > "${TMP_SCPT}" <<EOF
on run
	do shell script quoted form of "${HELPER_SCRIPT}" & " '' >/dev/null 2>&1 &"
end run

on open location this_URL
	do shell script quoted form of "${HELPER_SCRIPT}" & " " & quoted form of this_URL & " >/dev/null 2>&1 &"
end open location
EOF

osacompile -o "${APP_PATH}" "${TMP_SCPT}"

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

if [ -x "${LSREGISTER}" ]; then
    "${LSREGISTER}" -f "${APP_PATH}"
fi

echo "Installed ${APP_PATH} and registered patientcompiler:// URL scheme"
