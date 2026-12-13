import {Reader, BlobWriter, ZipReader, type CreateReadableOptions, type FileEntry} from '@zip.js/zip.js/lib/zip-core-custom.js';
import {MAX_FILE} from './ice';
import {zipSongPath} from './archive';

export interface ImportedSong {file: File; path: string; directory: string}
export interface ZipImport {songs: ImportedSong[]; rejected: number; example?: string}
const MAX_ZIP_BYTES = 128 * 1024 * 1024;

// ZIP directories are random-access reads; payloads are pulled in small slices
// so even a highly compressible member cannot send a whole archive to inflate.
class ZipFileReader extends Reader<File> {
  constructor(private file: File) {super(file); this.size = file.size;}
  async readUint8Array(offset: number, length: number) {
    if (length > 8 * 1024 * 1024) throw Error('ZIP directory data exceeds 8 MiB.');
    return new Uint8Array(await this.file.slice(offset,offset+length).arrayBuffer());
  }
  createReadable(options: CreateReadableOptions = {}) {
    return super.createReadable({...options,chunkSize:16 * 1024});
  }
}

export async function songsFromZip(file: File, queuedBytes = 0): Promise<ZipImport> {
  if (file.size > MAX_ZIP_BYTES) throw Error('Input ZIP exceeds 128 MiB.');
  const reader = new ZipReader(new ZipFileReader(file),{
    useWebWorkers:false, checkCrc32:true, checkOverlappingEntry:true,
    // Inspect names ourselves so an unsafe song can be rejected without
    // hiding safe siblings. No path is used to write to the filesystem.
    filenameValidation:'tolerant'
  });
  try {
    // Finish inspecting the directory before allocating any song payloads.
    const selected: {entry: FileEntry; path: string; name: string; directory: string}[] = [];
    let count = 0, candidates = 0, bytes = 0, rejected = 0;
    let example: string | undefined;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > 8192) throw Error('ZIP contains more than 8192 entries.');
      const path = entry.filename.replaceAll('\\','/');
      if (entry.directory || !/\.(sndh|snd)[. ]*$/i.test(path) || /(^|\/)(__MACOSX\/|\._)/.test(path)) continue;
      if (++candidates > 1024) throw Error('ZIP contains more than 1024 songs.');
      const safe = zipSongPath(path);
      if (!safe || entry.symlink || entry.rawFilename.some(byte=>byte<0x20 || byte===0x7f)) {
        rejected++;
        example ??= JSON.stringify(path.slice(0,120));
        continue;
      }
      if (entry.encrypted || ![0,8].includes(entry.compressionMethod)) throw Error(`${path}: expected an unencrypted stored or deflated ZIP entry.`);
      if (entry.uncompressedSize > MAX_FILE) throw Error(`${path} exceeds the 4 MiB input limit.`);
      bytes += entry.uncompressedSize;
      if (bytes > MAX_ZIP_BYTES) throw Error('Songs in ZIP exceed 128 MiB unpacked.');
      if (bytes + queuedBytes > MAX_ZIP_BYTES) throw Error('Queued ZIP songs would exceed 128 MiB. Remove files or clear the list first.');
      selected.push({entry,path,...safe});
    }
    if (!selected.length && !rejected) throw Error('ZIP contains no .sndh or .snd files.');

    const songs: ImportedSong[] = [];
    for (const {entry,path,name,directory} of selected) {
      // getData checks actual bytes against uncompressedSize as it streams.
      const blob = await entry.getData(new BlobWriter());
      songs.push({file:new File([blob],name,{type:'application/octet-stream'}),path,directory});
    }
    return {songs,rejected,example};
  } finally { await reader.close(); }
}
