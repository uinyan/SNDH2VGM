import createModule, {type Core} from './generated/psgplay.js';
export const EMULATOR = 'PSG play (879dbb3)';
let loaded: Promise<Core> | undefined;
export const core = () => loaded ??= createModule();
export function discardCore() { loaded = undefined; }
export interface StreamInfo {cpuHz: number; psgHz: number}
export interface TracePlan {seconds: number; frames: number; timer: number; track: number}
export interface TraceResult {ticks: number; frames: number; dma: boolean; frameEnd: boolean}

// The view passed to consume is valid until the next step. Stream order is
// bus order, including writes with the same cycle. No per-event JS callback.
export function trace(m: Core, data: Uint8Array, plan: TracePlan,
  consume: (words: Uint32Array) => void, progress: (seconds: number, frames: number) => void,
  stopProbe?: (ticks:number) => boolean): TraceResult {
  const hz = m._cpu_hz();
  const limit = Math.round(plan.seconds * hz);
  const ptr = m._malloc(data.length);
  if (!ptr) throw Error('Out of WebAssembly memory.');
  try {
    m.HEAPU8.set(data, ptr);
    if (!m._begin(ptr, data.length, plan.track, plan.timer, limit, plan.frames))
      throw Error('Cannot initialize the Atari machine.');
  } finally { m._free(ptr); }
  const errors = ['Event buffer overflow', 'Unhandled Atari exception', 'SNDH init did not return',
    'SNDH play routine stalled', 'Atari scheduler stalled'];
  let last = -Infinity;
  for (;;) {
    const status = m._step();
    if (status < 0) throw Error(errors[-status - 1] || 'Emulator failed');
    const start = m._event_data() >>> 2;
    consume(m.HEAPU32.subarray(start, start + m._event_count() * 3));
    if (stopProbe) {
      const ticks=Math.min(limit,m._position());
      if (stopProbe(ticks)) return {ticks,frames:m._calls(),dma:!!m._dma(),frameEnd:false};
    }
    const now = performance.now();
    if (status || now - last > 250) {
      progress(Math.min(m._position(), m._endpoint(), limit) / hz, m._calls());
      last = now;
    }
    if (status) break;
  }
  const frameEnd = plan.frames > 0 && m._calls() > plan.frames && m._endpoint() <= limit;
  return {ticks: Math.min(limit, m._endpoint()), frames: frameEnd ? plan.frames : m._calls(), dma: !!m._dma(), frameEnd};
}
