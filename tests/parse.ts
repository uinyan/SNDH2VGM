// Independent reader for the subset we export. Uses Node Buffers, not encoder
// constants, and walks the command stream without trusting sample counts.
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
export function parse(input: Uint8Array, collect = true) {
  const b = input[0] === 31 ? gunzipSync(input) : Buffer.from(input);
  const u32 = (p: number) => b.readUInt32LE(p);
  assert.equal(b.toString('ascii',0,4),'Vgm '); assert.equal(u32(4)+4,b.length);
  assert.equal(u32(8),0x151); assert.equal(u32(0x74),2002653);
  assert.deepEqual([...b.subarray(0x78,0x7a)],[16,1]);
  const start = 0x34+u32(0x34), loop = u32(0x1c) ? 0x1c+u32(0x1c) : -1;
  const writes: number[][] = [];
  let p = start, t = 0, loopTime = -1, loopWrite = -1, count = 0;
  for (;;) {
    if (p === loop) {loopTime = t; loopWrite = count;}
    const op = b[p++];
    if (op === 0x66) break;
    if (op === 0xa0) {
      assert.ok(b[p] <= 15);
      if (collect) writes.push([t,b[p],b[p+1]]);
      p += 2; count++;
    } else if (op === 0x61) {t += b.readUInt16LE(p); p += 2;}
    else if (op === 0x62 || op === 0x63) t += op === 0x62 ? 735 : 882;
    else if (op >= 0x70 && op < 0x80) t += op-0x70+1;
    else throw Error(`Invalid command ${op} at ${p-1}`);
  }
  assert.equal(t,u32(0x18)); assert.ok(loop < 0 || loopTime >= 0);
  assert.equal(u32(0x20),loop < 0 ? 0 : t-loopTime);
  assert.equal(p,0x14+u32(0x14)); assert.equal(b.toString('ascii',p,p+4),'Gd3 ');
  assert.equal(u32(p+4),256); assert.equal(p+12+u32(p+8),b.length);
  assert.equal(u32(p+8)%2,0,'GD3 payload must consist of whole UTF-16LE code units');
  const tags = b.toString('utf16le',p+12).split('\0');
  assert.equal(tags.length,12); assert.equal(tags.pop(),'');
  return {t,loopTime,loopWrite,writes,count,tags,commands:b.subarray(start,p)};
}
