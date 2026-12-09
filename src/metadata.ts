export interface Metadata {
  title: string; author: string; year: string; ripper: string; converter: string;
  count: number; defaultTrack: number; names: string[]; flags: string[];
  frames: number[]; times: number[]; rate: number; timer: string; warnings: string[];
}
export function metadata(b: Uint8Array, atari: (c: number) => number): Metadata {
  const ascii = (p: number, n: number) => String.fromCharCode(...b.subarray(p, p+n));
  if (b.length < 20 || ascii(12,4) !== 'SNDH')
    throw Error('Missing SNDH signature at offset 12. Expected SNDH or ICE!-packed SNDH.');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const m: Metadata = {title:'', author:'', year:'', ripper:'', converter:'', count:1, defaultTrack:1,
    names:[], flags:[], frames:[], times:[], rate:50, timer:'C', warnings:[]};
  let bound = Math.min(65536, b.length);
  for (const p of [0,4,8]) {
    const op = v.getUint16(p);
    const disp = op === 0x6000 || op === 0x4efa ? v.getInt16(p+2) :
      (op >> 8) === 0x60 ? v.getInt8(p+1) : 0;
    if (disp && p+2+disp >= 16) bound = Math.min(bound, p+2+disp);
  }
  let p = 16, sharedFlags: string | undefined;
  const utf8 = new TextDecoder('utf-8',{fatal:true});
  function ensure(end: number) { if (end > bound) throw Error('Truncated SNDH header.'); }
  function stringAt(start: number): [string, number] {
    let end = start;
    while (end < bound && b[end]) end++;
    ensure(end+1);
    if (end-start > 4096) throw Error('SNDH text field exceeds 4096 bytes.');
    if (b[start] === 0xef && b[start+1] === 0xbb && b[start+2] === 0xbf) {
      try {return [utf8.decode(b.subarray(start,end)),end+1];}
      catch { /* An invalid BOM-prefixed string still has an Atari mapping. */ }
    }
    let text = '';
    for (const c of b.subarray(start, end)) text += String.fromCodePoint(atari(c));
    return [text, end+1];
  }
  const fields = {TITL:'title', COMM:'author', YEAR:'year', RIPP:'ripper', CONV:'converter'} as const;
  while (p < bound) {
    if (!b[p]) { p++; continue; }
    const tag = ascii(p,4), short = tag.slice(0,2);
    if (tag === 'HDNS') break;
    if (Object.hasOwn(fields,tag)) {
      [m[fields[tag as keyof typeof fields]],p] = stringAt(p+4);
    } else if (tag === 'FRMS' || tag === 'TIME') {
      const width = tag === 'FRMS' ? 4 : 2;
      p += 4;
      // Most assemblers align words. Some old rips pack the binary payload
      // immediately after an odd tag: preserve it if the next tag fits there.
      const next = ascii(p+width*m.count,4);
      if (p % 2 && b[p] === 0 && !/^(HDNS|FRMS|TIME|FLAG|TITL|COMM|YEAR|RIPP|CONV|T[ABCD]|!V|##|#!|!#)/.test(next)) p++;
      ensure(p + m.count * width);
      const values = Array.from({length:m.count}, (_,i) => width === 4 ? v.getUint32(p+i*4) : v.getUint16(p+i*2));
      m[tag === 'FRMS' ? 'frames' : 'times'] = values; p += m.count * width;
    } else if (tag === 'FLAG' && b[p+4] === 126) {
      [sharedFlags,p] = stringAt(p+5);
    } else if (['#!SN','!#SN','FLAG'].includes(tag)) {
      const base = p+4, tableEnd = base+2*m.count;
      ensure(tableEnd);
      const offsets = Array.from({length:m.count}, (_,i) => v.getUint16(base+2*i));
      // Old !#SN/FLAG tables use offsets relative to the tag itself.
      const origin = tag !== '#!SN' && Math.min(...offsets) >= 2*m.count+4 ? p : base;
      // The v2.2 prose uses base-relative offsets, but its assembly example
      // stores successive differences. Detect the latter at string boundaries.
      if (tag === '#!SN' && offsets.slice(1).some(o => o < 2*m.count || (o > 2*m.count && b[base+o-1] !== 0))) {
        let pos = base+offsets[0];
        const deltas = offsets.slice(1).every(o => {
          const end = stringAt(pos)[1]; pos += o;
          return end === pos && pos < bound;
        });
        if (deltas) for (let i=1;i<offsets.length;i++) offsets[i] += offsets[i-1];
      }
      const strings: string[] = [];
      p = tableEnd;
      for (const offset of offsets) {
        const start = origin+offset;
        if (start < tableEnd || start >= bound) throw Error(`Invalid ${tag} string offset.`);
        const [text,end] = stringAt(start); strings.push(text); p = Math.max(p,end);
      }
      m[tag === 'FLAG' ? 'flags' : 'names'] = strings;
    } else if (['##','#!','!#'].includes(short)) {
      if (short !== '##' && !b[p+2]) { m.defaultTrack = 1; p+=3; continue; }
      const digits = tag.slice(2);
      if (!/^\d{1,2}/.test(digits)) throw Error(`Invalid ${short} track number.`);
      const n = parseInt(digits,10); p += 2 + digits.match(/^\d+/)![0].length;
      if (short === '##') m.count = Math.max(1,n); else m.defaultTrack = n || 1;
    } else if (['TA','TB','TC','TD','!V'].includes(short)) {
      let rate; [rate,p] = stringAt(p+2);
      if (!/^\d+$/.test(rate) || +rate <= 0 || +rate > 4000) throw Error(`Invalid ${short} frequency.`);
      m.timer = short[1]; m.rate = +rate;
    } else {
      m.warnings.push(`Unknown header tag at byte ${p}; remaining tags unavailable.`); break;
    }
  }
  if (sharedFlags !== undefined) m.flags = Array(m.count).fill(sharedFlags);
  if (m.defaultTrack > m.count) {m.warnings.push('Invalid default track; using track 1.'); m.defaultTrack = 1;}
  if (m.timer === 'V' && m.rate !== 50) m.warnings.push(`VBL ${m.rate} requested; emulator uses PAL VBL.`);
  return m;
}
