# SNDH2VGM

Batch-convert Atari ST SNDH files (raw or ICE! 2.4-packed) to VGM or gzip-compressed VGZ in your browser. Files stay on your device. The output preserves YM2149 sound; STE DMA audio is excluded.

## Convert music

1. Drop your SNDH files onto the page, or click the drop area to select them. Raw and ICE! 2.4-packed files are supported.
2. Choose **VGZ** or **VGM** and the subsongs to export. The defaults are VGZ and the default subsong.
3. Click **Convert**, then **Download**. One output downloads directly; multiple outputs are bundled in a ZIP. Check the console for warnings or failed files. **Cancel** stops the current batch.

**Duration** defaults to the track's FRMS play-call count, then its TIME in seconds, then 180 seconds if neither is usable. Choose **Manual** to export a specific number of seconds. If a track exceeds the **64 MiB uncompressed command-stream limit**, use a shorter manual duration; choosing VGZ alone does not bypass the limit.

**Advanced settings** lets you set a loop start and optional end, in seconds from initialization. An explicit end truncates the export. There is no automatic loop detection.

## What the output preserves

- VGM 1.51 records ordered YM2149 writes at the emulator's **2,002,653 Hz** PSG clock. VGM time is measured in **1/44,100 s (22.68 µs)** steps. Closely spaced writes can land on the same sample; their order and repeated envelope triggers are preserved. Playback can differ by player or chip.
- **STE DMA audio is excluded.** DMA transfers and interrupts still run. A mixed track keeps its PSG part; a DMA-only track can produce a valid but silent file. The GUI marks outputs with no active PSG volume write as **likely silent**.
- GD3 carries the source title, subsong name, composer and year when available. The creator is **SNDH2VGM v0.1.0**. A short note identifies excluded DMA; conversion diagnostics go to the console.

In a 120-file Auto-duration test, **112 finished without warnings, 5 with warnings, 3 failed and 0 timed out**. All five warned outputs had DMA activity and no active PSG volume write. Conversion counts do not certify audible or faithful playback. See [test results](TESTING.md) and [architecture and limits](ARCHITECTURE.md).

## Build and run

Use Node.js 22.12+ and npm, bash and tar. The checked-in Wasm is embedded in the worker build; no emulator compiler is needed for normal use.

```sh
npm ci
npm run dev       # open the local URL printed by Vite
npm test
npm run build     # type-check and create dist/ with source and notices
npm run preview   # serve the production build locally
```

For the GUI tests, run `npx playwright install chromium firefox webkit`, then `npm run test:gui` after the production build. The basic tests generate their own fixtures.

To rebuild the emulator, activate **Emscripten 4.0.21** and run `npm run wasm` before `npm run build`. This also needs a native C compiler, GNU make and `patch`. The upstream source, replacement ROM and downstream patch are supplied; no commercial Atari ROM is required.

## Static hosting and license

Serve all of `dist/`, including `source.tar.gz` and `notices/`, over HTTPS or localhost HTTP. Relative paths support subdirectory hosting. No backend, CDN or external conversion service is required. For GitHub Pages, select **Settings → Pages → Source → GitHub Actions** and manually run **Publish to Pages** when ready.

SNDH2VGM is **GPL-2.0-only** and uses [PSG play](https://github.com/frno7/psgplay) and fflate. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_LICENSES.md). Software licenses do not grant distribution rights to the music you convert.
