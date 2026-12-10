import test from 'node:test';
import assert from 'node:assert/strict';
import {EventTape,searchLoop,EVENT_LIMIT} from '../src/loop';
import {analyze,convert} from '../src/engine';
import {core} from '../src/emulator';
import {sampleAt} from '../src/timing';
import {VgmEncoder} from '../src/vgm';
import {fixture} from './fixture';
import {parse} from './parse';

const hz=8021247;
// The boundary is specified by the composer of this fixture. Each lap
// returns all registers to reset values and begins with two simultaneous writes.
function score(intro:number,period:number,laps:number,change?: (lap:number,note:number,code:number)=>number,
  jitter=0) {
  const t=new EventTape();
  function event(tick:number,code:number) {t.push(Uint32Array.of(tick,Math.floor(tick/2**32),code));}
  if (intro) {event(0,0x703); event(intro*hz-10000,0x700);}
  for (let lap=0;lap<laps;lap++) {
    for (let note=0;note<32;note++) {
      const tick=Math.round((intro+lap*period+note*period/32)*hz)+(note%3 && lap%2 ? jitter : 0);
      const code=note===31 ? 0 : note+20;
      event(tick,change ? change(lap,note,code) : code);
      event(tick,note===31 ? 0x800 : 0x80f);
      event(tick+20,0xd00); event(tick+21,0xd00);
    }
  }
  return t;
}
test('known cycle seams: zero, intro, long intro/period, aliases and rounded duration hints',()=>{
  for (const [intro,period] of [[0,6],[2,8],[75,12],[4,95]]) {
    const t=score(intro,period,5);
    for (const assisted of [true,false]) {
      const r=searchLoop(t,(intro+5*period)*hz,(intro+period+.4)*hz,hz,assisted);
      assert.ok(r.match,r.reason);
      assert.deepEqual([r.match.start,r.match.end],[intro*hz,(intro+period)*hz]);
      assert.equal(r.match.laps,4);
    }
  }
});
test('reject finite repetitions, short riffs (including their multiples), static/quiet tails and divergent later parts',()=>{
  const checks=[
    [score(0,8,2),16], // two good laps but no future confirmation
    [score(0,1,40),40],
    [score(0,8,5,(lap,note,code)=>lap>=3 ? (note+lap*7)%255 : code),40],
    [score(0,8,4,(lap,note,code)=>lap===3 && note>=10 ? 255-note : code),32],
    [score(0,8,5,()=>20),40],
    [score(0,8,5,(lap,note)=>lap*32+note+2),40],
    [score(0,8,4),40], // eight seconds without a single further write
    [new EventTape(),40],
  ] as const;
  for (const [t,seconds] of checks) assert.equal(searchLoop(t,seconds*hz,8*hz,hz,true).match,undefined);
  const drift=score(0,8,5,undefined,4000);
  assert.equal(searchLoop(drift,40*hz,8*hz,hz,true).match,undefined);
  const jitter=score(0,8,5,undefined,64);
  assert.equal(searchLoop(jitter,40*hz,8*hz,hz,true).match?.maxError,64);
});
test('persistent boundary state, ordered simultaneous writes and repeated R13 are significant',()=>{
  const t=score(0,8,5), different=new EventTape(), muted=new EventTape(), reordered=new EventTape();
  for (let i=0;i<t.length;i++) {
    const tick=t.tick(i), code=t.code(i);
    const w=Uint32Array.of(tick,0,code);
    different.push(w);
    // This register is first set a full second into each lap. A start at zero
    // would carry a value across the back edge that was absent on lap one.
    if (i%128===18) different.push(Uint32Array.of(tick,0,0x603));
    muted.push(Uint32Array.of(tick,0,code>>>8===8 ? 0x800 : code));
    const swap=tick>=24*hz && i%128<2;
    reordered.push(Uint32Array.of(tick,0,swap ? t.code(i%128===0 ? i+1 : i-1) : code));
  }
  for (const tape of [different,muted,reordered])
    assert.equal(searchLoop(tape,40*hz,8*hz,hz,true).match,undefined);
  const writer=new VgmEncoder({cpuHz:hz,psgHz:2002653});
  writer.append(Uint32Array.of(990,0,0xd09)); writer.markLoop(991);
  writer.append(Uint32Array.of(991,0,0xd09,991,0,0x80c));
  const bytes=writer.finish(1500,new Uint8Array()), data=Buffer.from(bytes);
  const p=28+data.readUInt32LE(28);
  assert.deepEqual([...bytes.slice(p-3,p+6)],[160,13,9,160,13,9,160,8,12]);
  assert.equal(data.readUInt32LE(32),sampleAt(1500,hz)-sampleAt(991,hz));
});
test('real PLAY melody: known 256-call loop; faithful repeated playback and deterministic output',async ()=>{
  const song=await analyze(fixture({melody:true,frames:256}));
  const create=()=>convert(song,'melody',2,{format:'vgz',autoLoop:true});
  const r=await create(), match=r.analysis?.match;
  assert.ok(match,r.analysis?.reason);
  assert.deepEqual([match.start,match.end],[54524,41123212]); // first and 257th observed pitch writes
  const v=parse(r.bytes);
  assert.equal(v.loopTime,sampleAt(match.start,hz)); assert.equal(v.t,sampleAt(match.end,hz));
  assert.equal(v.tags[10],''); assert.deepEqual((await create()).bytes,r.bytes);
  const unrolled=parse((await convert(song,'melody',2,{format:'vgm',duration:r.analysis!.observed})).bytes);
  const body=v.writes.slice(match.first);
  for (let lap=0;lap<3;lap++) for (const [j,[time,reg,value]] of body.entries()) {
    const orig=unrolled.writes[match.first+j+lap*body.length];
    assert.deepEqual(orig.slice(1),[reg,value]);
    assert.ok(Math.abs(orig[0]-time-lap*(v.t-v.loopTime))<=4);
  }
});
test('manual ceiling, metadata fallback, 25Hz, DMA, probe fault and ordinary failure',async ()=>{
  const base=await analyze(fixture({melody:true,frames:256}));
  const manual=await convert(base,'short',1,{format:'vgm',autoLoop:true,duration:7});
  assert.equal(manual.analysis?.replaySeconds,0);
  assert.deepEqual(manual.bytes,(await convert(base,'short',1,{format:'vgm',duration:7})).bytes);
  const time={...base,meta:{...base.meta,frames:[0],times:[5]}};
  assert.ok((await convert(time,'TIME',1,{format:'vgm',autoLoop:true})).analysis?.match);
  const noHint={...base,meta:{...base.meta,frames:[],times:[]}};
  const unknown=await convert(noHint,'unknown',1,{format:'vgm',autoLoop:true});
  assert.equal(unknown.analysis?.original,180);
  assert.ok(unknown.analysis?.match || parse(unknown.bytes,false).t===180*44100);
  const wrong={...base,meta:{...base.meta,frames:[360]}};
  assert.equal((await convert(wrong,'wrong FRMS',1,{format:'vgm',autoLoop:true})).analysis?.match?.start,54524);
  const mixed=await convert(await analyze(fixture({melody:true,rate:25,frames:256,dma:true})),'mix',1,{format:'vgz',autoLoop:true});
  assert.ok(mixed.analysis!.original>10 && mixed.analysis!.original<11); assert.ok(mixed.dma);
  assert.equal(parse(mixed.bytes,false).tags[10],'STE DMA audio excluded.');
  for (const cfg of [{silent:true,dma:true},{timer:true},{melody:true,frames:256,faultAt:280}]) {
    const song=await analyze(fixture({frames:256,...cfg}));
    const automatic=await convert(song,'fallback',1,{format:'vgz',autoLoop:true});
    assert.deepEqual(automatic.bytes,(await convert(song,'fallback',1,{format:'vgz'})).bytes);
    if (cfg.faultAt) assert.match(automatic.analysis!.reason,/probe stopped: Unhandled Atari exception/);
  }
  await assert.rejects(convert(await analyze(fixture({faultAt:2})),'invalid',1,{format:'vgm',autoLoop:true}),/exception/);
});
test('finish a requested third lap just beyond the nominal horizon, preserving late probe failures',async ()=>{
  const opts={format:'vgm',autoLoop:true} as const;
  // True period: 256 PLAYs. FRMS is 240 calls at 10 Hz. Three full laps
  // and the guard require ~78 s, outside the old 3 * original + 5 cap.
  const config={rate:10,melody:true,frames:240};
  const song=await analyze(fixture(config));
  const result=await convert(song,'short hint',1,opts);
  const analysis=result.analysis!;
  assert.ok(analysis.match,analysis.reason);
  assert.equal(analysis.match.next-analysis.match.first,256*3);
  assert.equal(analysis.match.laps,3);
  assert.ok(analysis.observed>3*analysis.original+5);
  const lateFault=await analyze(fixture({...config,faultAt:775}));
  const fallback=await convert(lateFault,'late fault',1,opts);
  assert.match(fallback.analysis!.reason,/probe stopped/);
  assert.deepEqual(fallback.bytes,(await convert(lateFault,'late fault',1,{format:'vgm'})).bytes);
});
test('late discovery and early hints use the same full-event proof and bounded verification horizon',async ()=>{
  for (const frames of [210,214]) {
    // At 210 PLAYs the first two checkpoints lack a full second of
    // matching history. At 214 a candidate already exists at checkpoint two.
    const song=await analyze(fixture({rate:10,melody:true,frames}));
    const r=await convert(song,'late discovery',1,{format:'vgm',autoLoop:true});
    const m=r.analysis?.match;
    assert.ok(m,r.analysis?.reason);
    assert.deepEqual([m.start,m.end,m.next-m.first],[168160,205712516,768]);
  }
  // Even a perfectly repeating late section is not evidence for a loop in
  // the requested recording if less than half its first pass was present.
  const tape=score(30,8,5);
  assert.equal(searchLoop(tape,70*hz,28*hz,hz,false,Infinity,Infinity,14*hz).match,undefined);
});
test('a longer provisional period does not hide a reachable candidate at the same checkpoint',()=>{
  const tape=new EventTape(), clock=1_000_000;
  function write(seconds:number,code:number) {
    tape.push(Uint32Array.of(Math.round(seconds*clock),0,code));
  }
  function phrase(start:number) {
    for (let i=0;i<16;i++) {
      write(start+i/10,17+i);
      write(start+i/10,0x80f);
    }
    write(start+1.6,0); write(start+1.6,0x800);
  }
  phrase(0); write(6,0x901); write(8,0x900);
  phrase(12); write(16,0xa01); write(18,0xa00); phrase(20);
  // The tape ends mid-song. Both recurring phrases are only nominations.
  for (const assisted of [true,false]) {
    const search=(cap:number)=>searchLoop(tape,21.6*clock,20*clock,clock,assisted,Infinity,cap*clock);
    assert.equal(search(Infinity).need,61.25*clock);
    const shorter=search(50);
    assert.equal(shorter.need,37.25*clock);
    assert.equal(shorter.match,undefined);
    const unreachable=search(35);
    assert.equal(unreachable.match,undefined);
    assert.ok(unreachable.indexBytes); // even a duration hint tried the general search
  }
});
test('analysis event storage stops at its own limit and can be released',()=>{
  const t=new EventTape(), block=new Uint32Array(3*16384);
  for (let i=0;i<=EVENT_LIMIT/16384;i++) t.push(block);
  assert.ok(t.limited); assert.equal(t.bytes,16*1024*1024);
  t.release(); assert.equal(t.bytes,0);
});
test('no tolerance for splitting a simultaneous group, omitting a duplicate, or cumulative phase drift',()=>{
  const t=score(0,8,5);
  for (const mutation of ['split','omit','drift']) {
    const altered=new EventTape();
    for (let i=0;i<t.length;i++) {
      if (mutation==='omit' && i===3*128+3) continue; // identical R13, still an event
      const tick=t.tick(i)+(mutation==='split' && i===3*128+1 ? 4 : 0)
        +(mutation==='drift' ? 140*Math.max(0,Math.floor(i/128)-1) : 0);
      altered.push(Uint32Array.of(tick,0,t.code(i)));
    }
    assert.equal(searchLoop(altered,40*hz,8*hz,hz,true).match,undefined,mutation);
  }
});
test('a trapped optional replay preserves the original and the following subsong gets a clean core',async ()=>{
  const song=await analyze(fixture({melody:true,frames:256})), m=await core();
  const original=await convert(song,'trap',1,{format:'vgm'}), step=m._step;
  try {
    const fallback=await convert(song,'trap',1,{format:'vgm',autoLoop:true},(_,msg)=>{
      if (msg.startsWith('Detecting PSG loop')) m._step=()=>{throw new WebAssembly.RuntimeError('test trap');};
    });
    assert.match(fallback.analysis!.reason,/probe stopped: test trap/);
    assert.deepEqual(fallback.bytes,original.bytes);
    assert.notEqual(await core(),m);
    assert.ok((await convert(song,'next',2,{format:'vgm',autoLoop:true})).analysis?.match);
  } finally {m._step=step;}
});
test('subsong-specific score lengths and an independent Timer A stream',async ()=>{
  const song=await analyze(fixture({rate:25,melody:true,trackMelody:true,frames:256}));
  for (const [track,calls] of [[2,128],[1,256],[2,128]]) {
    const r=await convert(song,'different tracks',track,{format:'vgm',autoLoop:true});
    const m=r.analysis?.match; assert.ok(m,r.analysis?.reason);
    assert.equal(m.next-m.first,calls*3);
    assert.ok(Math.abs((m.end-m.start)/hz-calls/25)<.001);
  }
  // PLAY still runs its repeating melodic score, but the intervening 1,024 Hz
  // IRQs write all 16 PCM levels. Ignoring the IRQs would suggest a false seam.
  const irq=await analyze(fixture({melody:true,timer:true,frames:256}));
  const r=await convert(irq,'interrupts',1,{format:'vgm',autoLoop:true});
  assert.equal(r.analysis?.match,undefined);
  assert.deepEqual(r.bytes,(await convert(irq,'interrupts',1,{format:'vgm'})).bytes);
});
