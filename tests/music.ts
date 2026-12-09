// Local-only test interface. Never copies user tracks into public/ or dist/.
import fs from 'node:fs';
import path from 'node:path';
import {analyze,convert} from '../src/engine';
import {parse} from './parse';
const files = process.argv.slice(2);
if (!files.length) throw Error('Pass local SNDH paths to npm run test:music -- …');
for (const file of files) {
  const name = path.basename(file);
  try {
    const song = await analyze(fs.readFileSync(file));
    const r = await convert(song,name,song.meta.defaultTrack,{format:'vgz',
      duration:process.env.SECONDS_OVERRIDE ? Number(process.env.SECONDS_OVERRIDE) : undefined});
    const parsed = parse(r.bytes,false);
    console.log(JSON.stringify({name,title:song.meta.title,seconds:r.seconds,calls:r.calls,
      writes:parsed.count,bytes:r.bytes.length,elapsed:r.elapsed,peakProcessKiB:process.resourceUsage().maxRSS,warnings:r.warnings}));
    if (process.env.TEST_OUTPUT_DIR)
      fs.writeFileSync(path.join(process.env.TEST_OUTPUT_DIR,`${name}.vgz`),r.bytes);
  } catch(e) {console.error(name,e); process.exitCode=1;}
}
