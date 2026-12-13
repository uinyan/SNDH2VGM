<div align="center"><a href="https://uinyan.github.io/SNDH2VGM/"><img src="./screenshot.png" width="50%"></a></div>
<h1 align="center">
  <a href="https://uinyan.github.io/SNDH2VGM/">▶ Open SNDH2VGM</a>
</h1>

# SNDH2VGM

Batch-convert Atari ST SNDH files (raw or ICE! 2.4-packed) to VGM or gzip-compressed VGZ in your browser. Files stay on your device. The output preserves YM2149 sound; STE DMA audio is excluded.

**v0.2.2** adds automatic ZIP downloads, preserves folders from ZIP input, and displays the duration of each exported track. The progress readout reserves two lines below the meter so it stays in place when conversion or loop analysis begins.

**v0.2.3** adds a [Japanese interface](https://uinyan.github.io/SNDH2VGM/?lang=ja). Use **EN / JP** in the title bar to switch without interrupting a batch. A `?lang=ja` or `?lang=en` URL overrides your saved choice; otherwise the app uses your saved choice or browser language. The Console keeps all logs in English.

## Convert music

1. Drop SNDH files or ZIP archives onto the page, or click to select them. Each new selection replaces the previous file list, results and log while keeping your settings. Open a filename in the list to see its full name, source path (for ZIPs) and default subsong.
2. Choose **VGZ** or **VGM** and the subsongs to export. The defaults are VGZ and the default subsong.
3. Click **Convert**. When the ZIP is ready, the app starts one download, even for a single output or a batch with warnings or partial failures. **Download** remains available if your browser blocks the automatic attempt or you want another copy. It reuses the same result and name, set at ZIP completion in local time (for example `S2V_20261209143052.zip`). **Cancel** stops the batch without saving it.

The blue meter includes conversion, loop analysis, encoding, compression and ZIP creation. Final colors are green for success, yellow for warnings and red for failures. Counts are per SNDH input: a file with both output and a failed subsong counts under warnings. Failed ZIP archives and rejected entries are reported separately and also make the meter red. The console shows the duration of each exported file and any warnings, failures or loop decisions. Turn on **DEBUG ON** for details.

**Duration** defaults to the track's FRMS play-call count, then its TIME in seconds, then 180 seconds if neither is usable. Choose **Manual** to export a specific number of seconds. If a track exceeds the **64 MiB uncompressed command-stream limit**, use a shorter manual duration; choosing VGZ alone does not bypass the limit.

**Loop** defaults to **Auto detect** for each subsong, including ZIP batches. A verified repeating PSG passage is exported as an intro followed by one loop. If the evidence is insufficient, the file is exported at its usual duration without a loop. Not every song can be detected. Choose **No loop** to disable analysis, or **Manual** to set the loop start and optional end in seconds from initialization. A manual duration also caps analysis. Detection details appear in the console.

Auto detect checks at least three complete laps of ordered, timed PSG writes. Dense timer effects, very long periods, or music without changing pitched notes can remain unmarked. The detector skips tracks without an active PSG volume write. On a mixed track its decision applies only to the exported PSG part.

### ZIP input

ZIP is a container for the same raw or ICE! 2.4-packed SNDH music. The importer reads `.sndh` and `.snd` entries (case-insensitive) and keeps their folder structure in the output ZIP. Loose inputs go at the root. Names that collide at the same output path are numbered, and multiple subsongs retain their track suffixes. Other files, nested ZIPs and macOS metadata are skipped. Stored and Deflate entries are supported; encrypted songs are not.

Imports run locally. Each archive is limited to 128 MiB, 8,192 directory entries, 8 MiB of directory data and 1,024 songs. Each song may expand to 4 MiB; the combined ZIP song queue is capped at 128 MiB. **Remove** or **Clear all** frees that allowance. Unsafe paths and song symlinks are rejected individually; other songs in the archive can proceed. Archive integrity checks (including length and CRC-32) still reject a damaged archive as a whole.

## What the output preserves

- VGM 1.51 records ordered YM2149 writes at the emulator's **2,002,653 Hz** PSG clock. VGM time is measured in **1/44,100 s (22.68 µs)** steps. Closely spaced writes can land on the same sample; their order and repeated envelope triggers are preserved. Playback can differ by player or chip.
- **STE DMA audio is excluded.** DMA transfers and interrupts still run. A mixed track keeps its PSG part; a DMA-only track can produce a valid but silent file. The GUI marks outputs with no active PSG volume write as **likely silent**.
- GD3 carries the source title, subsong name, composer and year when available. The creator is **SNDH2VGM v0.2.3**, regardless of display language. A short note identifies excluded DMA; conversion diagnostics go to the console.

In a systematic 120-file test of the 2026 collection, **23 files received a loop** (16 at the v0.2.0 tag), 94 were exported without a loop and 3 failed ordinary conversion. These counts describe the selected default subsongs; the archive has no reference loop boundaries for scoring musical correctness. See the [pre-release comparison](tests/LOOP-STUDY.md), [playback tests](TESTING.md#v020-automatic-loops) and [architecture and limits](ARCHITECTURE.md#automatic-psg-loop-detection).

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
