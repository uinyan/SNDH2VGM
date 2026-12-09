# Verification

## Repeat the tests

```sh
npm ci
npm test                         # Node tests, including the real Wasm core
npm run build                    # TypeScript checks + static site and source archive
npx playwright install chromium firefox webkit
npm run test:gui                 # production site served under /converter/
bash scripts/compat.sh           # build native PSG play + independent libvgm; compare audio
```

`compat.sh` needs a native C/C++ toolchain, CMake, make, Git and zlib development files. First run fetches libvgm at its fixed commit. CI rebuilds the Wasm from the vendored sources with Emscripten **4.0.21** before the tests. Linux browser runners should use `npx playwright install --with-deps chromium firefox webkit`.

The GUI-independent interface is `analyze(bytes)` and `convert(song, filename, track, options)` in `src/engine.ts`. The lower-level `trace()` in `src/emulator.ts` supplies the native-cycle binary batches. For private/local test tracks:

```sh
npm run test:music -- "/path/to/song.sndh" "/path/to/packed.snd"
SECONDS_OVERRIDE=10 npm run test:music -- "/path/to/song.sndh"
# Optionally write VGZ to an EXISTING private directory outside the site:
TEST_OUTPUT_DIR=/path/to/private/results npm run test:music -- "/path/to/song.sndh"
# Compare 10-second VGM and VGZ excerpts with native source playback:
bash scripts/compat.sh "/path/to/song.sndh"
```

`test:music` uses the default subsong and Auto duration unless overridden. It independently parses each output and reports duration, write count, compressed size, elapsed time and peak **process** RSS. Use separate directories for files with identical basenames when retaining these test artifacts. No archive download is part of application startup or CI.

## Encoder and emulator

`tests/parse.ts` is an independent command walker using Node Buffer and zlib, not the writer's offsets, wait decoder or gzip implementation. It walks to `66`, sums waits, checks loop command boundaries and sample counts, clock/type/flags, all relative offsets, EOF and the eleven UTF-16LE GD3 strings.

`tests/engine.test.ts` checks absolute rounding over 1,800 seconds (including the 32-bit cycle rollover), short/long/final waits, same-time ordering, repeated R13, loop splitting, Unicode, gzip, stored VGZ-in-ZIP, filename collisions, metadata/duration precedence, malformed and oversize input, track defaults and isolation. Its original, generated 68000 fixtures cover:

- TC50 PLAY writing channel C twice per call; init sets period 284 on channel A (~440.7 Hz), selected track number in R9, and two R13 writes. Native-cycle prefix: ROM `R7=63 @0`, `R0=28 @12`, `R1=1 @36`, `R7=62 @60`, `R8=12 @84`, `R9=2 @124`, `R13=9 @136` and `@160`. The writes 24 cycles apart must survive even when they quantize to the same VGM sample. Five PLAY calls end at cycle 856,508; the EXIT mute is absent.
- Timer A, 2.4576 MHz / 16 / 150, driving a repeating 4-bit PCM ramp independently of the 50 Hz driver. First IRQ volume values 1, 2, 3 at cycles 8,116, 15,948, 23,780; all subsequent nibbles checked for one second. These times describe the pinned emulator, not a scope measurement on a physical Atari.
- DMA-only, combined PSG/DMA, setup without starting playback, **DMA-driven Timer A interrupt** writing to PSG, silent-track warning. Timer and DMA are not replaced by synthetic events.
- A second track, 200 Hz FRMS, endless and unreasonable lengths, packed ICE literal-run fixture, stuck INIT, illegal opcode, failed loop and a clean conversion afterwards.

## Independent player / audio checks

Tested **libvgm 0.1**, commit `b27cbcd54955513c4a4d88b5f5ebd9e853acca0d`, `vgm2wav`, default EMU AY core. Typical commands (automated by `tests/compat.ts`):

```sh
.work/vgm-build/bin/vgm2wav --fade 0 --loops 1 input.vgm out.wav
.work/vgm-build/bin/vgm2wav --fade 0 --loops 1 input.vgz out.wav
.work/vgm-build/bin/vgm2wav --fade 0 --loops 2 loop.vgm loop.wav
```

