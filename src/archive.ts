import {gzipSync, zipSync, type Zippable} from 'fflate';
export const gzip = (bytes: Uint8Array) => gzipSync(bytes,{level:6,mtime:0});
export function downloadName(format: 'vgm' | 'vgz' | 'zip', date = new Date()) {
  const pad = (n: number) => String(n).padStart(2,'0');
  const day = `${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `S2V_${day}${time}.${format}`;
}
export function outputName(file: string, format: string, track?: number) {
  const stem = file.replace(/\.[^./\\]+$/u,'').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/gu,'_')
    .replace(/^\.+/u,'_').replace(/[. ]+$/u,'') || 'untitled';
  const safeStem = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? '_'+stem : stem;
  return safeStem + (track === undefined ? '' : `_${String(track).padStart(2,'0')}`) + '.' + format;
}
export function uniqueName(name: string, used: Set<string>) {
  const dot = name.lastIndexOf('.');
  let candidate = name, i = 2;
  const key = (s: string) => s.normalize('NFC').toLowerCase();
  while (used.has(key(candidate))) candidate = `${name.slice(0,dot)} (${i++})${name.slice(dot)}`;
  used.add(key(candidate));
  return candidate;
}
export function zip(files: {name: string; bytes: Uint8Array}[]) {
  const entries: Zippable = Object.create(null);
  for (const {name,bytes} of files) entries[name] = [bytes,{level:name.endsWith('.vgz') ? 0 : 6}];
  return zipSync(entries);
}
