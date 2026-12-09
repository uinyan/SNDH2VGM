import {analyze, convert, type Log} from './engine';
import {MAX_FILE} from './ice';
import {tracks} from './timing';
import {outputName, zip} from './archive';
import type {Request, Reply} from './protocol';
const reply = (msg: Reply, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg,transfer);
const log: Log = (level,text) => reply({kind:'log',level,text});
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
self.onmessage = async ({data:req}: MessageEvent<Request>) => {
  try {
    if (req.kind === 'zip') {
      const bytes = zip(req.files) as Uint8Array<ArrayBuffer>;
      reply({kind:'output',output:{name:'SNDH2VGM.zip',bytes},warnings:false},[bytes.buffer]);
      reply({kind:'end',failures:0}); return;
    }
    if (req.file.size > MAX_FILE) throw Error('File exceeds 4 MiB.');
    log('INFO',`Reading ${req.file.name}`);
    const song = await analyze(new Uint8Array(await req.file.arrayBuffer()),log);
    reply({kind:'meta',meta:song.meta});
    let failures = 0;
    if (req.kind === 'convert') {
      const selected = tracks(song.meta,req.mode);
      for (const [i,track] of selected.entries()) {
        try {
          reply({kind:'state',state:'Converting'});
          const result = await convert(song,req.file.name,track,req.options,log,
            (seconds,f) => reply({kind:'progress',seconds,track,fraction:(i+f)/selected.length}),
            () => reply({kind:'state',state:'Compressing'}));
          const name = outputName(req.file.name,req.options.format,selected.length > 1 ? track : undefined);
          reply({kind:'output',output:{name,bytes:result.bytes},warnings:!!result.warnings.length,
            likelySilent:result.likelySilent},[result.bytes.buffer]);
        } catch(e) {
          failures++; log('ERROR',`${req.file.name}, subsong ${track}: ${message(e)}`);
          // A trapped Wasm instance must not run another subsong.
          if (e instanceof WebAssembly.RuntimeError) throw e;
        }
      }
    }
    reply({kind:'end',failures});
  } catch(e) { reply({kind:'error',text:message(e)}); }
};
