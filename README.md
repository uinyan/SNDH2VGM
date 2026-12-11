<div align="center"><a href="https://uinyan.github.io/SNDH2VGM/"><img src="./screenshot.png" width="50%"></a></div>
<h1 align="center">
  <a href="https://uinyan.github.io/SNDH2VGM/">▶ Open SNDH2VGM</a>
</h1>

# SNDH2VGM

Batch-convert Atari ST SNDH files (raw or ICE! 2.4-packed) to VGM or gzip-compressed VGZ in your browser. Files stay on your device. The output preserves YM2149 sound; STE DMA audio is excluded.

**v0.2.1** is the first public release.

## Convert music

1. Drop SNDH files or ZIP archives onto the page, or click to select them. Each new selection replaces the previous file list, results and log while keeping your settings. Open a filename in the list to see its full name, source path (for ZIPs) and default subsong.
2. Choose **VGZ** or **VGM** and the subsongs to export. The defaults are VGZ and the default subsong.
3. Click the highlighted **Convert**, then **Download** when the ZIP is ready. Even a single output downloads in a ZIP. The name uses local time at the click, for example `S2V_20261209143052.zip`; a repeat name on the same page gets ` (2)`, ` (3)`, etc. Only successful outputs are included. Tracks use the song basename and, when exporting multiple subsongs, a track number. Duplicate entry names are numbered rather than overwritten. **Cancel** stops the current batch.

The Convert meter fills blue slots during processing, then turns green for success, yellow for warnings or red if any file failed. The counts are per input file: an input with at least one output and a failed subsong is counted under warnings. The console shows the details behind each `Warning` or `Failed` status, plus outputs and loop decisions. Turn on **DEBUG ON** to see detailed diagnostics from the current session without converting again.

**Duration** defaults to the track's FRMS play-call count, then its TIME in seconds, then 180 seconds if neither is usable. Choose **Manual** to export a specific number of seconds. If a track exceeds the **64 MiB uncompressed command-stream limit**, use a shorter manual duration; choosing VGZ alone does not bypass the limit.

**Loop** defaults to **Auto detect** for each subsong, including ZIP batches. A verified repeating PSG passage is exported as an intro followed by one loop. If the evidence is insufficient, the file is exported at its usual duration without a loop. Not every song can be detected. Choose **No loop** to disable analysis, or **Manual** to set the loop start and optional end in seconds from initialization. A manual duration also caps analysis. Detection details appear in the console.

Auto detect checks at least three complete laps of ordered, timed PSG writes. Dense timer effects, very long periods, or music without changing pitched notes can remain unmarked. The detector skips tracks without an active PSG volume write. On a mixed track its decision applies only to the exported PSG part.

### ZIP input

ZIP is a container for the same raw or ICE! 2.4-packed SNDH music. The importer reads `.sndh` and `.snd` entries (case-insensitive) in any folder. It skips other files, nested ZIPs and macOS metadata. Same-named entries are kept as separate songs. Stored and Deflate entries are supported; encrypted songs are not.

Imports run locally, one archive and one song at a time. Each archive is limited to 128 MiB, 8,192 directory entries (including skipped files), 8 MiB of directory data and 1,024 songs. Each song may expand to at most 4 MiB; the combined ZIP song data retained in the list may not exceed 128 MiB. **Remove** or **Clear all** frees that queue allowance. The importer checks lengths and CRC-32 for the songs it extracts. A damaged or over-limit ZIP adds no partial list; other selected inputs can still proceed. A correctly extracted file that is not valid SNDH is marked failed individually.

## What the output preserves

- VGM 1.51 records ordered YM2149 writes at the emulator's **2,002,653 Hz** PSG clock, including timer-driven effects that write between normal player calls. VGM time is measured in **1/44,100 s (22.68 µs)** steps. Closely spaced writes can land on the same sample; their order and repeated envelope triggers are preserved. Playback can differ by player or chip.
- **STE DMA audio is excluded.** DMA transfers and interrupts still run. A mixed track keeps its PSG part; a DMA-only track can produce a valid but silent file. The GUI marks outputs with no active PSG volume write as **likely silent**.
- GD3 carries the source title, subsong name, composer and year when available. The creator is **SNDH2VGM v0.2.1**. A short note identifies excluded DMA; conversion diagnostics go to the console.

See the [playback tests](TESTING.md) and [architecture and limits](ARCHITECTURE.md#automatic-psg-loop-detection). The test collections do not have reference loop boundaries for scoring musical correctness.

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

Serve all of `dist/`, including `source.tar.gz` and `notices/`, over HTTPS or localhost HTTP. To get the complete corresponding source for a hosted build, open `source.tar.gz` in the same directory as the converter page (for example, `/converter/source.tar.gz`). Relative paths support subdirectory hosting. No backend, CDN or external conversion service is required. For GitHub Pages, select **Settings → Pages → Source → GitHub Actions** and manually run **Publish to Pages** when ready.

SNDH2VGM is **GPL-2.0-only** and uses [PSG play](https://github.com/frno7/psgplay) and fflate. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_LICENSES.md). Software licenses do not grant distribution rights to the music you convert.
