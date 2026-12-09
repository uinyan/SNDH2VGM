import type {Metadata} from './metadata';
export const VERSION = '0.1.0';
export function gd3(m: Metadata, track: number, dma: boolean, likelySilent: boolean) {
  const name = m.names[track-1];
  let notes = '';
  if (dma) {
    notes = 'STE DMA audio excluded.';
    if (likelySilent) notes += ' PSG output may be silent.';
  }
  const title = [m.title, name].filter(Boolean).join(' — ');
  const fields = [title,'','','','Atari ST','',m.author,'',m.year,`SNDH2VGM v${VERSION}`,notes];
  const text = fields.map(s => s.replaceAll('\0','')).join('\0') + '\0';
  const out = new Uint8Array(12+text.length*2);
  out.set([0x47,0x64,0x33,0x20]);
  const view = new DataView(out.buffer);
  view.setUint32(4,0x100,true); view.setUint32(8,text.length*2,true);
  for (let i=0; i<text.length; i++) view.setUint16(12+i*2,text.charCodeAt(i),true);
  return out;
}
