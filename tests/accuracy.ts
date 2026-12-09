// Compare bus writes to a separately decoded VGM, then measure the two PCM renders.
// Python with NumPy/SciPy is optional and only needed for this local verification.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {analyze,convert} from '../src/engine';
import {core} from '../src/emulator';
import {fixture} from './fixture';
import {parse} from './parse';

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'sndh-accuracy-'));
const m = await core();
assert.equal(m._cpu_hz(),8021247);
assert.equal(m._psg_hz(),2002653);
const seconds = 20;
try {
  const inputs = ['tone','envelope','timer', ...process.argv.slice(2)];
  for (const [index,file] of inputs.entries()) {
    const song = await analyze(index < 3 ? fixture({timer:index === 2,envelope:index === 1}) : fs.readFileSync(file));
    const track = song.meta.defaultTrack;
    const result = await convert(song,path.basename(file),track,{format:'vgm',duration:seconds});
    const {writes,t} = parse(result.bytes);
    assert.equal(t,seconds*44100);
    const sndh = path.join(dir,'input.sndh'), vgm = path.join(dir,'log.vgm');
    const native = path.join(dir,'native.pcm'), wav = path.join(dir,'output.wav');
    const trace = path.join(dir,'native.trace');
    fs.writeFileSync(sndh,song.data); fs.writeFileSync(vgm,result.bytes);
    const pcm = execFileSync(process.env.SNDH_REFERENCE || '.work/reference-render',
      [sndh,String(track),String(t),trace],{maxBuffer:t*4+4096,timeout:90000});
    fs.writeFileSync(native,pcm);
    const lines = fs.readFileSync(trace,'utf8').trimEnd().split('\n');
    const header = /^origin (\d+) offset ([-\d.]+)$/.exec(lines.pop()!);
    assert.ok(header && +header[1] > 0);
    const origin = +header[1], offset = +header[2];
    let n = 0, maxError = 0, coincident = 0, retriggers = 0, reg = 0, previousShape = -1;
    for (const line of lines) {
      if (!line.includes(': wr')) continue;
      const entry = /^psg\s+(\d+)\s+(\w+): wr\s+u(8|16)\s+([0-9a-f]+)\b/.exec(line);
      assert.ok(entry,line);
      const tick = Math.max(0,+entry[1]-origin), addr = parseInt(entry[2],16);
      if (tick >= seconds*m._cpu_hz()) break;
      const value = parseInt(entry[4],16) >> (entry[3] === '16' ? 8 : 0);
      if ((addr & 2) === 0) {
        if (value < 16) reg = value;
        continue;
      }
      const ideal = tick*44100/m._cpu_hz();
      assert.deepEqual(writes[n],[Math.round(ideal),reg,value],`${file}: native MMU write ${n}`);
      maxError = Math.max(maxError,Math.abs(writes[n][0]-ideal));
      if (n && writes[n][0] === writes[n-1][0]) coincident++;
      if (reg === 13) {if (value === previousShape) retriggers++; previousShape = value;}
      n++;
    }
    assert.equal(n,writes.length);
    execFileSync(process.env.VGM2WAV || '.work/vgm-build/bin/vgm2wav',
      ['--fade','0','--loops','1',vgm,wav],{stdio:'pipe',timeout:90000});
    const stats = JSON.parse(execFileSync(process.env.PYTHON || 'python3',
      [fileURLToPath(new URL('./audio_metrics.py',import.meta.url)),native,wav,String(offset)],{encoding:'utf8'}));
    if (index < 3) {
      for (const hz of stats.peaksHz) assert.ok(Math.abs(hz-m._psg_hz()/(16*284)) < 0.1);
      if (index > 0) {
        const expected = index === 1 ? m._psg_hz()/(256*512) : 1024/16;
        for (const hz of stats.modulationHz) assert.ok(Math.abs(hz-expected) < 0.1);
      }
    }
    console.log(JSON.stringify({file:path.basename(file),title:index < 3 ? file : song.meta.title,
      writes:n,coincident,retriggers,dma:result.dma,maxErrorUs:maxError*1e6/44100,...stats}));
  }
} finally {fs.rmSync(dir,{recursive:true,force:true});}
