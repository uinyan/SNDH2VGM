// Local collection verification. Stream one JSON record per conversion; keep no music.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {analyze, convert} from '../src/engine';
import {parse} from './parse';
import {createHash} from 'node:crypto';

const [root, ...explicit] = process.argv.slice(2);
if (!root) throw Error('Expected a collection root, optionally followed by relative filenames.');
const paths = fs.readdirSync(root, {recursive:true, encoding:'utf8'}).filter(f => /\.sndh$/i.test(f)).sort();
const count = Math.min(120, paths.length);
const files = explicit.length ? explicit : Array.from({length:count}, (_,i) => paths[Math.floor(i*paths.length/count)]);
function memory() {
  const {rss,heapUsed,arrayBuffers} = process.memoryUsage();
  return {rss,heapUsed,arrayBuffers,peakKiB:process.resourceUsage().maxRSS};
}
console.log(JSON.stringify({baseline:memory(), count:files.length}));
for (const file of files) {
  try {
    const song = await analyze(fs.readFileSync(path.join(root,file)));
    const track=song.meta.defaultTrack;
    const r = await convert(song,path.basename(file),track,{format:'vgz',autoLoop:process.env.AUTO_LOOP==='1'});
    const parsed = parse(r.bytes,false);
    assert.equal(parsed.count,r.writes);
    assert.equal(parsed.t,Math.round(r.seconds*44100));
    console.log(JSON.stringify({file,track,frames:song.meta.frames[track-1],time:song.meta.times[track-1],
      rate:song.meta.rate,seconds:r.seconds,writes:r.writes,bytes:r.bytes.byteLength,loopSample:parsed.loopTime,
      maxDensity:r.maxDensity,dma:r.dma,likelySilent:r.likelySilent,warnings:r.warnings,memory:memory(),
      analysis:r.analysis,elapsed:r.elapsed,commandHash:createHash('sha256').update(parsed.commands).digest('hex')}));
  } catch (err) {
    console.log(JSON.stringify({file,error:String(err),memory:memory()}));
  }
}
