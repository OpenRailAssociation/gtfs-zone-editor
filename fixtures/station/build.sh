#!/usr/bin/env bash
# Zip the fixture's .txt files into fixtures/station/dist/station.zip, ready to
# drop into the app's Load dialog (it only accepts .zip).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="$here/dist"
mkdir -p "$out"
rm -f "$out/station.zip"
(cd "$here" && zip -q "$out/station.zip" ./*.txt)
echo "built $out/station.zip"
