#!/bin/bash
set -e
cd "$(dirname "$0")"
if [ ! -f ".next/BUILD_ID" ]; then
  echo "Building Patient Compiler production bundle..."
  npm run build
fi
echo "Starting Patient Compiler (production mode) on this Mac."
echo "Open http://127.0.0.1:3210 in your browser."
echo "Uses your configured Supabase database. Press Control-C to stop."
exec npm run local:prod