libvgm recognized VGM v1.51, device family `0x12`, **2,002,653 Hz**, and produced stereo PCM. The header parser separately checks the YM2149 subtype `0x10`. The one-second tone test produced 44,100 frames and the same dominant FFT bin as the original tone. For a 0.2–0.8 s loop, the first pass has 35,280 samples, target 8,820 and repeat length 26,460. The independent player rendered the repeat. `vgm2wav` prints the repeat **length** with the label “Loop at” (`VGMPlayer::GetSongInfo` uses `GetLoopTicks()`); it is not the start sample.

An unpatched native build of the **same source emulator** (`tests/reference.c`) renders the original SNDH; the **independent chip player** renders the VGM/VGZ. The test compares a sequence of normalized semitone-band spectra using 2,048-sample Hann windows. It allows one constant startup alignment (0–300 ms), because upstream PCM skips to the first PLAY marker while the export includes INIT. It does not stretch tempo or require PCM identity. The threshold is mean cosine similarity >0.75; this is a regression check, not proof of perceptual equivalence.

## Real files and measurements

Local measurements on **Apple M1 Pro, macOS 15.7.3, Node 23.10.0**. Files from the 2026 long-filename collection present in the inspected ym2149-rs checkout, `website/player/sndh_lf_2026/`. Default subsongs, VGZ, no loop:

| Verified input (SNDH title) | Duration source | Exported s | Writes | VGZ bytes | Engine + gzip s |
|---|---|---:|---:|---:|---:|
| mOdmate – Plastic Pop (no timers) | FRMS 4,223 | 84.480 | 52,290 | 18,740 | 1.08 |
| mOdmate – Plastic Pop | FRMS 8,447 | 84.490 | 406,879 | 283,604 | 2.13 |
| Dma-Sc – Purple Tone | FRMS 10,786 | 215.751 | 970,398 | 1,064,870 | 4.37 |
| Tao – 150 MPH (MS3.0), `Tao/TSD_STe/150_mph.sndh` | fallback | 180.000 | 2 | 374 | 11.39 |
| !Cube – Blink | FRMS 39,892 | 199.615 | 1,187,683 | 1,081,198 | 6.25 |

The five conversions in one Node process reached peak RSS **135,536 KiB** (132.4 MiB). RSS includes Node, tsx, Wasm and allocation overhead; it is not the memory per event or a browser-tab memory measurement. Timings exclude reading/analyzing the file, ZIP and UI, and vary with host load. Full VGZ outputs for all five were also opened and rendered by `vgm2wav` to `/dev/null`, exit status 0.

Separately, **5,897** `.sndh` files in that local collection passed unpacking and metadata inspection without a parser warning. This was a header compatibility check, not a playback or audio comparison of all 5,897 files.

Both uncompressed VGM and VGZ **10-second excerpts** passed the PCM checks: Plastic Pop (no timers) 0.964, Plastic Pop 0.952, Purple Tone 0.903, Blink 0.897. Tao's MS3.0 file **activated STE DMA**: both formats loaded at the expected length, but there was no active PSG volume write. Its DMA music is not reproduced; it is not counted as an audible PSG comparison pass. A different, older **ICE!-packed** `examples/sndh/Tao/Steps/150_mph.sndh` (Tao / Cream, TIME 307) was verified for 10 s, 19,467 writes, similarity 0.915. It is distinct from the MS3.0 file.

## Additional validation

These are local v0.1.0 results, not an archive-wide compatibility percentage. Only the input filenames, measurements and test code are distributed.

### Clock and chip settings

