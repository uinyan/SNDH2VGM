export interface Core {
  HEAPU8: Uint8Array;
  HEAPU32: Uint32Array;
  _malloc(n: number): number;
  _free(p: number): void;
  _begin(ptr: number, size: number, track: number, timer: number, ticks: number, frames: number): number;
  _step(): number;
  _position(): number;
  _endpoint(): number;
  _calls(): number;
  _dma(): number;
  _event_data(): number;
  _event_count(): number;
  _cpu_hz(): number;
  _psg_hz(): number;
  _atari_char(c: number): number;
}
export default function createModule(): Promise<Core>;
