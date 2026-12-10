# Licenses and corresponding source

SNDH2VGM v0.2.1 is distributed under **GNU GPL version 2 only** (`GPL-2.0-only`; see `LICENSE`). The choice accommodates the linked PSG play hardware emulation. The top-level license does not replace the individual notices in the sources.

## Code delivered to browsers

| Component | Pinned source | Terms / attribution |
|---|---|---|
| PSG play, its Atari STE device scheduler, replacement TOS and parser/depacking algorithms | [frno7/psgplay@879dbb3](https://github.com/frno7/psgplay/tree/879dbb378c7253f914a5742458026fb70a7d14f6) | GPL-2.0, Fredrik Noring and contributors. Original per-file dates and notices are in the source archive. The ICE implementation in `src/ice.ts` adapts the backwards decoding algorithm with bounds checks. |
| cf2149, cf68901, cf300588 | gitlinks `5a801f4f9f086b858c21333de357d362b38f17f8`, `9dc1319e549efebafb658f5ce5f23fb2602c4b02`, `c1dc39861735e209fdc0e006ac54803e50597261` | GPL-2.0 chip models, Fredrik Noring. Included in the PSG play snapshot. |
| Musashi 68000 core and opcode generator | PSG play `include/m68k` and `lib/m68k`, same revision | MIT; Copyright 1998–2001 Karl Stenerud. See `vendor/notices/MIT.txt` and original source headers. |
| TOS/libc | gitlink `ca1c590fd62fc4946c5f636a340f878d1a0b661b` | Per-file terms including LGPL-2.1 (Atari Unicode conversion), GPL-2.0 build files, MIT and GCC runtime exception notices for arithmetic helpers in the replacement ROM. Full library, headers and relink scripts are supplied. The combined GPLv2 work can use the LGPLv2.1 §3 GPL option. |
| fflate 0.8.4 | [101arrowz/fflate@f64ca79](https://github.com/101arrowz/fflate/tree/f64ca79db88dbb021bd9f16191dbe212ed66515d) | MIT; Copyright (c) 2026 Arjun Barrett. `vendor/notices/fflate.txt`, preferred source `vendor/fflate-0.8.4.ts.gz`, integrity-pinned package in `package-lock.json`. |
| zip.js 2.25.1 (ZIP input) | [gildas-lormeau/zip.js](https://github.com/gildas-lormeau/zip.js), integrity-pinned npm package | BSD-3-Clause, Gildas Lormeau and contributors. The local ZIP reader uses the browser's decompression stream. The build includes `notices/zip-js.txt` and the library source under `zip.js/lib` in `source.tar.gz`. |
| Emscripten 4.0.21 generated JS / C runtime | SDK release `d70a5da89b3e673bf6a482724478fc17e81e575e` | MIT or University of Illinois/NCSA (Emscripten authors); musl libc MIT and per-file credits; dlmalloc by Doug Lea, public domain; compiler-rt includes Apache-2.0 with LLVM Exceptions (including the GPLv2 compatibility provision) and legacy alternative notices. See `vendor/notices/{Emscripten,musl,compiler-rt}.txt` and the runtime source archive. |
| Vite build-generated browser helpers | Vite 7.3.8 | MIT, VoidZero Inc. and Vite contributors. Build copies Vite's full notices to `notices/Vite.md`. |

### Distribution on GitHub Pages or another host

Wasm delivered to a browser is a binary distribution. Serve the **matching source and notices alongside the application**. To download the corresponding source for this build, open `../source.tar.gz` relative to this hosted notice, or `source.tar.gz` in the converter page's directory. `scripts/distribution.sh` creates the archive from an explicit list of project sources, tests, build scripts, the dependency lockfile, licenses and vendor snapshots. `npm run build` includes it and `notices/` in `dist/`. Do not deploy just the JavaScript. A link to an upstream emulator's current default branch is not the corresponding source of a modified build.

`vendor/psgplay-879dbb3.tar.gz` is the pinned, unmodified source tree with all four submodules, excluding Git administration and the unused upstream `test/trivial.sndh` binary. SHA-256: `578a9499574ddc11d761ad2bcb428b9d7d1cab6b0adc5658d1b3ccb8629e33f0`. `native/psgplay.patch` contains the two downstream device hooks. The adapter, event layout and build options are in `native/adapter.c` and `scripts/build-wasm.sh`. To relink with changes: replace/repack the source or edit the patch, activate SDK 4.0.21, run `npm run wasm`, then `npm run build`. Preserve copyright and license notices; distribute corresponding updated source with modified binaries. No Atari commercial OS ROM is used.

`vendor/emscripten-runtime-4.0.21.tar.gz` contains the SDK's JS runtime sources, system include files, libc, allocator, compiler-rt and notices. The SDK/compiler itself is a build tool. The site requires no CDN, native shared library, or external music service.

## Development and verification only

The npm lockfile records exact dependency versions, integrity and declared package licenses (including optional platform binaries):

- TypeScript, Playwright, `@playwright/test`, `playwright-core`: Apache-2.0. Test browsers have their own licenses and are installed externally, not shipped.
- Vite, tsx, Rollup and its platform packages, esbuild and platform packages, fdir, fsevents, tinyglobby, picomatch, get-tsconfig, resolve-pkg-maps, nanoid, postcss, `@types/estree`: MIT. Picocolors: ISC. Source-map-js: BSD-3-Clause. Bundled tool dependencies also retain their own notices (see package license files).
- [libvgm@b27cbcd](https://github.com/ValleyBell/libvgm/tree/b27cbcd54955513c4a4d88b5f5ebd9e853acca0d) is fetched and compiled for the separate `vgm2wav` test executable only. Its player, utilities, and individual emulation cores have their own source notices; neither that executable nor those cores are part of the site.
- vgmtools, rePlayer, SNDH Archive Player/AtariAudio, ym2149-rs and saprtools/sndh2ym were inspected for loop and duration handling. The [source comparison](ARCHITECTURE.md#source-comparisons) identifies the files, revisions and license distinctions. The loop detector is an original implementation under the project license; no code, timing database or music from those checkouts is bundled.

## Music

The project license covers the original synthetic programs in `tests/fixture.ts`. Public archive availability and an emulator's license are **not** treated as permission to redistribute someone else's music. No separate redistribution grants for the real tracks in `TESTING.md` were established; the original files, converted logs and rendered audio are absent from the source package and site. Rights in music remain with the respective owners.
