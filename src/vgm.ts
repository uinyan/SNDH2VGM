import type {StreamInfo} from './emulator';
import {sampleAt} from './timing';
const CHUNK = 65536;
export class VgmEncoder {
  private chunks: Uint8Array[] = [new Uint8Array(CHUNK)];
  private length = 0;
  private pos = 0;
  private loopOffset = 0;
  private lastCycle = 0;
  private second = -1;
  private inSecond = 0;
  writes = 0;
  maxDensity = 0;
  hasVolume = false;
  constructor(private clock: StreamInfo, private loopSample?: number) {}

  private byte(value: number) {
    const offset = this.length % CHUNK;
    if (this.length && !offset) {
      if (this.length >= 64*1024*1024)
        throw Error('Too many PSG write/wait commands: the uncompressed command stream exceeds 64 MiB. Set Duration to Manual and use fewer seconds.');
      this.chunks.push(new Uint8Array(CHUNK));
    }
    this.chunks[this.chunks.length-1][offset] = value;
    this.length++;
  }
  private wait(to: number) {
    let delta = to-this.pos;
    while (delta > 0) {
      const n = Math.min(delta,65535);
      if (n <= 16) this.byte(0x70+n-1);
      else if (n === 735 || n === 882) this.byte(n === 735 ? 0x62 : 0x63);
      else { this.byte(0x61); this.byte(n); this.byte(n >>> 8); }
      delta -= n;
    }
    this.pos = to;
  }
  private advance(to: number) {
    if (!this.loopOffset && this.loopSample !== undefined && this.loopSample <= to) {
      this.wait(this.loopSample);
      this.loopOffset = 128+this.length;
    }
    this.wait(to);
  }
  markLoop(cycle:number) {
    // Called BETWEEN the two ordered bus-event ranges, even if the preceding
    // write rounded to this same sample. Manual loops retain sample semantics.
    this.loopSample = sampleAt(cycle,this.clock.cpuHz);
    this.wait(this.loopSample);
    this.loopOffset = 128+this.length;
  }
  append(words: Uint32Array) {
    for (let i=0; i<words.length; i+=3) {
      const tick = words[i] + words[i+1]*0x100000000;
      if (tick < this.lastCycle) throw Error('Non-monotonic emulator timestamp.');
      this.lastCycle = tick;
      this.advance(sampleAt(tick,this.clock.cpuHz));
      const reg = words[i+2] >>> 8, value = words[i+2] & 255;
      this.byte(0xa0); this.byte(reg); this.byte(value);
      this.writes++;
      if (reg >= 8 && reg <= 10 && (value & 31)) this.hasVolume = true;
      const second = Math.floor(tick/this.clock.cpuHz);
      if (second !== this.second) { this.second = second; this.inSecond = 0; }
      this.maxDensity = Math.max(this.maxDensity,++this.inSecond);
    }
  }
  finish(ticks: number, tag: Uint8Array) {
    const total = sampleAt(ticks,this.clock.cpuHz);
    if (this.loopSample !== undefined && this.loopSample >= total) throw Error('Loop starts after track end.');
    if (ticks < this.lastCycle) throw Error('Event past end of stream.');
    this.advance(total); this.byte(0x66);
    const out = new Uint8Array(128+this.length+tag.length), h = new DataView(out.buffer);
    const field = (p: number,n: number) => h.setUint32(p,n,true);
    out.set([86,103,109,32]); field(4,out.length-4); field(8,0x151);
    field(0x14,128+this.length-0x14); field(0x18,total);
    if (this.loopOffset) {field(0x1c,this.loopOffset-0x1c); field(0x20,total-this.loopSample!);}
    field(0x34,128-0x34); field(0x74,this.clock.psgHz);
    out[0x78] = 0x10; out[0x79] = 1;
    this.chunks.forEach((buf,i) => out.set(buf.subarray(0,Math.min(CHUNK,this.length-i*CHUNK)),128+i*CHUNK));
    out.set(tag,128+this.length); this.chunks = [];
    return out;
  }
}
