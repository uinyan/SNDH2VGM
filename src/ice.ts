// Backwards ICE! 2.4 stream (PSG play lib/ice/ice.c), with checked cursors.
export const MAX_IMAGE = 4 * 1024 * 1024 - 0x40000 - 65536;
export const MAX_FILE = 4 * 1024 * 1024;

export function unpack(input: Uint8Array): Uint8Array {
  if (input.length > MAX_FILE) throw Error('Input exceeds 4 MiB.');
  if (String.fromCharCode(...input.subarray(0, 4)) !== 'ICE!') {
    if (input.length > MAX_IMAGE) throw Error('Image does not fit in Atari RAM.');
    return input;
  }
  const bad = () => Error('Invalid or truncated ICE! stream.');
  if (input.length < 13) throw bad();
  const header = new DataView(input.buffer, input.byteOffset, input.byteLength);
  let src = header.getUint32(4);
  let dst = header.getUint32(8);
  if (src <= 12 || src > input.length) throw bad();
  if (dst < 20 || dst > MAX_IMAGE) throw Error('Invalid ICE! expansion size.');
  const out = new Uint8Array(dst);
  let command = input[--src];
  if (!command) throw bad();
  function bit() {
    let b = command >>> 7;
    command = (command << 1) & 255;
    if (!command) {
      if (src <= 12) throw bad();
      const next = input[--src]; b = next >>> 7; command = ((next << 1) & 255) | 1;
    }
    return b;
  }
  function bits(width: number) {
    let v = 0;
    while (width--) v = 2 * v + bit();
    return v;
  }
  const widths = [1, 2, 2, 3, 8, 15], bases = [1, 2, 5, 8, 15, 270];
  while (dst) {
    if (bit()) {
      let length = 0;
      for (let i = 0; i < widths.length; i++) {
        const v = bits(widths[i]); length = v + bases[i];
        if (v !== 2 ** widths[i] - 1) break;
      }
      if (length > dst || length > src - 12) throw bad();
      dst -= length; src -= length;
      out.set(input.subarray(src, src + length), dst);
      if (!dst) break;
    }
    let mode = 0;
    while (mode < 4 && bit()) mode++;
    const length = [2,3,4,6,10][mode] + bits([0,0,1,2,10][mode]);
    let offset: number;
    if (length === 2) offset = bit() ? bits(9) + 63 : bits(6) - 1;
    else {
      const kind = bit() ? (bit() ? 2 : 1) : 0;
      offset = bits([8,5,12][kind]) + [31,-1,287][kind];
      if (offset < 0) offset += 2 - length;
    }
    let from = dst + length + offset;
    if (length > dst || from > out.length || from <= dst) throw bad();
    for (let i = 0; i < length; i++) out[--dst] = out[--from];
  }
  return out;
}
