#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
dir=$(mktemp -d "${TMPDIR:-/tmp}/sndh-build.XXXXXX")
trap 'rm -rf "$dir"' EXIT
tar xzf vendor/psgplay-879dbb3.tar.gz -C "$dir"
cd "$dir"
patch -s -p1 < "$root/native/psgplay.patch"
make -j1 HOST_CC=emcc HOST_AR=emar HOST_ARFLAGS=rcs lib-static
mkdir -p "$root/src/generated"
emcc -O2 -Iinclude -Ilib/toslibc/include -Ilib/cf2149/include \
  -Ilib/cf68901/include -Ilib/cf300588/include "$root/native/adapter.c" \
  lib/psgplay/libpsgplay.a -sMODULARIZE -sEXPORT_ES6 -sSINGLE_FILE \
  -sENVIRONMENT=web,worker -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPU32 -sINITIAL_MEMORY=33554432 \
  -o "$root/src/generated/psgplay.js"
