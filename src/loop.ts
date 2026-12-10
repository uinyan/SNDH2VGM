// Analysis only. The encoder still receives every original bus write.
const PAGE = 16384;
export const EVENT_LIMIT = 2 ** 21;
export const MIN_PERIOD = 4; // seconds
const WINDOW = 2; // seconds on either side of a duration hint
const MAX_CANDIDATES = 64;

export class EventTape {
  private pages: Float64Array[] = [];
  length = 0;
  limited = false;
  private allocationFailed = false;
  get unavailable() { return this.allocationFailed; }
  get bytes() { return this.pages.length * PAGE * 8; }
  release() { this.pages=[]; this.length=0; }
  push(words: Uint32Array) {
    if (this.limited) return;
    if (this.length + words.length/3 > EVENT_LIMIT) { this.limited = true; return; }
    for (let i=0; i<words.length; i+=3) {
      const offset = this.length % PAGE;
      if (!offset) {
        // Storage for detection is optional even during the ordinary trace.
        try { this.pages.push(new Float64Array(PAGE)); }
        catch (error) {
          if (!(error instanceof RangeError)) throw error;
          this.limited = true;
          this.allocationFailed = true;
          this.release();
          return;
        }
      }
      // Exact: even 1800 seconds * 8021247 Hz * 4096 is below 2^53.
      this.pages[this.pages.length-1][offset] = (words[i]+words[i+1]*2**32)*4096 + words[i+2];
      this.length++;
    }
  }
  at(i:number) { return this.pages[Math.floor(i/PAGE)][i%PAGE]; }
  tick(i:number) { return Math.floor(this.at(i)/4096); }
  code(i:number) { return this.at(i) & 4095; }
  emit(first:number, end:number, consume:(words:Uint32Array)=>void) {
    const words = new Uint32Array(3*2048);
    for (let i=first; i<end;) {
      let n=0;
      while (i<end && n<words.length) {
        const t=this.tick(i);
        words[n++]=t; words[n++]=Math.floor(t/2**32); words[n++]=this.code(i++);
      }
      consume(words.subarray(0,n));
    }
  }
}
export interface LoopMatch {
  first:number; next:number; start:number; end:number; laps:number; maxError:number;
  method:'duration-assisted'|'general';
}
export interface SearchResult {match?:LoopMatch; need?:number; reason:string; indexBytes?:number}
interface Candidate {lag:number; first:number; near:boolean}

