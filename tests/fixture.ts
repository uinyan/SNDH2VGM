// Original 68000 programs assembled as big-endian words. All addresses refer
// to Atari hardware, PC-relative code, or private scratch RAM in the fixture.
export function fixture({timer = false, envelope = false, dma = false, dmaIrq = false, dmaSetupOnly = false, hang = false, playHang = false, fault = false, silent = false, rate = 50, frames = 5, melody = false, trackMelody = false, faultAt = 0} = {}) {
  const bytes: number[] = [];
  const word = (v: number) => bytes.push((v >> 8) & 255, v & 255);
  const text = (s: string) => bytes.push(...Buffer.from(s, 'ascii'));
  const align = () => { if (bytes.length % 2) bytes.push(0); };
  const put = (p: number, n: number) => {bytes[p] = (n >> 8) & 255; bytes[p+1] = n & 255;};
  const write = (addr: number, value: number) => {word(0x11fc); word(value); word(addr);}; // move.b #imm,abs.w
  const psg = (reg: number, value: number) => { // move.l #reg:val,$8800.w
    word(0x21fc); word(reg << 8); word(value << 8); word(0x8800);
  };
  for (let i = 0; i < 3; i++) {word(0x6000); word(0);}
  text('SNDHTITLBench tone\0COMMFixture\0YEAR2026\0TC' + rate + '\0##02\0#!02\0');
  align(); text('#!SN'); word(4); word(10); text('First\0Second\0');
  align(); text('TIME'); word(1); word(2);
  text('FRMS'); for (let i = 0; i < 2; i++) {word(frames >>> 16); word(frames);}
  text('HDNS'); put(2, bytes.length - 2);
  if (hang) word(0x60fe);
  if (fault) word(0x4afc);
  if (trackMelody) {word(0x11c0); word(0x2004);} // preserve INIT's subsong argument
  if (!silent) {
    psg(0, melody ? 0 : 0x1c); psg(1, 1); psg(7, 0x3e); psg(8, 12);
    write(0x8800, 9); word(0x11c0); word(0x8802); // move.b d0,$8802.w (track)
    psg(13, 9); psg(13, 9);
    if (envelope) {
      psg(8, 16); psg(11, 0); psg(12, 2); psg(13, 12); // repeating rising envelope, period 512
    }
  }
  let vector = 0;
  if (timer || dmaIrq) {
    word(0x41fa); vector = bytes.length; word(0); // lea irq(pc),a0
    word(0x21c8); word(0x134); // move.l a0,$134.w (timer A)
    write(0xfa1f, dmaIrq ? 1 : 150); write(0xfa19, dmaIrq ? 8 : 3); // DMA event count or 2.4576MHz / 16 / 150
    write(0xfa07, 32); write(0xfa13, 32);
  }
  if (dma || dmaSetupOnly) {
    write(0x8903, 4); write(0x8905, 0); write(0x8907, 0);
    write(0x890f, 4); write(0x8911, 0); write(0x8913, 128);
    write(0x8921, 0x80); write(0x8901, dmaSetupOnly ? 0 : 3);
  }
  word(0x4e75); // rts
  put(6, bytes.length - 6); psg(8, 0); word(0x4e75); // exit, must never be logged
  put(10, bytes.length - 10);
  if (playHang) word(0x60fe);
  if (faultAt) {
    word(0x5278); word(0x2002); // addq.w #1,$2002.w
    word(0x0c78); word(faultAt); word(0x2002); // cmpi.w #faultAt,$2002.w
    word(0x6602); word(0x4afc); // bne.s past illegal
  }
  if (melody) {
    write(0x8800,0); word(0x5238); word(0x2006); // pitch counter, independent of IRQ scratch
    if (trackMelody) {
      word(0x0c38); word(2); word(0x2004); // cmpi.b #2,subsong
      word(0x6604); word(0x5238); word(0x2006); // advance twice on track 2
    }
    word(0x11f8); word(0x2006); word(0x8802);
    psg(13,9); psg(13,9);
  } else if (!silent) {psg(10, 1); psg(10, 2);}
  word(0x4e75);
  if (timer || dmaIrq) {
    put(vector, bytes.length - vector);
    write(0x8800, 8);
    word(0x5238); word(0x2000); // addq.b #1,scratch
    word(0x0238); word(15); word(0x2000); // andi.b #15,scratch
    word(0x11f8); word(0x2000); word(0x8802); // write sawtooth PCM nibble
    word(0x4e73); // rte
  }
  return Uint8Array.from(bytes);
}

// One ICE literal run. Its backwards bitstream ends in a one-bit sentinel.
export function packLiteral(data: Uint8Array) {
  let bits = '1';
  const widths = [1, 2, 2, 3, 8, 15];
  const bases = [1, 2, 5, 8, 15, 270];
  for (const [i, width] of widths.entries()) {
    const n = Math.min(data.length - bases[i], (1 << width) - 1);
    bits += n.toString(2).padStart(width, '0');
    if (n < (1 << width) - 1) break;
  }
  const first = bits.length % 8;
  const last = parseInt((bits.slice(0, first) + '1').padEnd(8, '0'), 2);
  const trail = bits.slice(first).match(/.{8}/g)?.map(s => parseInt(s, 2)).reverse() ?? [];
  const out = new Uint8Array(13 + trail.length + data.length);
  out.set([73,67,69,33]); const view = new DataView(out.buffer);
  view.setUint32(4, out.length); view.setUint32(8, data.length);
  out.set(data, 12); out.set(trail, 12 + data.length); out[out.length - 1] = last;
  return out;
}
