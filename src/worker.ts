import {analyze, convert, type Log, type Phase} from './engine';
import {MAX_FILE} from './ice';
import {tracks} from './timing';
import {outputName, zip} from './archive';
import {songsFromZip} from './zip-input';
import type {Request, Reply} from './protocol';
const reply = (msg: Reply, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg,transfer);
const detail: Log = (level,text) => reply({kind:'log',level,text,verbose:true});
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
self.onmessage = async ({data:req}: MessageEvent<Request>) => {
  try {
    if (req.kind === 'unzip') {
      const imported = await songsFromZip(req.file,req.queuedBytes);
      reply({kind:'songs',imported});
      reply({kind:'end',failures:0}); return;
    }
    if (req.kind === 'zip') {
      const bytes = zip(req.files) as Uint8Array<ArrayBuffer>;
      reply({kind:'zip',bytes},[bytes.buffer]);
      reply({kind:'end',failures:0}); return;
    }
    if (req.file.size > MAX_FILE) throw Error('File exceeds 4 MiB.');
    detail('INFO',`Reading ${req.file.name}`);
    const song = await analyze(new Uint8Array(await req.file.arrayBuffer()),(level,text) => {
      if (level !== 'WARN') detail(level,text);
      else if (req.kind === 'inspect') reply({kind:'log',level,text:`${req.file.name}: ${text}`});
    });
    const {meta} = song;
    if (req.kind === 'inspect')
      detail('INFO',`FRMS: ${meta.frames.join(', ') || '—'}; TIME: ${meta.times.join(', ') || '—'}; timer ${meta.timer} @ ${meta.rate} Hz.`);
    reply({kind:'meta',meta:song.meta});
    let failures = 0;
    if (req.kind === 'convert') {
      const selected = tracks(song.meta,req.mode);
      const ordinary = req.options.autoLoop && !req.options.loop ? .70 : .94;
      for (const [i,track] of selected.entries()) {
        const warnings = [...meta.warnings];
        let phase: Phase = 'convert';
        try {
          const result = await convert(song,req.file.name,track,req.options,(level,text) => {
            // Keep progress on the meter. Engine callers outside the UI
            // still have the original diagnostics.
            if (level === 'INFO' && /^(Rendering \d+\.\d+ s · |Loop analysis: replay \d)/.test(text)) return;
            if (level === 'WARN' && !text.startsWith('Generated ')) warnings.push(text);
            else detail(level,text);
          },
            (stage,f,seconds) => {
              phase = stage;
              const fraction = stage === 'convert' ? ordinary*f
                : stage === 'loop' ? .70+.24*f : stage === 'encode' ? .94 : .98;
              reply({kind:'progress',seconds,phase,track,fraction:(i+fraction)/selected.length});
            });
          const name = outputName(req.file.name,req.options.format,selected.length > 1 ? track : undefined);
          let loopNote: string | undefined;
          if (result.loopStart !== undefined) {
            loopNote = `loop: ${(result.loopStart/44100).toFixed(3)} - ${(result.samples/44100).toFixed(3)} s`;
          } else if (result.analysis) {
            loopNote = result.analysis.reason.startsWith('analysis limit:') ? 'no loop; analysis limit' : 'no loop detected';
          }
          reply({kind:'output',output:{name,bytes:result.bytes},samples:result.samples,warnings:result.warnings,
            likelySilent:result.likelySilent,loopNote},[result.bytes.buffer]);
        } catch(e) {
          failures++;
          const trackName = `${req.file.name}, subsong ${track}`;
          if (warnings.length) reply({kind:'log',level:'WARN',text:`${trackName}: ${warnings.join(' ')}`});
          // A trapped Wasm instance must not run another subsong.
          if (e instanceof WebAssembly.RuntimeError) throw Error(`Subsong ${track}: ${message(e)}`);
          reply({kind:'log',level:'ERROR',text:`${trackName}: ${message(e)}`});
        }
        if (i+1 < selected.length)
          reply({kind:'progress',phase,track,fraction:(i+1)/selected.length});
      }
    }
    reply({kind:'end',failures});
  } catch(e) { reply({kind:'error',text:message(e)}); }
};