Checked the [PSG play source at `879dbb3`](https://github.com/frno7/psgplay/tree/879dbb378c7253f914a5742458026fb70a7d14f6), including its [toslibc gitlink](https://github.com/frno7/toslibc/tree/ca1c590fd62fc4946c5f636a340f878d1a0b661b). The source paths below are relative to the vendored emulator tree:

| Quantity | Source and evaluation | Check on emitted VGM |
|---|---|---|
| CPU time base | `lib/toslibc/include/toslibc/asm/machine.h` defines `ATARI_STE_PAL_MCLK=32084988`, `ATARI_STE_CPU_CLK_DIV=4`; `include/atari/machine.h` divides them: **8,021,247 Hz**. `lib/atari/machine.c:machine_cycle()` adds cycles run inside the current slice. | Used for event-to-sample conversion, **not** written as the audio chip clock. |
| PSG input | The same toslibc header defines a separate oscillator, `ATARI_STE_EXT_OSC=8010613` and `ATARI_STE_SND_PSG_CLK_DIV=4`. `include/atari/psg.h` uses C integer division: 2,002,653.25 → **2,002,653 Hz**. `lib/atari/psg.c:psg_device` uses this frequency, divisor 1. `lib/atari/device.c:device_cycle()` converts from CPU time. | `$74..77 = DD 8E 1E 00` (little endian); neither 2 MHz nor CPU/4. |
| Chip and divider | `psg_reset()` selects cf2149 `CLKDIV8`; `lib/cf2149/module/cf2149.c:cf2149_rd_ac()` takes eight input clocks per digital step in this mode, versus sixteen in the alternate mode. | `$78=10` hex: YM2149. `$79=01`: VGM default legacy output levels; bit 4 clear, **no additional /2**, ZX panning off. Bit 0 is a player output convention, not an Atari hardware register or an analogue DAC model. |

`tests/accuracy.ts` checks both Wasm accessors. The independent VGM reader checks the actual header on each file; libvgm reads the type/flags from `$78/$79`, and its EMU2149 and MAME cores reported `Clock 2002653`. The tone below gives a separate pitch check on the effective clock/divider. These are properties of the selected PAL STE model, not measurements of a physical oscillator.

### Tao: full Auto-duration conversions

2026 long-filename collection from [ym2149-rs `5e42228`](https://github.com/slippyex/ym2149-rs/tree/5e42228c0b00f76d40fd748e712b913cca8647f8), under `website/player/sndh_lf_2026/Tao/`. Default subsong 1, no loop, VGZ. Mean = all data writes / actual emulated seconds. Peak = largest **count in a fixed 1-second window starting at INIT**, not a sliding peak. Counts include initialization, repeats and writes to the mixer with no audible effect.

| Input and edition | Seconds | DMA observed | Writes | Mean/s | Peak in 1 s |
|---|---:|:---:|---:|---:|---:|
| `Songs_That_Make_U_Go_Mmh2/150_mph.sndh` – STMYGM 2, MS 2.1 | 307.209 | No | 458,307 | 1,491.84 | 2,443 |
| `Steps/150_mph.sndh` – 150 Mph (SID), MS 2.11 | 307.209 | No | 805,499 | 2,621.99 | 3,873 |
| `TSD_STe/150_mph.sndh` – 150 Mph (TSD), header **150 MPH (MS3.0)** | 180.000 | Yes | 2 | 0.011 | 1 |
| `Steps/The_Powerman.sndh` – The Powerman, MS 2.11 | 277.428 | No | 632,794 | 2,280.93 | 4,259 |
| `Songs_That_Make_U_Go_Mmh2/Powerman.sndh` – STMYGM 2, MS 2.1 | 277.428 | No | 512,974 | 1,849.03 | 3,761 |
| `Sillyride.sndh` – converter tag **MagicSynth 2.80** | 163.292 | No | 597,216 | 3,657.36 | 4,227 |
| `Songs_That_Make_U_Go_Mmh2/Androids.sndh` – MS 2.1 | 176.649 | No | 304,401 | 1,723.20 | 4,301 |

“SID” here identifies the [Steps release](https://demozoo.org/productions/65386/) and its PSG effect, not a SID chip in the VGM. The other MS 2.x labels come from the embedded driver strings. TSD was found in the STE directory: it is the **same MS3.0 variant tested previously**, not a fourth PSG arrangement. The SHA-256 prefixes of the three 150 Mph inputs in table order are `109bb08cc3a9`, `47cd73d3dbc8`, `3cf203067a51`.

### Register accuracy vs. audio similarity

**Register comparison:** an unmodified native PSG play renders the original SNDH. The test harness enables its existing MMU trace, observes INIT and decodes PSG address-select and data writes (upper byte on word accesses). It compares them one-for-one with `tests/parse.ts` reading the *finished VGM*: same register, byte, order and `round(nativeCycle × 44100 / cpuHz)`. This is independent of the WebAssembly capture hook and VGM writer, but both machine implementations are builds of PSG play.

For the **first 20 seconds** of each input: **177,160/177,160** writes matched across the seven Tao rows above. Including the three synthetic controls, the two mixed-DMA examples below and the five previously studied PSG inputs (including the older ICE Steps rip), **678,705/678,705** matched. **180,829** consecutive writes landed on the same sample as their predecessor. Sillyride alone retained **577 same-value R13 retriggers**. Maximum absolute timestamp error against native time was **11.33784 µs** (half a 44.1 kHz sample); using absolute times avoided accumulating a rounding error through the excerpt.

**Audio comparison:** native PSG play PCM vs. the default libvgm EMU core, 16-bit stereo/44.1 kHz. Offset = native recording marker (digital sample index × 8 / PSG Hz) minus INIT time; no musical feature was used to choose it. We compare left-channel samples from 5–19 s of the native render with the corresponding VGM samples. `wave r` is signed Pearson correlation of those samples (no polarity flip or phase adjustment); `level r` compares their 10 ms RMS contours after removing local DC. `spectrum` compares 4,096-sample Hann windows, 10 ms hop and 85 normalized semitone bands; its offset is rounded to the nearest hop. Higher values indicate closer agreement; none is a listening score.

| Input | Marker offset, ms | Wave r | Level r | Spectrum cosine |
|---|---:|---:|---:|---:|
| 150 MPH – STMYGM 2 | 8.82 | 0.145 | 0.558 | 0.951 |
| 150 Mph – Steps / SID | 8.87 | 0.234 | 0.466 | 0.921 |
| The Powerman – Steps | 8.41 | 0.205 | 0.501 | 0.901 |
| Powerman – STMYGM 2 | 8.39 | 0.290 | 0.361 | 0.904 |
| Sillyride | 11.52 | 0.686 | 0.583 | 0.884 |
| Androids – STMYGM 2 | 9.05 | 0.058 | 0.384 | 0.939 |
| Plastic Pop (no timers) / Plastic Pop | 19.91 / 20.34 | 0.390 / 0.771 | 0.875 / 0.883 | 0.969 / 0.954 |
| Purple Tone / Blink | 30.07 / 154.90 | 0.365 / 0.656 | 0.944 / 0.893 | 0.922 / 0.917 |

- **Pitch:** period 284 gives `2002653/(16×284) = 440.725 Hz`; the strongest 14-second FFT bin was **440.714 Hz in both renders**. This checks for an incorrect master clock or extra divider. On polyphonic music the strongest partial is not necessarily the same note: the Steps excerpt peaked at **191.36 vs 633.29 Hz** even though *all* its period writes matched. No claim of identical timbre or note-by-note transcription is made.
- **Tempo:** the native and exported register timelines agreed to half a sample, including timing of note and level changes. As a separate audio check, the best spectral lag on a 10 ms grid was 10 ms in both the early (0.5–4.5 s) and late (15–19 s) windows for both 150 MPH PSG versions, both Powermans and Sillyride. The dominant level modulation of the two 150 MPH versions was **8.36 Hz in both players**. Androids' repetitive intro gave an ambiguous lag (300 then 10 ms); timing there is supported by the bus comparison, not a reliable PCM tempo estimate.
- **Envelope and fast timers:** a rising R13 hardware envelope at period 512 measured **15.288 Hz** in both, versus expected 15.279 Hz; level r = **0.973**. The Timer A 1,024-updates/s, 16-step volume ramp measured **64.008 Hz** in both, level r = **0.697**. Its 22,487 writes, including the changes between PLAY calls, all matched. The 8.36 Hz music-level modulation above is not being mistaken for this ISR rate.
- **Separating causes:** changing *only* libvgm's AY core (same VGM, clock, waits, alignment and comparison) changed the Steps waveform r from **0.234 (EMU) to 0.701 (MAME)**, and its spectrum score from **0.921 to 0.953**. The steady tone had r = **−0.999 vs +0.964**, with the same pitch. This demonstrates a renderer contribution independent of the encoder. To repeat the control, select `set_core(plrEngine,DEVID_AY8910,FCC_MAME)` before `player.Start()` in a local `vgm2wav.cpp` build. Native PSG play uses its empiric ST DAC and an 8-tap downsampler; VGM does not encode the DAC, filtering or initial oscillator phase. Quantization can also affect fast writes; the event timing error was measured above. The remaining waveform differences were **not** uniquely apportioned to these causes. No missing write, tempo drift in the event stream or clock-setting defect was found in the compared excerpts.

### Mixed vs. effectively DMA-only

| Input | Auto result | Independent PCM evidence |
|---|---|---|
| **150 MPH (TSD / MS3.0)** | Actual DMA; both writes are R7 (`3F` at sample 0 and `FF` at 113,110). No R8–10 volume. | Native original had AC RMS 2,501 (left, 1–20 s, int16 units); **all 7,938,000 exported stereo frames were zero** over 180 s. |
| Mad Max – **Wings of Death STE** | DMA + PSG; 118,275 writes in 215.047 s. | The 20 s VGM retained 11,003 writes and measurable PSG (AC RMS 1,889); the original contains additional DMA audio. |
| Dma-Sc – **Travellers** | DMA + PSG; 668,698 writes in 180 s. | First 10 s: **5,292 writes but no active PSG volume**; by 20 s the exported PSG had AC RMS 1,573. A short silent export is not proof the whole song is DMA-only. |

DMA is measured at runtime, not inferred from a filename, FLAG, or low write count. The old conversion logs could end in `[ OK ]` even on a confirmed silent output. The per-output severity and per-file state now identify likely silence while preserving the download and the warning count. This conservative signal means *no nonzero channel level or envelope-enable write during the export*. It is not a general audio-energy detector: a nonzero volume write need not yield audible music.

### Batch results and memory

One sequential Node process, no forced GC, one VGZ at a time, Auto duration/default track, no loop. `tests/batch.ts` selected 120 unique files by sorting the 5,897 relative `.sndh` paths and taking index `floor(i × 5897/120)` for `i=0..119`. Each completed VGZ was independently inflated and parsed, then discarded. This is a systematic sample, not a random estimate of the archive's error rate.

| Auto outcome (mutually exclusive) | Count |
|---|---:|
| Clean success | 112 |
| Output with warnings | 5 |
| Failure (excluding timeout) | 3 |
| Timeout / stalled execution | 0 |

The **117 outputs** represent **16,850.24 emulated seconds** and **23,540,475 writes**. Five had observed DMA and no active PSG volume; these were also the only outputs with **≤10 PSG writes** (2, 8, 8, 8, 8). Those five are overlapping diagnostics, not additional failures. Counting DMA observed before failure on a diagnostic rerun gives **six inputs with observed DMA**, five completed. None of the other failed runs had observed DMA before stopping.

| Failure | Recheck |
|---|---|
| `Mad_Max/Games/Warp_Digi.sndh` | Hit the existing 64 MiB command-stream limit around 690.45 emulated seconds; no partial output. This is an implementation limit, not a VGM format limit. |
| `Proto/DMA/CobraCOM.sndh` | Default Atari exception at about 8.26 s / 1,633 PLAY entries. No observed DMA before failure, despite the directory name. |
| `Tomchi/DMA/Fog.sndh` | Default Atari exception at about 69.74 s / 3,470 PLAY entries, after DMA had started. |

An instruction observer on unmodified native PSG play reproduced **both** exception-handler entries at the same PLAY counts (`$E000B8`, at 8.257475 and 69.736207 seconds from INIT). These failures precede VGM encoding; this does not show whether the original drivers fail on Atari hardware.

In a separate **Chromium GUI** batch, the same 120 files plus TSD 150 MPH and Travellers were each limited to **10 seconds**. The normal sequential Worker path and ZIP download produced **114 clean, 7 warnings, 1 failure** (CobraCOM), **0 watchdog timeouts**. All **121** entries of the **1,106,775-byte ZIP** independently parsed to 441,000 samples. The two later Auto failures above are not expected in a ten-second run.

**Memory (Node process, MiB):** baseline RSS 102.4; after files 30/60/90/120: **89.5 / 98.3 / 87.3 / 107.9**. Process high-water mark **152.2 MiB** (155,832 KiB). For a controlled repeat, one process analyzed Sillyride once and converted its first 20 s **50 times**, releasing results and requesting GC at ten-run checkpoints. All 50 VGZs had the same SHA-256. After GC, RSS at 0/10/20/30/40/50 runs was **94.5 / 108.6 / 108.7 / 120.4 / 119.9 / 123.6 MiB**; JS heap used went from **7.8 to 7.1 MiB**, process peak **131.4 MiB**. RSS did not return to baseline. These are finite runs including native allocations, zlib and Wasm, not proof of leak freedom. The Node measurement excludes browser workers, Blob storage and the cost of retaining a whole batch for ZIP.

### Repeat the additional checks

```sh
# Use a private local copy of the collection. No music is downloaded by these tests.
ROOT=/path/to/sndh_lf_2026
node --import tsx tests/batch.ts "$ROOT"
node --import tsx tests/batch.ts "$ROOT/Tao" Steps/150_mph.sndh TSD_STe/150_mph.sndh Sillyride.sndh
bash scripts/compat.sh                   # builds reference-render and vgm2wav
# In a test-only Python environment: pip install numpy scipy
PYTHON=python3 node --import tsx tests/accuracy.ts "$ROOT"/Tao/{Steps/150_mph,Steps/The_Powerman,TSD_STe/150_mph,Songs_That_Make_U_Go_Mmh2/150_mph,Songs_That_Make_U_Go_Mmh2/Powerman,Songs_That_Make_U_Go_Mmh2/Androids,Sillyride}.sndh
```

The audio script also runs the three synthetic controls. `VGM2WAV` and `SNDH_REFERENCE` can override the executable paths. Measurements here used NumPy 2.5.5 and SciPy 1.18.1; neither is an application or CI dependency. PCM and bus traces for this check live only in a temporary directory. During verification a synthetic fixture's adjoining numeric tags caused the upstream reader to miss TC50 and select VBL instead. The test header now terminates the fields so both reference and converter use TC50. This was a comparison-fixture issue, not a reason to change real-song timing.

## Browsers and remaining scope

Playwright **1.56.1**, macOS, headless **Chromium 141.0.7390.37**, **Firefox 142.0.1** and **WebKit 26.0**. `tests/gui.spec.ts` exercises file chooser, actual drag/drop events, multiple adds/removals, all/individual tracks, single and batch downloads for both formats, ZIP contents, manual seconds/loops, an invalid loop in a batch, bad input, DMA warnings and killing/restarting a busy Worker.

Local run: **10/10** engine test groups and **15/15** browser tests (five scenarios on each of three engines, including an explicitly labelled but downloadable likely silent result) passed. TypeScript checks and production static build passed.

In the initial v0.1.0 release check, the footer's source archive was also extracted into an empty directory: `npm ci`, `npm run wasm`, `npm test`, `npm run build` and `npm run test:gui` all passed there. The rebuilt embedded Wasm module was byte-for-byte identical with the same SDK on this host; the emulator binary was not changed in the additional verification. In a separate Chromium check against the local production preview, conversion of a private fixture made only same-origin GET requests for the page, CSS, application and worker scripts; the filename and file bytes were never sent.

These tests do not establish compatibility with every VGM player, all SNDH drivers, iOS Safari, older browser releases or actual AY/YM hardware. No real-machine tests, listening-panel assessment or live GitHub Pages deployment were performed. Build/test/deployment workflow definitions are supplied; hosted CI results depend on running them in a published repository.

## Pre-release checks: GD3, resources and distribution

### Full GD3 extraction, before and after

We converted three actual inputs with the original writer, retained the outputs privately, then converted the same bytes, settings and subsong with the revised writer. These are **extracted strings**, in GD3 order; `""` is an empty string. A value without an arrow is identical before and after. Notes A–C below are the complete old Notes, including their original line breaks.

| GD3 field | A: `Plastic_Pop.sndh` | B: `Wings_of_Death_STe.sndh` | C: `150_mph.sndh` (TSD_STe) |
|---|---|---|---|
| Track name (English) | Plastic Pop | Wings of Death STE | 150 MPH (MS3.0) |
| Track name (Japanese) | `""` | `""` | `""` |
| Game name (English) | `""` | `""` | `""` |
| Game name (Japanese) | `""` | `""` | `""` |
| System name (English) | Atari ST | Atari ST | Atari ST |
| System name (Japanese) | `""` | `""` | `""` |
| Original track author (English) | mOdmate | Mad Max | Tao |
| Original track author (Japanese) | `""` | `""` | `""` |
| Release date | 2024 | 1990 | 2000 |
| VGM creator | `""` → `SNDH2VGM v0.1.0` | `""` → `SNDH2VGM v0.1.0` | `""` → `SNDH2VGM v0.1.0` |
| Notes | A → `""` | B → `STE DMA audio excluded.` | C → `STE DMA audio excluded. PSG output may be silent.` |

**Old Notes A** (263 characters):

```text
Converted from SNDH using SNDH2VGM v0.1.0.
Emulator: PSG play (879dbb3)
Source: Plastic_Pop.sndh
Subsong: 1
Duration: 84.490356 s (FRMS: 8447 play calls (nominal 100 Hz))
SNDH ripper: Not ripped (original track)
SNDH converter: maxYMiser by Gareth Morris (c) 2025
```

**Old Notes B** (212 characters):

```text
Converted from SNDH using SNDH2VGM v0.1.0.
Emulator: PSG play (879dbb3)
Source: Wings_of_Death_STe.sndh
Subsong: 1
Duration: 20.000000 s (manual)
SNDH ripper: Grazey
SNDH converter: Grazey
STE DMA audio excluded.
```

**Old Notes C** (218 characters):

```text
Converted from SNDH using SNDH2VGM v0.1.0.
Emulator: PSG play (879dbb3)
Source: 150_mph.sndh
Subsong: 1
Duration: 180.000000 s (180 s fallback)
SNDH ripper: Not Applicable
SNDH converter: Grazey
STE DMA audio excluded.
```

**Provenance:** title (`TITL` plus the selected subsong name when present), composer (`COMM`) and year (`YEAR`) are copied from SNDH. No filename fallback, invented game, translation or more precise date is added. On actual named subsong 2 of `ADN_Quiz.sndh`, the current 11 strings in order were `["ADN Quiz 2025 — 100 Drion","","","","Atari ST","","AD","","2025","SNDH2VGM v0.1.0",""]` (two-second VGM). The existing `Atari ST` system label describes the input platform; it is not a source text tag. Creator and the short DMA note are supplied by SNDH2VGM. `COMM` means **composer**, not comment. The supported SNDH tag set has no separate free-form Notes field. Original `RIPP`/`CONV` strings are source credits, not the VGM creator; their full text is now logged, including qualifiers such as “Not ripped (original track)”. We do not mine the replay binary for strings or claim support for unknown/private tags.

**Structural and player check:** new Notes lengths were **0 / 23 / 49** characters. GD3 version `$00000100`, all 11 UTF-16LE strings, final NULs, payload lengths, file-relative fields and EOF were independently decoded after gunzipping when applicable. The GD3 payloads shrank **608→112 / 520→172 / 518→210 bytes**, respectively. A non-BMP character and named subsong are covered by the encoder test.

| Output, track 1 | Settings | Writes | Total samples | Loop start / repeat samples | PCM frames compared |
|---|---|---:|---:|---|---:|
| A, VGM | Auto | 406,879 | 3,726,025 | none | 3,726,025 |
| B, VGZ | Manual 20 s, loop 2–20 s | 11,003 | 882,000 | 88,200 / 793,800 | 1,675,800 |
| C, VGZ | Auto (180 s fallback) | 2 | 7,938,000 | none | 7,938,000 |

Every byte before GD3 matched except the EOF length field, including the header's GD3 pointer, loop pointer, writes, waits and `$66`. The SHA-256s of the command areas (including `$66`) before **and** after:

```text
A fb58d0c2e6e56020f6c561afe8ba2254a4a0e61fef0152b344770a6980d4f789
B 09ddbfc48f72f1bf460165469024d060f97b1b7cfc5cc38b2ee0604c935e2d5b
C 2cd81eadc4155aa50b53b28817adfe5548d1c44d829090193d2a04fddf1d3725
```

libvgm `vgm2wav --fade 0 --loops 1` (2 for B) decoded all six files. Stereo int16 PCM was byte-identical for each before/after pair, including B's repeat and C's silence. Earlier size/benchmark tables describe the metadata emitted at the time of those runs.

### 50, 100 and 200 conversions

Same M1 Pro host. Node 23.10.0: analyze Sillyride once; sequentially convert the first 20 seconds, default track, VGZ, 200 times in one Wasm instance. Parse each result (61,556 writes), hash and release it. Every 10 runs, yield one turn, request GC with `--expose-gc`, and read `process.memoryUsage()`/`resourceUsage()`. All 200 VGZ hashes matched. Browser: Chromium 141 production GUI, two one-second tracks (Sillyride and Wings of Death STE) per ZIP, 100 batches on the same page. At 25-batch intervals, request page GC and sample the summed `ps` RSS of the four Chromium processes reported by CDP; then download, parse and discard the ZIP. Browser RSS includes shared pages potentially counted more than once; the JS heap column measures only the page. Neither RSS series measures solely the converter's allocations.

| Completed track conversions | Node RSS, MiB | Node used JS heap, MiB | Browser process RSS sum, MiB | Browser page JS heap, MiB |
|---:|---:|---:|---:|---:|
| 0 (after analysis) | 96.39 | 7.79 | 295.56 | 1.71 |
| 50 | 109.64 | 7.09 | 344.95 | 1.86 |
| 100 | 106.29 | 7.15 | 359.19 | 1.88 |
| 150 | 112.60 | 7.16 | 348.52 | 1.91 |
| 200 | 128.48 | 7.16 | 352.86 | 1.92 |

Node peak RSS was **144.23 MiB**, reached by run 20. RSS fluctuated and rose again late in the run; it did **not** demonstrate convergence to a single value. The Wasm backing buffer remained the same **32 MiB**; reported Node `arrayBuffers` stayed at 0.64 MiB after GC and `external` was 39.78 MiB at checkpoints 50–200. The input allocation is freed in `finally` after the machine copies it. Freed regions can be reused inside Wasm without shrinking its linear memory; native allocators and the browser may likewise retain pages. RSS alone does not measure unreachable objects or allocation-site retention. No memory-management change was warranted by this test.

After analysis, each browser batch spawned two conversion workers and one ZIP worker. Instrumentation counted **302 created / 302 terminated**, zero live workers at each checkpoint, including after Clear. Each worker owns its Wasm instance (ZIP needs no initialized emulator). The 100 transfers of ZIP inputs detached both page-side buffers; the ZIP result buffer was transferred back. There was one live Blob URL for the current download. Reruns revoked 99; Clear revoked the last (**100 created / 100 revoked**). After Clear: RSS sum 357.36 MiB, page heap 1.91 MiB. On a non-persisted `pagehide` the cleanup handler also revokes the URL; a persisted page keeps its download. Cancellation/error/timeout use the same worker-termination path. These checks do not establish a browser memory ceiling or leak freedom for arbitrary workloads.

### Output limit, Pages layout and release contents

- **64 MiB is per uncompressed command stream**, not per input, final VGM, VGZ or ZIP. It counts PSG commands, waits and `$66`; the 128-byte header and GD3 are outside it. A boundary test accepted 22,369,621 same-time writes plus `$66` (exactly 67,108,864 command bytes). With that many writes and a final wait exceeding the remaining byte it rejected the output. In Chromium, `Warp_Digi.sndh` reached the limit with Auto + VGZ: the GUI logged the cause and the **Duration → Manual** workaround, with no partial download. Retrying the same selection at 10 seconds returned a valid 441,000-sample VGZ with 283,512 writes. The independent 128 MiB aggregate-output limit is unchanged.
- Served only the contents of `dist/` under **`/sndh2vgm/`** on loopback, with an external-request guard. During the 100 Chromium ZIP batches, the only network paths were the page, its CSS, its entry script and its worker script. All requests were same-origin GETs without payloads or filenames. Wasm is embedded in the worker bundle; no `.wasm` download, CDN, backend request or WebSocket was observed. All three browser engines also converted a private fixture under `/projects/sndh2vgm/` and retrieved the matching source archive and notices. The WebKit guard had to allow same-origin `blob:` reads for local files; they never reached the HTTP server. External footer links require user navigation. No public deployment was performed.
- The static site ships the page, three bundled assets, notices and matching `source.tar.gz`. The project license, package metadata and footer specify GPL-2.0-only. The source includes the pinned dependency lock, three vendor snapshots (emulator with submodules, embedded runtime sources, fflate source), notices, downstream patch, C adapter, TS sources, test sources and build scripts. The release check inspected the outer archive and embedded snapshots; real tracks, VGM/VGZ/WAV results, local SDK/checkouts, logs, caches and development paths were absent. Ownership headers previously contained the local build account; they are now neutral. Member names, file contents and modes of the vendor snapshots were verified unchanged.
- From a clean extraction of the release candidate's source and a fresh `npm ci`, Emscripten 4.0.21 rebuilt the embedded Wasm module byte-for-byte (JS-with-Wasm SHA-256 `35e0f5833121e91b44d59b459aa9591827e046046e2431cd743fb2796d866dea`). The native reference and libvgm were also rebuilt. The 20-second bus/PCM suite was rerun on 17 inputs (including three controls): **678,705 writes matched**. Physical chip playback, retail/mobile browser memory behavior, indefinite runs and hosted GitHub Actions/Pages remain unverified.
- The final Auto run on the same 120 files reproduced all previous outcomes: **112 clean, 5 warnings, 3 failures, 0 timeouts**. Duration, write count and peak density matched for every completed file.
