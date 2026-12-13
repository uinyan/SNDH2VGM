import {gzipSync, zipSync, type Zippable} from 'fflate';
export const gzip = (bytes: Uint8Array) => gzipSync(bytes,{level:6,mtime:0});
const pathEncoder = new TextEncoder();
// Leave room for a subsong suffix and collision numbering within 240 bytes.
const MAX_INPUT_PATH = 224;
const MAX_PATH_DEPTH = 32;
const forbidden = /[<>:"/\\|?*\x00-\x1f\x7f-\x9f]/gu;
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])$/iu;
function safePart(name: string, fallback = '_') {
  const safe = name.replace(forbidden,'_').replace(/[. ]+$/u,'') || fallback;
  return device.test(safe.split('.',1)[0].trimEnd()) ? '_'+safe : safe;
}

export function zipSongPath(path: string) {
  if (/^(?:\/|[a-z]:)|[\x00-\x1f\x7f-\x9f]/iu.test(path) ||
      pathEncoder.encode(path).length > MAX_INPUT_PATH) return;
  const parts = path.split('/');
  if (parts.length > MAX_PATH_DEPTH ||
      parts.some(p => !p || p.trimEnd() === '.' || p.trimEnd() === '..')) return;
  const name = parts.pop()!.replace(/[. ]+$/u,'');
  const directory = parts.map(part=>safePart(part)).join('/');
  if (pathEncoder.encode(directory ? `${directory}/${name}` : name).length > MAX_INPUT_PATH) return;
  return {name,directory};
}
export function downloadName(format: 'vgm' | 'vgz' | 'zip', date = new Date()) {
  const pad = (n: number) => String(n).padStart(2,'0');
  const day = `${date.getFullYear()}${pad(date.getMonth()+1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `S2V_${day}${time}.${format}`;
}
export function outputName(file: string, format: string, track?: number) {
  let stem = safePart(file.replace(/\.[^./\\]+$/u,'').replace(/^\.+/u,'_'),'untitled');
  if (pathEncoder.encode(stem).length > MAX_INPUT_PATH) {
    // Cut only at a UTF-8 character boundary and keep the extension and track.
    stem = new TextDecoder().decode(pathEncoder.encode(stem).subarray(0,MAX_INPUT_PATH))
      .replace(/\uFFFD$/u,'').replace(/[. ]+$/u,'');
  }
  return stem + (track === undefined ? '' : `_${String(track).padStart(2,'0')}`) + '.' + format;
}
const pathKey = (name: string) => name.normalize('NFC').toUpperCase().normalize('NFC');
export function uniqueName(name: string, used: Set<string>) {
  const dot = name.lastIndexOf('.');
  let candidate = name, i = 2;
  while (used.has(pathKey(candidate))) candidate = `${name.slice(0,dot)} (${i++})${name.slice(dot)}`;
  used.add(pathKey(candidate));
  return candidate;
}
export class OutputPaths {
  private folders = new Map<string,string>();
  private used = new Set<string>();

  // Reserve directory names first, so file/directory collisions always
  // rename the file. Equivalent directory spellings share the first spelling.
  folder(directory = '') {
    if (!directory) return '';
    let path = '';
    for (const part of directory.split('/')) {
      const next = path ? `${path}/${part}` : part, key = pathKey(next);
      path = this.folders.get(key) ?? next;
      this.folders.set(key,path);
      this.used.add(key);
    }
    return path;
  }

  file(folder: string, name: string) {
    return uniqueName(folder ? `${folder}/${name}` : name,this.used);
  }
}
export function zip(files: {name: string; bytes: Uint8Array}[]) {
  const entries: Zippable = Object.create(null);
  for (const {name,bytes} of files) entries[name] = [bytes,{level:name.endsWith('.vgz') ? 0 : 6}];
  return zipSync(entries);
}
