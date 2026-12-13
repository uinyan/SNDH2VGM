import {unpack} from './ice';
import {metadata} from './metadata';
import {EMULATOR, core, trace} from './emulator';
import {timing, type Options} from './timing';
import {gd3} from './gd3';
import {VgmEncoder} from './vgm';
import {gzip} from './archive';
import {EventTape} from './loop';
import {analyzeLoop} from './loop-analysis';
export type Level = 'INFO' | 'WARN' | 'ERROR' | ' OK ';
export type Log = (level: Level, text: string) => void;
export type Phase = 'convert' | 'loop' | 'encode' | 'compress';
type Progress = (phase: Phase, fraction: number, seconds?: number) => void;
export async function analyze(input: Uint8Array, log: Log = () => {}) {
  log('INFO',`Initializing ${EMULATOR}`);
  const m = await core();
  if (input[0] === 73 && input[1] === 67 && input[2] === 69 && input[3] === 33) log('INFO','ICE! compression detected.');
  const data = unpack(input);
  if (data !== input) log('INFO',`Expanded ${input.length} → ${data.length} bytes.`);
  const meta = metadata(data,m._atari_char);
  log('INFO',`${meta.title || '(untitled)'} · ${meta.count} subsong(s), default ${meta.defaultTrack}`);
  if (meta.ripper) log('INFO',`SNDH ripper: ${meta.ripper}`);
  if (meta.converter) log('INFO',`SNDH converter: ${meta.converter}`);
  for (const w of meta.warnings) log('WARN',w);
  return {data,meta};
}
export type Song = Awaited<ReturnType<typeof analyze>>;
export async function convert(song: Song,file: string,track: number,opt: Options,
  log: Log = () => {}, progress: Progress = () => {}) {
  const started = performance.now(), {data,meta} = song, m = await core();
  const plan = timing(meta,track,opt);
  const warnings = [...meta.warnings];
  function warn(msg: string) {warnings.push(msg); log('WARN',msg);}
  plan.warnings.forEach(warn);
  const clock = {cpuHz:m._cpu_hz(), psgHz:m._psg_hz()};
  log('INFO',`${file}: CPU ${clock.cpuHz} Hz; PSG ${clock.psgHz} Hz.`);
  let writer = new VgmEncoder(clock,opt.loop && Math.round(opt.loop.start*44100));
  const tape = opt.autoLoop && !opt.loop ? new EventTape() : undefined;
  const target = plan.frames ? `${plan.frames} calls` : `${plan.seconds} s`;
  log('INFO',`Subsong ${track}/${meta.count}. Duration: ${plan.source} (${target})` + (opt.loop?.end !== undefined ? `; loop end ${opt.loop.end} s` : ''));
  let logAt = -Infinity;
  const tracePlan = {...plan, track,timer:meta.rate*256+meta.timer.charCodeAt(0)};
  const result = trace(m,data,tracePlan,
    w => { writer.append(w); tape?.push(w); }, (seconds,calls) => {
      const fraction = plan.frames && opt.loop?.end === undefined ? calls/plan.frames : seconds/plan.seconds;
      progress('convert',Math.min(1,fraction),seconds);
      if (performance.now()-logAt > 1500) {
        log('INFO',`Rendering ${seconds.toFixed(2)} s · ${calls} play calls · target ${target}`); logAt = performance.now();
      }
    });
  let ticks = result.ticks, seconds = ticks/clock.cpuHz;
  if (opt.loop?.end !== undefined && Math.round(seconds*44100) < Math.round(opt.loop.end*44100))
    throw Error('Loop end is beyond the actual FRMS track length.');
  if (plan.frames && !result.frameEnd && opt.loop?.end === undefined)
    throw Error('FRMS target not reached within 1800 seconds.');
  const likelySilent = !writer.hasVolume;
  if (result.dma) {
    warn('STE DMA audio detected.');
    warn(likelySilent ? 'No active PSG volume write during DMA playback; exported PSG may be silent.'
      : 'PSG volume activity and DMA playback detected; only YM2149/PSG audio will be exported.');
  } else if (/[e0-9A]/.test(meta.flags[track-1] || '')) warn('STE/DMA declared; DMA playback was not observed in this interval.');
  if (/[hpst4-9ABC]/.test(meta.flags[track-1] || '')) warn('Track declares hardware not fully modeled by PSG play.');
  if (likelySilent && !result.dma) warn('No active PSG volume write; output may be silent.');
  let analysis:ReturnType<typeof analyzeLoop>|undefined;
  const tag = gd3(meta,track,result.dma,likelySilent);
  let detectedVgm:Uint8Array<ArrayBuffer>|undefined;
  if (tape) {
    const assisted = !!plan.frames || plan.source==='TIME';
    log('INFO',`Detecting PSG loop: ${assisted ? 'duration-assisted, then general' : 'general suffix search'}; original ${seconds.toFixed(4)} s.`);
    progress('loop',0);
    analysis=analyzeLoop(m,data,tracePlan,result,tape,writer.hasVolume,opt.duration!==undefined,assisted,(s,fraction)=>{
      progress('loop',fraction,s);
      if (performance.now()-logAt>2000) {log('INFO',`Loop analysis: replay ${s.toFixed(1)} s`); logAt=performance.now();}
    });
    progress('encode',0);
    if (analysis.match) {
      const {first,next,start,end}=analysis.match;
      try {
        const candidate=new VgmEncoder(clock);
        tape.emit(0,first,w=>candidate.append(w));
        candidate.markLoop(start);
        tape.emit(first,next,w=>candidate.append(w));
        detectedVgm=candidate.finish(end,tag);
        writer=candidate; ticks=end; seconds=end/clock.cpuHz;
      } catch (error) {
        analysis.match=undefined;
        analysis.reason=`loop encoding stopped: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    if (analysis.match) {
      const {method,start,end,laps,maxError}=analysis.match;
      log(' OK ',`PSG loop (${method}): ${(start/clock.cpuHz).toFixed(5)} – ${seconds.toFixed(5)} s; length ${((end-start)/clock.cpuHz).toFixed(5)} s. ${laps} laps; max phase error ${maxError} CPU cycles; ${analysis.reason}.`);
    } else log('INFO',`No reliable loop: ${analysis.reason}. Exporting original duration without a loop.`);
    tape.release();
    log('INFO',`Observed ${analysis.observed.toFixed(3)} s; ${analysis.events} stored writes; analysis ${analysis.wall.toFixed(3)} s.`);
  } else progress('encode',0);
  const vgm = detectedVgm ?? writer.finish(ticks,tag);
  const header = new DataView(vgm.buffer,vgm.byteOffset,vgm.byteLength);
  const samples = header.getUint32(0x18,true);
  const loopStart = header.getUint32(0x1c,true) ? samples-header.getUint32(0x20,true) : undefined;
  log('INFO',`VGM: ${vgm.length} bytes, ${seconds.toFixed(4)} s, ${writer.writes} writes; `+
    `mean ${(writer.writes/seconds).toFixed(1)}/s, peak ${writer.maxDensity} in aligned 1 s windows.`);
  let bytes = vgm;
  if (opt.format === 'vgz') {
    progress('compress',0); bytes = gzip(vgm) as typeof vgm;
    log('INFO',`gzip: ${vgm.length} → ${bytes.length} bytes.`);
  }
  const elapsed = (performance.now()-started)/1000;
  log(warnings.length ? 'WARN' : ' OK ',`Generated ${bytes.length} bytes in ${elapsed.toFixed(3)} s.`);
  return {bytes, seconds, samples, loopStart, warnings, likelySilent, dma:result.dma, writes:writer.writes, maxDensity:writer.maxDensity, elapsed, calls:result.frames,analysis};
}