// Long scans run in the same Worker as the valid fallback encoder. Yield the
// result before its outer watchdog, even on a slow device with a repetitive tape.
function checkTime(index:number,deadline:number) {
  if ((index & 0x3fff)===0 && performance.now()>deadline) throw Error('loop search time budget');
}
// Linear Z algorithm on the reversed register/value sequence. z[d] is the
// number of ordered writes matching the observed suffix at event distance d.
function suffixMatches(tape:EventTape,deadline:number) {
  const n=tape.length, z=new Uint32Array(n);
  let left=0, right=0;
  for (let i=1;i<n;i++) {
    checkTime(i,deadline);
    let k=i<right ? Math.min(right-i,z[i-left]) : 0;
    while (i+k<n && tape.code(n-1-k)===tape.code(n-1-i-k)) checkTime(++k,deadline);
    z[i]=k;
    if (i+k>right) {left=i; right=i+k;}
  }
  return z;
}
// Duration-assisted fast path: find occurrences of a 32-write tail anchor
// with a rolling hash, then extend backwards using the actual register words.
// Too many collisions or too much extension work falls back to the linear Z pass.
function anchors(t:EventTape,original:number,hz:number,deadline:number) {
  const n=t.length, width=32, prime=31;
  let multiplier=1, wanted=0, hash=0, work=0;
  for (let i=0;i<width;i++) {
    multiplier=Math.imul(multiplier,prime);
    wanted=(Math.imul(wanted,prime)+t.code(n-width+i))|0;
  }
  const found:Candidate[]=[];
  for (let i=0;i<n-1;i++) {
    checkTime(i,deadline);
    hash=(Math.imul(hash,prime)+t.code(i))|0;
    if (i>=width) hash=(hash-Math.imul(t.code(i-width),multiplier))|0;
    if (i<width-1 || hash!==wanted) continue;
    const lag=n-1-i;
    let left=i;
    while (left>=0 && t.code(left)===t.code(left+lag)) {
      if (++work>4*n) return [];
      checkTime(work,deadline);
      left--;
    }
    const first=left+1;
    if (i-left<width || t.tick(n-1)-t.tick(first+lag)<hz) continue;
    found.push({lag,first,near:Math.abs(t.tick(first+lag)-original)<=WINDOW*hz});
    if (found.length>MAX_CANDIDATES) return [];
  }
  return found;
}
function apply(state:Uint8Array,code:number) {state[code>>>8]=code & 255;}
function seam(t:EventTape, first:number, lag:number, hz:number,deadline:number) {
  // cf2149_init zeroes its register file. ROM and INIT writes are on tape.
  const a=new Uint8Array(16), b=new Uint8Array(16);
  for (let i=0;i<first;i++) {checkTime(i,deadline); apply(a,t.code(i));}
  b.set(a);
  for (let i=first;i<first+lag;i++) {checkTime(i,deadline); apply(b,t.code(i));}
  const latest=t.tick(first)+hz/2;
  for (let i=first;i+lag<t.length && t.tick(i)<=latest;i++) {
    checkTime(i,deadline);
    // Don't split a simultaneous group or start halfway through a PLAY burst.
    if ((!i || t.tick(i)-t.tick(i-1)>=hz/2000) &&
        t.tick(i+lag)-t.tick(i+lag-1)>=hz/2000 && a.every((v,r)=>v===b[r])) return i;
    apply(a,t.code(i)); apply(b,t.code(i+lag));
  }
  return -1;
}
function hasMelody(t:EventTape,first:number,end:number,hz:number,deadline:number) {
  const state=new Uint8Array(16), pitches=[new Set<number>(),new Set<number>(),new Set<number>()];
  // Require changing pitch on an enabled, nonzero-volume tone channel.
  // Observe settled intervals, not transient fine/coarse register pairs.
  for (let i=0;i<end;i++) {
    checkTime(i,deadline);
    apply(state,t.code(i));
    if (i<first || t.tick(i+1)-t.tick(i)<hz/2000) continue;
    for (let ch=0;ch<3;ch++) {
      const volume=state[8+ch]&31;
      if ((state[7] & 1<<ch) || !volume) continue;
      // A one-shot envelope can have decayed to silence. Without modeling its
      // phase, only count continuously cycling envelope shapes as evidence.
      if ((volume&16) && ((state[13]&9)!==8 || !(state[11] || state[12]))) continue;
      const pitch=state[ch*2]+256*(state[ch*2+1]&15);
      if (pitch>1) pitches[ch].add(pitch);
      if (pitches[ch].size>=4) return true;
    }
  }
  return false;
}
export function searchLoop(t:EventTape, observed:number, original:number, hz:number, assisted:boolean,
  deadline=Infinity, reachable=Infinity, window=Math.min(original/4,8*hz)):SearchResult {
  const n=t.length;
  if (n<32) return {reason:'too few writes'};
  let pending:SearchResult|undefined;
  if (assisted) {
    const candidates=anchors(t,original,hz,deadline);
    const result=verify(t,candidates,true,observed,original,hz,deadline,reachable);
    if (result.match || (result.need && result.need<=reachable)) return result;
    if (result.need) pending=result;
  }
  const z=suffixMatches(t,deadline);
  const candidates:Candidate[]=[];
  for (let lag=1;lag<n;lag++) {
    checkTime(lag,deadline);
    if (z[lag]<16 || t.tick(n-1)-t.tick(n-z[lag])<hz) continue;
    const first=n-lag-z[lag], end=t.tick(first+lag);
    if (end>original+window) continue;
    // For a late candidate, require at least half its first pass in the
    // ordinary recording. Don't nominate a new section heard only on replay.
    if (end>original+Math.min(original/4,8*hz) && original-t.tick(first)<(end-t.tick(first))/2) continue;
    candidates.push({lag,first,near:false});
    if (candidates.length>MAX_CANDIDATES) return {reason:'analysis limit: ambiguous repeated patterns',indexBytes:z.byteLength};
  }
  const result=verify(t,candidates,false,observed,original,hz,deadline,reachable);
  return {...(pending && !result.match && !result.need && !result.reason.includes('limit') ? pending : result),
    indexBytes:z.byteLength};
}
function verify(t:EventTape,candidates:Candidate[],assisted:boolean,observed:number,original:number,hz:number,
  deadline:number,reachable:number):SearchResult {
  const n=t.length, tolerance=Math.ceil(hz*0.000050), gapTolerance=Math.ceil(hz*0.000025);
  candidates.sort((a,b)=>a.first-b.first || a.lag-b.lag);
  let need=0, beyondBudget=0, reason='no repeated musical suffix';
  let work=0;
  for (const c of candidates) {
    if (assisted && !c.near) continue;
    const {lag}=c;
    // Reject harmonic aliases of a longer matching history. A repeated riff
    // cannot qualify just by concatenating enough copies to pass the minimum.
    if (candidates.some(p=>p.lag<lag && lag%p.lag===0 && p.first<=c.first)) continue;
    work+=n*4;
    if (work>32*EVENT_LIMIT) return {reason:'analysis limit: comparison budget'};
    const first=seam(t,c.first,lag,hz,deadline);
    if (first<0) {reason='boundary register state or write group differs'; continue;}
    const next=first+lag, start=t.tick(first), end=t.tick(next), period=end-start;
    if (period<MIN_PERIOD*hz || (!c.near && period<original/10)) {reason='short repeated phrase'; continue;}
    if (!hasMelody(t,first,next,hz,deadline)) {reason='static pitch, silence or effect only'; continue;}
    let maxError=0;
    for (let i=next;i<n;i++) {
      checkTime(i,deadline);
      const phase=(i-first)%lag, lap=Math.floor((i-first)/lag);
      const error=Math.abs(t.tick(i)-t.tick(first+phase)-lap*period);
      maxError=Math.max(maxError,error);
      const gap=t.tick(i)-t.tick(i-1);
      // The first seam may follow an intro of a different length. From
      // there on, preserve simultaneous groups even within jitter tolerance.
      const previousGap=i>next ? t.tick(i-lag)-t.tick(i-lag-1) : gap;
      if (t.code(i)!==t.code(first+phase) || error>tolerance ||
          (gap===0)!==(previousGap===0) || Math.abs(gap-previousGap)>gapTolerance) {
        maxError=Infinity; break;
      }
    }
    if (maxError>tolerance) {reason='event timing or sequence differs'; continue;}
    const nextDue=t.tick(first+(n-first)%lag)+Math.floor((n-first)/lag)*period;
    if (nextDue+tolerance<observed) {reason='missing expected write at tail'; continue;}
    // Three complete laps plus a guard, not just the prefix of the next lap.
    const required=start+3*period+hz;
    if (observed<required || n<=first+3*lag) {
      const target=required+hz/4;
      if (target<=reachable) need=Math.max(need,target);
      else beyondBudget=Math.max(beyondBudget,target);
      continue;
    }
    return {match:{first,next,start,end,laps:Math.floor((n-1-first)/lag),maxError,
      method:c.near?'duration-assisted':'general'},reason:'verified ordered writes, cycle timing and boundary state'};
  }
  return need || beyondBudget ? {need:need || beyondBudget,reason:'insufficient complete laps'} : {reason};
}
