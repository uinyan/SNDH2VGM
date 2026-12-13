import type {Metadata} from './metadata';
export const MAX_SECONDS = 1800;
export const timingErrors = {
  subsong:'Invalid subsong.',
  duration:'Manual duration must be positive (at least one sample) and ≤1800 s.',
  loopEnd:'Loop end is outside this track.',
  loopStart:'Loop start must precede the end of this track.',
};
export type TimingIssue = keyof typeof timingErrors;
export class TimingError extends Error {
  constructor(readonly issue: TimingIssue) { super(timingErrors[issue]); }
}
export interface Options {
  format: 'vgm' | 'vgz'; duration?: number;
  autoLoop?: boolean;
  loop?: {start: number; end?: number};
}
export function tracks(m: Metadata, mode: 'default' | 'all' | number) {
  if (mode === 'all') return Array.from({length:m.count}, (_,i) => i+1);
  const n = mode === 'default' ? m.defaultTrack : mode;
  if (!Number.isInteger(n) || n < 1 || n > m.count) throw new TimingError('subsong');
  return [n];
}
export function timing(m: Metadata, track: number, opt: Options) {
  tracks(m,track);
  const valid = (s: number) => Number.isFinite(s) && Math.round(s*44100) > 0 && s <= MAX_SECONDS;
  const fr = m.frames[track-1], time = m.times[track-1];
  const warnings: string[] = [];
  let frames = 0, seconds = 180, source = '180 s fallback';
  if (opt.duration !== undefined) {
    if (!valid(opt.duration)) throw new TimingError('duration');
    seconds = opt.duration; source = 'manual';
  } else if (fr && valid(fr/m.rate)) {
    frames = fr; seconds = MAX_SECONDS; source = `FRMS: ${fr} play calls (nominal ${m.rate} Hz)`;
  } else {
    if (fr) warnings.push('Frame count exceeds supported duration; ignoring FRMS.');
    if (valid(time)) { seconds = time; source = 'TIME'; }
    else if (time) warnings.push('Ignoring out-of-range TIME.');
  }
  const estimate = frames ? frames/m.rate : seconds;
  if (opt.loop) {
    const {start,end} = opt.loop;
    if (end !== undefined) {
      if (!valid(end) || end > seconds) throw new TimingError('loopEnd');
      seconds = end;
    }
    if (!Number.isFinite(start) || start < 0 || Math.round(start*44100) >= Math.round(seconds*44100))
      throw new TimingError('loopStart');
  }
  return {seconds, frames, estimate:Math.min(seconds,estimate), source, warnings};
}
export function sampleAt(cycle: number, hz: number) {
  // Exact integer numerator over the 30-minute domain (< 2^53).
  return Math.floor((cycle*44100 + hz/2)/hz);
}
