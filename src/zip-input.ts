import {Reader, BlobWriter, ZipReader, type CreateReadableOptions, type FileEntry} from '@zip.js/zip.js/lib/zip-core-custom.js';
import {MAX_FILE} from './ice';

export interface ImportedSong {file: File; path: string}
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

export async function songsFromZip(file: File, queuedBytes = 0): Promise<ImportedSong[]> {
  if (file.size > MAX_ZIP_BYTES) throw Error('Input ZIP exceeds 128 MiB.');
  const reader = new ZipReader(new ZipFileReader(file),{
    useWebWorkers:false, checkCrc32:true, checkOverlappingEntry:true
  });
  try {
    // Finish inspecting the directory before allocating any song payloads.
    const selected: {entry: FileEntry; path: string}[] = [];
    let count = 0, bytes = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > 8192) throw Error('ZIP contains more than 8192 entries.');
      const path = entry.filename.replaceAll('\\','/');
      if (entry.directory || entry.symlink || !/\.(sndh|snd)$/i.test(path) || /(^|\/)(__MACOSX\/|\._)/.test(path)) continue;
      if (selected.length >= 1024) throw Error('ZIP contains more than 1024 songs.');
      if (entry.encrypted || ![0,8].includes(entry.compressionMethod)) throw Error(`${path}: expected an unencrypted stored or deflated ZIP entry.`);
      if (entry.uncompressedSize > MAX_FILE) throw Error(`${path} exceeds the 4 MiB input limit.`);
      bytes += entry.uncompressedSize;
      if (bytes > MAX_ZIP_BYTES) throw Error('Songs in ZIP exceed 128 MiB unpacked.');
      if (bytes + queuedBytes > MAX_ZIP_BYTES) throw Error('Queued ZIP songs would exceed 128 MiB. Remove files or clear the list first.');
      selected.push({entry,path});
    }
    if (!selected.length) throw Error('ZIP contains no .sndh or .snd files.');

    const songs: ImportedSong[] = [];
    for (const {entry,path} of selected) {
      // getData checks actual bytes against uncompressedSize as it streams.
      const blob = await entry.getData(new BlobWriter());
      const name = path.slice(path.lastIndexOf('/')+1);
      songs.push({file:new File([blob],name,{type:'application/octet-stream'}),path});
    }
    return songs;
  } finally { await reader.close(); }
}
