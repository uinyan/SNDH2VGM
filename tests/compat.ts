import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {analyze,convert} from '../src/engine';
import {fixture} from './fixture';
import {parse} from './parse';

// Cross-player comparison: dominant frequencies and a sequence of spectra.
// Use radix-2 FFTs to keep the independent test free of audio dependencies.
function spectrum(pcm:Buffer, start:number) {
  const n=2048, re=new Float64Array(n), im=new Float64Array(n);
  let mean=0;
  for(let i=0;i<n;i++) mean+=pcm.readInt16LE(4*(start+i))/n;
  for(let i=0,j=0;i<n;i++) {
    re[j]=(pcm.readInt16LE(4*(start+i))-mean)*(0.5-0.5*Math.cos(2*Math.PI*i/n));
    let k=n/2; while(k && j&k) {j^=k;k>>=1;} j^=k;
  }
  for(let size=2;size<=n;size*=2) for(let i=0;i<n;i+=size) {
    for(let j=0;j<size/2;j++) {
      const angle=-2*Math.PI*j/size, a=i+j,b=a+size/2;
      const r=re[b]*Math.cos(angle)-im[b]*Math.sin(angle);
      const t=re[b]*Math.sin(angle)+im[b]*Math.cos(angle);
      re[b]=re[a]-r; im[b]=im[a]-t; re[a]+=r; im[a]+=t;
    }
  }
  const bands=new Float64Array(85); let peak=0,amp=0;
  for(let i=3;i<n/2;i++) {
    const hz=i*44100/n, power=re[i]**2+im[i]**2;
    if(power>amp){peak=hz;amp=power;}
    const bin=Math.round(12*Math.log2(hz/65));
    if(bin>=0 && bin<bands.length) bands[bin]+=power;
  }
  const norm=Math.sqrt(bands.reduce((a,v)=>a+v,0));
  return {peak,bands:bands.map(v=>Math.sqrt(v)/(norm||1))};
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sndh-player-'));
const player=process.env.VGM2WAV || '.work/vgm-build/bin/vgm2wav';
const reference=process.env.SNDH_REFERENCE || '.work/reference-render';
try {
  const files=process.argv.slice(2);
  for(const file of files.length ? files : ['']) {
    const song=await analyze(file ? fs.readFileSync(file) : fixture());
    const track=song.meta.defaultTrack;
    const raw=path.join(dir,'input.sndh'); fs.writeFileSync(raw,song.data);
    for(const format of ['vgm','vgz'] as const) {
      const seconds=file ? 10 : 1;
      const r=await convert(song,file || 'fixture.sndh',track,{format,duration:seconds});
      const data=parse(r.bytes,false);
      const input=path.join(dir,'song.'+format), wav=path.join(dir,'out.wav');
      fs.writeFileSync(input,r.bytes);
      execFileSync(player,['--fade','0','--loops','1',input,wav],{stdio:['ignore','ignore','pipe']});
      const b=fs.readFileSync(wav), pos=b.indexOf('data');
      assert.ok(pos>0); const pcm=b.subarray(pos+8);
      assert.ok(Math.abs(pcm.length/4-data.t)<=1);
      if (r.warnings.some(w=>w.includes('may be silent'))) {
        console.log(`${song.meta.title} ${format}: ${data.t} samples; PSG may be silent (DMA omitted)`); continue;
      }
      const ref=execFileSync(reference,[raw,String(track),String(data.t)],{maxBuffer:4*data.t+4096});
      // Native PCM starts at the first PLAY marker. The VGM retains INIT.
      // Only allow a single fixed alignment per excerpt: no tempo stretching.
      const positions:number[]=[];
      for(let s=11025;s+2048+13230<data.t;s+=8820) positions.push(s);
      const referenceSpectra=positions.map(s=>spectrum(ref,s));
      const spectra=new Map<number,ReturnType<typeof spectrum>>();
      let best=0,delay=0;
      for(let lag=0;lag<=13230;lag+=441) {
        let sum=0;
        for(const [i,s] of positions.entries()) {
          const a=referenceSpectra[i];
          let c=spectra.get(s+lag);
          if(!c){c=spectrum(pcm,s+lag); spectra.set(s+lag,c);}
          if(!file) {assert.ok(Math.abs(c.peak-441)<22); assert.equal(a.peak,c.peak);}
          sum+=a.bands.reduce((score,v,j)=>score+v*c!.bands[j],0);
        }
        if(sum/positions.length>best){best=sum/positions.length;delay=lag;}
      }
      console.log(`${song.meta.title} ${format}: ${data.t} samples, similarity ${best.toFixed(3)}, alignment ${delay/44.1} ms`);
      assert.ok(best>0.75,'Substantial spectral or timing mismatch');
    }
  }
  const s=await analyze(fixture());
  const loop=await convert(s,'loop',2,{format:'vgm',duration:1,loop:{start:0.2,end:0.8}});
  const name=path.join(dir,'loop.vgm'); fs.writeFileSync(name,loop.bytes);
  const wave=path.join(dir,'loop.wav');
  const result=spawnSync(player,['--fade','0','--loops','2',name,wave],{encoding:'utf8'});
  // vgm2wav labels GetLoopTicks() (repeat LENGTH) "Loop at".
  assert.equal(result.status,0); assert.match(result.stderr,/Len 35280, Loop at 26460/);
  assert.match(result.stderr,/Type 0x12 .*Clock 2002653/);
  const b=fs.readFileSync(wave);
  assert.ok(Math.abs((b.length-b.indexOf('data')-8)/4-(35280+26460))<=1);
  console.log('libvgm repeated 26460 samples, AY family, 2002653 Hz.');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
