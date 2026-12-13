import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,zipSync} from 'fflate';
import {downloadName, gzip, OutputPaths, outputName, uniqueName, zip} from '../src/archive';
import {songsFromZip} from '../src/zip-input';
import {analyze,convert} from '../src/engine';
import {core,trace} from '../src/emulator';
import {gd3} from '../src/gd3';
import {MAX_FILE, unpack} from '../src/ice';
import {timing, tracks} from '../src/timing';
import {VgmEncoder} from '../src/vgm';
import {fixture, packLiteral} from './fixture';
import {parse} from './parse';

const song = await analyze(fixture());
const machine = await core();
const tag = gd3({...song.meta,title:'試験🎵'},2,false,false);
test('VGM header, absolute quantization, waits, loop inside a wait, UTF-16LE GD3 and tail',() => {
  const hz = 8021247;
  const enc = new VgmEncoder({cpuHz:hz,psgHz:2002653},70000);
  const data = new Uint32Array(6000*3);
  for (let i=0; i<6000; i++) {
    const tick = Math.floor(i*1799*hz/6000);
    data.set([tick>>>0,Math.floor(tick/2**32),0xd09],3*i);
  }
  enc.append(data);
  const r = parse(enc.finish(hz*1800,tag));
  for (let i=0;i<r.count;i++) assert.deepEqual(r.writes[i],[Math.round(Math.floor(i*1799*hz/6000)*44100/hz),13,9]);
  assert.equal(r.t,1800*44100); assert.equal(r.loopTime,70000); assert.equal(r.count,6000);
  assert.deepEqual(r.tags,['試験🎵 — Second','','','','Atari ST','','Fixture','','2026','SNDH2VGM v0.2.3','']);
});
test('standard short and long waits, no sorting or deduplication at coincident times',() => {
  const e = new VgmEncoder({cpuHz:44100,psgHz:2002653},0);
  e.append(Uint32Array.of(1,0,0xd09, 1,0,0xd09, 2,0,0x108, 737,0,0xa0f, 1619,0,0));
  const r = parse(e.finish(80000,tag));
  assert.deepEqual([...r.commands.subarray(0,8)],[0x70,160,13,9,160,13,9,0x70]);
  assert.equal(r.loopTime,0); assert.equal(r.t,80000);
  for (const op of [0x61,0x62,0x63]) assert.ok(r.commands.includes(op));
});
test('gzip and ZIP preserve bytes and safe, case-insensitively unique names',() => {
  const used = new Set<string>();
  const name = uniqueName(outputName('私の Song.SND','vgz',2),used);
  assert.equal(name,'私の Song_02.vgz');
  assert.equal(uniqueName('私の SONG_02.vgz',used),'私の SONG_02 (2).vgz');
  assert.doesNotMatch(outputName('../dir\\evil.sndh','vgm'),/[/\\:]/);
  assert.equal(outputName('NUL.sndh','vgm'),'_NUL.vgm');
  const bytes = gzip(fixture());
  const packed = zip([{name,bytes}]); assert.equal(packed[8],0);
  assert.deepEqual(unzipSync(packed)[name],bytes);
});
test('local download stamp and bounded ZIP song import', async () => {
  assert.equal(downloadName('vgz',new Date(2026,0,2,3,4,5,6)),'S2V_20260102030405.vgz');
  const raw = fixture(), ice = packLiteral(raw);
  const archive = zipSync({
    'sub/日本語.SNDH':[raw,{level:0}], 'other\\日本語.snd':ice,
    '__MACOSX/sub/._日本語.SNDH':raw, 'sub/._copy.snd':raw, 'nested.zip':zipSync({'inner.snd':raw}), 'notes.txt':raw
  });
  const {songs,rejected} = await songsFromZip(new File([archive],'sample.zip'));
  assert.equal(rejected,0);
  assert.deepEqual(songs.map(s=>s.directory),['sub','other']);
  assert.deepEqual(songs.map(s=>s.file.name),['日本語.SNDH','日本語.snd']);
  assert.deepEqual(new Uint8Array(await songs[0].file.arrayBuffer()),raw);
  assert.deepEqual(new Uint8Array(await songs[1].file.arrayBuffer()),ice);
  const large = zipSync({'large.sndh':new Uint8Array(MAX_FILE+1)});
  await assert.rejects(songsFromZip(new File([large],'large.zip')),/4 MiB/);
  const many = Object.fromEntries(Array.from({length:1025},(_,i)=>[`${i}.snd`,new Uint8Array()]));
  await assert.rejects(songsFromZip(new File([zipSync(many)],'many.zip')),/1024 songs/);
});
test('ZIP import retains both entries even when their full paths match',async () => {
  const inputs = [fixture(),packLiteral(fixture({envelope:true}))];
  // zipSync takes a name-keyed object. Give the second entry the same name
  // in both directory records after packing the two distinct payloads.
  const alias = 'Set/Copy.snd', path = 'Set/Tone.snd';
  const packed = Buffer.from(zipSync({[path]:inputs[0],[alias]:inputs[1]}));
  for (let at = packed.indexOf(alias); at !== -1; at = packed.indexOf(alias,at+alias.length)) {
    packed.write(path,at);
  }
  const {songs} = await songsFromZip(new File([packed],'duplicate.zip'));
  assert.deepEqual(songs.map(s=>s.path),['Set/Tone.snd','Set/Tone.snd']);
  for (const [i,song] of songs.entries()) assert.deepEqual(new Uint8Array(await song.file.arrayBuffer()),inputs[i]);
});
test('ZIP songs use safe relative paths and reject unsafe siblings before extraction',async () => {
  const raw = fixture();
  const bad = ['../Outside.snd','World/../Outside.snd','/Absolute.snd','C:/Drive.snd',
    'C:Relative.snd','\\\\server\\share\\UNC.snd','\\Absolute.snd','Set//Empty.snd',
    'Set/./Dot.snd','Set/a\0b.snd','Set/a\tb.snd',`${'子/'.repeat(34)}Deep.snd`,
    `${'長'.repeat(80)}/Long.snd`,'Link.snd'];
  const packed = zipSync(Object.fromEntries([
    ...bad.map(path=>[path,raw]),['日本語/作品/曲.snd',raw],['A?B/CON. /NUL.snd ',raw],
    ['README.txt',raw],['Cover.png',raw],['Folder/Nested.zip',raw]
  ]));
  // Mark the Link.snd directory record as a Unix symbolic link.
  const h = new DataView(packed.buffer);
  for (let p=h.getUint32(packed.length-6,true); h.getUint32(p,true)===0x02014b50;) {
    const n=h.getUint16(p+28,true);
    if (new TextDecoder().decode(packed.subarray(p+46,p+46+n))==='Link.snd') {
      h.setUint8(p+5,3); h.setUint32(p+38,0xa1ff0000,true);
    }
    p+=46+n+h.getUint16(p+30,true)+h.getUint16(p+32,true);
  }
  const {songs,rejected} = await songsFromZip(new File([packed],'mixed.zip'));
  assert.equal(rejected,bad.length);
  assert.deepEqual(songs.map(song=>[song.directory,song.file.name]),
    [['日本語/作品','曲.snd'],['A_B/_CON','NUL.snd']]);
});
test('ZIP output reserves directories and numbers only colliding relative paths',() => {
  const paths = new OutputPaths();
  const [tao,stu,child,alias,unicode,canonical] =
    ['Tao','Stu','Tao/Demo.vgz','TAO','Cafe\u0301','Café'].map(dir=>paths.folder(dir));
  assert.deepEqual([tao,stu,child,alias,unicode,canonical],
    ['Tao','Stu','Tao/Demo.vgz','Tao','Cafe\u0301','Cafe\u0301']);
  const names = [paths.file(tao,'Demo.vgz'),paths.file(stu,'Demo.vgz'),paths.file(child,'Example_01.vgz'),
    paths.file(alias,'demo.VGZ'),paths.file(unicode,'曲.vgz'),paths.file(canonical,'曲.vgz'),
    paths.file('','Demo.vgz'),paths.file('','Demo.vgz')];
  assert.deepEqual(names,['Tao/Demo (2).vgz','Stu/Demo.vgz','Tao/Demo.vgz/Example_01.vgz',
    'Tao/demo (3).VGZ','Cafe\u0301/曲.vgz','Cafe\u0301/曲 (2).vgz','Demo.vgz','Demo (2).vgz']);
  const encoded = zip(names.map(name=>({name,bytes:fixture()})));
  assert.deepEqual(Object.keys(unzipSync(encoded)),names);
});
test('ZIP import rejects damaged payloads, truncated archives and inconsistent sizes',async () => {
  const stored = zipSync({'Tone.snd':[fixture(),{level:0}]});
  const damaged = stored.slice();
  damaged[30+'Tone.snd'.length] ^= 1;
  await assert.rejects(songsFromZip(new File([damaged],'crc.zip')),/CRC|signature/i);
  await assert.rejects(songsFromZip(new File([stored.slice(0,-12)],'truncated.zip')));

  // A small fixture with the same incorrect size in both file headers.
  const deflated = zipSync({'Tone.snd':fixture()});
  const view = new DataView(deflated.buffer);
  const directory = view.getUint32(deflated.length-6,true);
  view.setUint32(22,12,true); view.setUint32(directory+24,12,true);
  await assert.rejects(songsFromZip(new File([deflated],'length.zip')),/size|data|length/i);
});
test('ZIP import checks the whole directory and the remaining queue allowance',async () => {
  const part = new Uint8Array(MAX_FILE);
  const full = zipSync(Object.fromEntries(Array.from({length:33},(_,i)=>[`${i}.snd`,part])),{level:1});
  await assert.rejects(songsFromZip(new File([full],'total.zip')),/128 MiB unpacked/);
  const many = Object.fromEntries(Array.from({length:8192},(_,i)=>[`${i}.txt`,new Uint8Array()]));
  const mixed = zipSync({'Tone.snd':fixture(),...many},{level:0});
  await assert.rejects(songsFromZip(new File([mixed],'directory.zip')),/8192 entries/);
  const single = new File([zipSync({'Tone.snd':fixture()})],'small.zip');
  await assert.rejects(songsFromZip(single,128 * 1024 * 1024),/Queued ZIP songs/);
});
test('SNDH, bounded ICE, default and per-track metadata, invalid data',async () => {
  assert.deepEqual(unpack(packLiteral(fixture())),fixture());
  const m = (await analyze(packLiteral(fixture()))).meta;
  assert.deepEqual(m.names,['First','Second']); assert.deepEqual(tracks(m,'default'),[2]);
  assert.deepEqual(tracks(m,'all'),[1,2]); assert.throws(()=>tracks(m,3));
  await assert.rejects(analyze(new Uint8Array(40)),/signature/);
  assert.throws(()=>unpack(new Uint8Array(MAX_FILE+1)),/exceeds/);
  const bad = packLiteral(fixture()); bad[8] = 100;
  assert.throws(()=>unpack(bad),/expansion/); bad[8]=0; bad.fill(0,12);
  assert.throws(()=>unpack(bad),/Invalid/);
});
test('FRMS > TIME > fallback; manual override, excessive tags and invalid loop',() => {
  const m = {...song.meta,rate:200,frames:[200,0],times:[5,7]};
  assert.equal(timing(m,1,{format:'vgm'}).estimate,1);
  assert.equal(timing(m,2,{format:'vgm'}).seconds,7);
  assert.equal(timing({...m,frames:[0],times:[]},1,{format:'vgm'}).seconds,180);
  assert.equal(timing({...m,frames:[0xffffffff]},1,{format:'vgm'}).seconds,5);
  assert.equal(timing(m,1,{format:'vgm',duration:0.25}).seconds,0.25);
  for (const duration of [NaN,-1,0,1801]) assert.throws(()=>timing(m,1,{format:'vgm',duration}));
  assert.throws(()=>timing(m,2,{format:'vgm',loop:{start:0,end:8}}));
});
test('actual 68000 cycles: ROM state, init, repeated R13 and MFP/50 Hz calls; no EXIT', () => {
  const events: number[][] = [];
  const r = trace(machine,fixture(),{seconds:2,frames:5,timer:50*256+67,track:2},words => {
    for (let i=0;i<words.length;i+=3) events.push([words[i],words[i+2]>>8,words[i+2]&255]);
  },()=>{});
  assert.deepEqual(events.slice(0,8),[[0,7,63],[12,0,28],[36,1,1],[60,7,62],[84,8,12],[124,9,2],[136,13,9],[160,13,9]]);
  assert.equal(r.frames,5); assert.equal(events.length,18); assert.equal(r.ticks,856508);
  assert.deepEqual(events.slice(-2),[[696096,10,1],[696120,10,2]]);
});
test('timer A IRQ generates 4-bit PCM independently of host frame rate; STE DMA remains active', async () => {
  const b = fixture({timer:true,dma:true}), volume: number[][] = [];
  const r = trace(machine,b,{seconds:1,frames:0,timer:50*256+67,track:1},w=>{
    for(let i=0;i<w.length;i+=3) if (w[i+2]>>8 === 8) volume.push([w[i],w[i+2]&255]);
  },()=>{});
  assert.ok(r.dma); assert.ok(Math.abs(volume.length-1025)<3);
  assert.deepEqual(volume.slice(1,4),[[8116,1],[15948,2],[23780,3]]);
  for(let i=1;i<volume.length;i++) assert.equal(volume[i][1],i%16);
  const g = await convert(await analyze(b),'pcm.sndh',1,{format:'vgz',duration:1});
  assert.equal(g.dma,true); assert.equal(g.likelySilent,false);
  assert.match(g.warnings.join(' '),/PSG volume activity and DMA/);
  const parsed = parse(g.bytes);
  assert.equal(parsed.t,44100); assert.equal(parsed.tags[10],'STE DMA audio excluded.');
});
test('new state for each track, non-50Hz FRMS, manual loop and failed subsong recovery',async () => {
  const s = await analyze(fixture({rate:200,frames:40}));
  const a = await convert(s,'song',1,{format:'vgm'});
  const b = await convert(s,'song',2,{format:'vgz'});
  assert.equal(a.calls,40); assert.ok(a.seconds > 0.19 && a.seconds < 0.22);
  assert.equal(parse(a.bytes).writes[5][2],1); assert.equal(parse(b.bytes).writes[5][2],2);
  assert.equal(parse(b.bytes).loopTime,-1);
  await assert.rejects(convert(s,'song',1,{format:'vgm',loop:{start:0,end:2}}),/beyond/);
  const looped = parse((await convert(s,'song',1,{format:'vgm',loop:{start:0.02,end:0.10}})).bytes);
  assert.equal(looped.loopTime,882); assert.equal(looped.t,4410);
});
test('DMA-only silence warning, infinite init and illegal instruction are not clean conversions',async () => {
  const silent = await convert(await analyze(fixture({silent:true,dma:true})),'dma',1,{format:'vgm'});
  assert.match(silent.warnings.join(' '),/may be silent/);
  assert.equal(silent.dma,true); assert.equal(silent.likelySilent,true);
  assert.equal(parse(silent.bytes).tags[10],'STE DMA audio excluded. PSG output may be silent.');
  for (const bad of [{hang:true},{playHang:true},{fault:true}])
    await assert.rejects(convert(await analyze(fixture(bad)),'bad',1,{format:'vgm',duration:1}),/exception|init did not return|play routine stalled/);
});
test('DMA register setup alone is quiet; a running DMA region clocks the Timer A PSG handler',async () => {
  const measure = async (start: boolean) => {
    const b = fixture({dma:start,dmaIrq:true,dmaSetupOnly:!start});
    let volumeWrites = 0;
    const r = trace(machine,b,{seconds:1,frames:0,timer:50*256+67,track:1},w=>{
      for(let i=2;i<w.length;i+=3) if ((w[i]>>8) === 8) volumeWrites++;
    },()=>{});
    return {volumeWrites,dma:r.dma};
  };
  assert.deepEqual(await measure(false),{dma:false,volumeWrites:1});
  const playing = await measure(true);
  assert.ok(playing.dma); assert.ok(playing.volumeWrites >= 47 && playing.volumeWrites <= 52);
});
