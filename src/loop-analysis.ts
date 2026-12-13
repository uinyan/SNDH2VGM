import {discardCore, trace, type TracePlan, type TraceResult} from './emulator';
import type {Core} from './generated/psgplay.js';
import {EventTape, EVENT_LIMIT, MIN_PERIOD, searchLoop, type SearchResult} from './loop';

export function analyzeLoop(m:Core, data:Uint8Array, plan:TracePlan, base:TraceResult, tape:EventTape,
  hasVolume:boolean, manualDuration:boolean, assisted:boolean, progress:(seconds:number,fraction:number)=>void) {
  const started=performance.now(), hz=m._cpu_hz(), baseSeconds=base.ticks/hz;
  const wallBudget=20_000, deadline=started+wallBudget;
  const lookahead=Math.min(8,baseSeconds/4);
  const lateWindow=Math.min(32,baseSeconds/2);
  // FRMS may describe one period and omit a short intro. Reserve the
  // discovery window once, only spent if verify requests an exact lap end.
  const hardEnd=Math.min(baseSeconds+360,900);
  let window=lookahead;
  let cap=Math.min(3*baseSeconds+5+window,hardEnd);
  let observed=base.ticks, replayTicks=0, searchBytes=0;
  let verdict:SearchResult={reason:'no reliable loop'};
  function search() {
    verdict=searchLoop(tape,observed,base.ticks,hz,assisted,deadline,
      manualDuration ? base.ticks : cap*hz,window*hz);
    searchBytes=Math.max(searchBytes,verdict.indexBytes ?? 0);
  }
  try {
    if (!hasVolume) verdict.reason='skipped: no active PSG audio';
    else if (tape.unavailable) verdict.reason='analysis limit: insufficient memory';
    else if (tape.limited || baseSeconds>600) verdict.reason='analysis limit: event or time budget';
    else if (baseSeconds<MIN_PERIOD) verdict.reason='short effect or insufficient duration';
    else if (manualDuration) {
      search();
      if (verdict.need) verdict={reason:'analysis limit: manual duration'};
    } else {
      let checkpoint=Math.min(cap,baseSeconds+2)*hz;
      const generalCheckpoint=(baseSeconds+lookahead)*hz;
      let searches=0;
      const originalCount=tape.length;
      let seen=0;
      // Replay on a reset machine. The ordinary writer and endpoint are
      // already complete; a probe failure cannot discard a valid export.
      const replay=trace(m,data,{...plan,seconds:hardEnd,frames:0},words=>{
        let j=0;
        for (;j<words.length && seen<originalCount;j+=3,seen++) {
          if (tape.code(seen)!==words[j+2] || tape.tick(seen)!==words[j]+words[j+1]*2**32)
            throw Error('replay prefix differs');
        }
        if (j<words.length) {
          if (words[j]+words[j+1]*2**32 < base.ticks) throw Error('extra write inside replay prefix');
          tape.push(words.subarray(j));
        }
      },seconds=>progress(seconds,Math.min(1,seconds/hardEnd)),ticks=>{
        replayTicks=ticks; observed=Math.max(base.ticks,ticks);
        if (tape.limited || performance.now()>deadline) {
          verdict={reason:'analysis limit: event or wall-time budget'}; return true;
        }
        if (ticks<Math.round(checkpoint)) return false;
        if (seen!==originalCount) throw Error('incomplete replay of original interval');
        if (++searches>4) { verdict={reason:'analysis limit: probe checkpoints'}; return true; }
        const headroom=tape.length<=EVENT_LIMIT/6 && performance.now()-started<=wallBudget/4;
        // An early candidate must have at least the verification budget it
        // would get if found at the late checkpoint on the same sparse tape.
        if (headroom) cap=Math.min(3*baseSeconds+5+lateWindow,hardEnd);
        search();
        if (!verdict.need) {
          if (!verdict.match && searches===1 && ticks<generalCheckpoint && !verdict.reason.includes('limit')) {
            checkpoint=generalCheckpoint;
            return false;
          }
          // One more discovery pass for sparse recordings that ended before
          // a plausible repeat was audible. Reserve headroom for verification;
          // never extend on a state/timing mismatch or a resource stop.
          if (checkpoint===generalCheckpoint && searches===2 && headroom &&
              (verdict.reason==='no repeated musical suffix' || verdict.reason==='short repeated phrase')) {
            window=lateWindow;
            checkpoint=(baseSeconds+window)*hz;
            if (checkpoint>ticks) return false;
          }
          return true;
        }
        if (verdict.need>cap*hz || verdict.need<=ticks) {
          verdict={reason:'analysis limit: insufficient complete laps'}; return true;
        }
        checkpoint=verdict.need;
        return false;
      });
      if (verdict.match && replay.dma && !base.dma) verdict={reason:'DMA activity changed during verification'};
    }
  } catch(e) {
    if (e instanceof WebAssembly.RuntimeError) discardCore();
    verdict={reason:`probe stopped: ${e instanceof Error ? e.message : String(e)}`};
  }
  if (performance.now()>deadline) verdict={reason:'analysis limit: wall time'};
  return {...verdict,original:baseSeconds,observed:observed/hz,replaySeconds:replayTicks/hz,
    events:tape.length,bufferBytes:tape.bytes+searchBytes,wall:(performance.now()-started)/1000};
}
