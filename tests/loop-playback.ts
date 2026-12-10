// Verify the VGM command pointer, then unroll it against a fresh Atari run.
// Use a temporary directory; never add songs or generated audio to the source tree.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {analyze,convert} from '../src/engine';
import {core,trace} from '../src/emulator';
import {fixture} from './fixture';
import {parse} from './parse';

const m=await core(), hz=m._cpu_hz();
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'s2v-loop-play-'));
const sources=process.argv.slice(2);
function readSeams(wav:string,seams:number[],expectedFrames:number) {
  const fd=fs.openSync(wav,'r');
  try {
    const header=Buffer.alloc(4096); fs.readSync(fd,header,0,header.length,0);
    const data=header.indexOf('data'); assert.ok(data>=0);
    assert.ok(Math.abs(header.readUInt32LE(data+4)/4-expectedFrames)<=1);
    const frames=882, block=Buffer.alloc(frames*4), levels:number[]=[];
    // Five consecutive 20 ms windows on each side of each jump. Use AC RMS:
    // a DC offset or a nonzero WAV header must not count as audible signal.
    for (const seam of seams) for (let k=-5;k<5;k++) {
      const pos=data+8+4*(seam+k*frames);
      assert.equal(fs.readSync(fd,block,0,block.length,pos),block.length);
      let sum=0, squares=0;
      for (let i=0;i<frames;i++) {
        const value=block.readInt16LE(i*4);
        sum+=value; squares+=value*value;
      }
      levels.push(Math.sqrt(Math.max(0,squares/frames-(sum/frames)**2)));
    }
    return levels;
  } finally {fs.closeSync(fd);}
}
try {
  for (const file of sources.length ? sources : ['']) {
    const song=await analyze(file ? fs.readFileSync(file) : fixture({melody:true,frames:256}));
    const track=song.meta.defaultTrack;
    for (const format of ['vgm','vgz'] as const) {
      const r=await convert(song,file,track,{format,autoLoop:true});
      const a=r.analysis?.match;
      assert.ok(a,`${file}: ${r.analysis?.reason}`);
      const v=parse(r.bytes), length=v.t-v.loopTime, count=v.count-v.loopWrite;
      assert.equal(v.loopWrite,a.first); assert.equal(v.count,a.next);
      let index=0, maxSamples=0;
      // Include a fourth lap outside the usual 3-lap acceptance horizon.
      const wanted=v.loopWrite+4*count;
      const seconds=(a.end+3*(a.end-a.start))/hz+.01;
      function check(sample:number,code:number) {
        const repeated=index>=v.loopWrite, relative=index-v.loopWrite;
        const [firstSample,reg,val]=v.writes[repeated ? v.loopWrite+relative%count : index];
        const lap=repeated ? Math.floor(relative/count) : 0;
        assert.equal(code,reg*256+val,`different write at ${index}`);
        maxSamples=Math.max(maxSamples,Math.abs(sample-firstSample-lap*length));
        index++;
      }
      trace(m,song.data,{seconds,frames:0,track,
        timer:song.meta.rate*256+song.meta.timer.charCodeAt(0)},words=>{
        for (let j=0;j<words.length && index<wanted;j+=3)
          check(Math.round((words[j]+words[j+1]*2**32)*44100/hz),words[j+2]);
      },()=>{});
      assert.equal(index,wanted); assert.ok(maxSamples<=6,`phase error: ${maxSamples} samples`);
      const native=process.env.SNDH_REFERENCE;
      if (native && format==='vgm') {
        const raw=path.join(dir,'source.sndh'), mmu=path.join(dir,'mmu.txt');
        fs.writeFileSync(raw,song.data);
        execFileSync(native,[raw,String(track),String(Math.ceil(seconds*44100)),mmu],
          {stdio:['ignore','ignore','pipe'],timeout:120000});
        const fd=fs.openSync(mmu,'r'), tail=Buffer.alloc(128);
        try {fs.readSync(fd,tail,0,tail.length,fs.statSync(mmu).size-tail.length);} finally {fs.closeSync(fd);}
        const marker=/origin (\d+) offset /.exec(tail.toString());
        assert.ok(marker); const origin=Number(marker[1]);
        index=0;
        let reg=0;
        const stream=fs.createReadStream(mmu);
        try {
          for await (const line of createInterface({input:stream,crlfDelay:Infinity})) {
            if (!line.includes(': wr')) continue;
            const entry=/^psg\s+(\d+)\s+(\w+): wr\s+u(8|16)\s+([0-9a-f]+)\b/.exec(line);
            assert.ok(entry,line);
            const value=parseInt(entry[4],16)>>(entry[3]==='16' ? 8 : 0);
            if ((parseInt(entry[2],16)&2)===0) {
              if (value<16) reg=value;
            } else {
              check(Math.round(Math.max(0,+entry[1]-origin)*44100/hz),reg*256+value);
              if (index===wanted) break;
            }
          }
        } finally {stream.destroy();}
        assert.equal(index,wanted); assert.ok(maxSamples<=6,`native phase error: ${maxSamples} samples`);
      }
      let seamLevelError:number|undefined;
      if (process.env.VGM2WAV) {
        const name=path.join(dir,'loop.'+format), wav=path.join(dir,'render.wav');
        fs.writeFileSync(name,r.bytes);
        execFileSync(process.env.VGM2WAV,['--fade','0','--loops','3',name,wav],{stdio:'pipe',timeout:120000});
        const frames=v.t+2*length, seams=[v.t,v.t+length];
        const levels=readSeams(wav,seams,frames);
        const linear=await convert(song,file,track,{format,duration:frames/44100});
        fs.writeFileSync(name,linear.bytes);
        execFileSync(process.env.VGM2WAV,['--fade','0','--loops','1',name,wav],{stdio:'pipe',timeout:120000});
        const expected=readSeams(wav,seams,frames);
        const peak=Math.max(...expected);
        assert.ok(peak>0 && Math.max(...levels)>0,'silent seam region');
        seamLevelError=Math.max(...levels.map((value,i)=>Math.abs(value-expected[i])))/peak;
      }
      console.log(JSON.stringify({file:path.basename(file)||'fixture',format,compared:index,laps:4,maxSamples,
        start:v.loopTime,end:v.t,nativeWrites:native && format==='vgm' ? wanted : 0,
        renderedLaps:process.env.VGM2WAV ? 3 : 0,seamLevelError}));
    }
  }
} finally {fs.rmSync(dir,{recursive:true,force:true});}
