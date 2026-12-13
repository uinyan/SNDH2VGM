#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p public/notices
cp LICENSE THIRD_PARTY_LICENSES.md vendor/notices/* public/notices/
cp node_modules/vite/LICENSE.md public/notices/Vite.md
cp node_modules/@zip.js/zip.js/LICENSE public/notices/zip-js.txt
# Explicit allowlist: never ship the working directory, local music, logs or
# test results. Includes the preferred sources, ROM and relink/build scripts.
# Do not publish the build user's account name in tar member headers.
owner=(--owner=0 --group=0 --numeric-owner)
if [[ $(tar --version) == *bsdtar* ]]; then
  owner=(--uid 0 --gid 0 --uname root --gname root)
fi
COPYFILE_DISABLE=1 tar czf public/source.tar.gz "${owner[@]}" --exclude=.DS_Store \
  README.md ARCHITECTURE.md TESTING.md THIRD_PARTY_LICENSES.md LICENSE \
  package.json package-lock.json index.html favicon.png tsconfig.json playwright.config.ts \
  .gitignore .gitattributes .github src native scripts tests vendor public/logo.png \
  -C node_modules/@zip.js zip.js/lib zip.js/LICENSE zip.js/package.json
