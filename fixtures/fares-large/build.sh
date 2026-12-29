#!/usr/bin/env bash
# Generate the feed from tests/fares-large-fixture.ts and zip it into
# fixtures/fares-large/dist/fares-large.zip, ready to drop into the app's Load
# dialog (it only accepts .zip).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
out="$here/dist"
mkdir -p "$out"
rm -f "$out/fares-large.zip"
(cd "$repo" && pnpm exec tsx --eval "
import { writeFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { faresLargeCsvs } from './tests/fares-large-fixture.ts';
const csvs = faresLargeCsvs();
const zip = zipSync(Object.fromEntries(Object.entries(csvs).map(([t, text]) => [t + '.txt', strToU8(text)])));
writeFileSync('$out/fares-large.zip', zip);
for (const [t, text] of Object.entries(csvs)) console.log(t, text.trim().split('\n').length - 1);
")
echo "built $out/fares-large.zip"
