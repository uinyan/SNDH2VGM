#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work/reference
tar xzf vendor/psgplay-879dbb3.tar.gz -C .work/reference
make -C .work/reference -j1 lib-static
cc -O2 -I.work/reference/include -I.work/reference/lib/toslibc/include \
  -I.work/reference/lib/cf2149/include -I.work/reference/lib/cf300588/include \
  -I.work/reference/lib/cf68901/include tests/reference.c \
  .work/reference/lib/psgplay/libpsgplay.a -lm -o .work/reference-render
if [[ ! -d .work/libvgm/.git ]]; then
  git init -q .work/libvgm
  git -C .work/libvgm fetch --depth=1 https://github.com/ValleyBell/libvgm b27cbcd54955513c4a4d88b5f5ebd9e853acca0d
  git -C .work/libvgm checkout -q --detach FETCH_HEAD
fi
test "$(git -C .work/libvgm rev-parse HEAD)" = b27cbcd54955513c4a4d88b5f5ebd9e853acca0d
cmake -S .work/libvgm -B .work/vgm-build -DBUILD_LIBAUDIO=OFF -DBUILD_PLAYER=OFF \
  -DUSE_SANITIZERS=OFF -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_BUILD_TYPE=Release
cmake --build .work/vgm-build --target vgm2wav -j4
node --import tsx tests/compat.ts "$@"
VGM2WAV=.work/vgm-build/bin/vgm2wav SNDH_REFERENCE=.work/reference-render \
  node --import tsx tests/loop-playback.ts
