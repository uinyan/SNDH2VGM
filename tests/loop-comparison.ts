// Local-only A/B: hold the ordinary FRMS/TIME cut fixed and vary the search.
// Run in separate processes with the same files; exclude gzip/ZIP/player time.
import fs from 'node:fs';
import path from 'node:path';
import {analyze} from '../src/engine';
import {core,trace} from '../src/emulator';
import {timing} from '../src/timing';
import {EventTape} from '../src/loop';
import {analyzeLoop} from '../src/loop-analysis';
import {VgmEncoder} from '../src/vgm';

const [root,mode,...explicit]=process.argv.slice(2);
if (!root || !['assisted','general'].includes(mode)) throw Error('Expected: collection-root assisted|general [relative paths…]');
const all=fs.readdirSync(root,{recursive:true,encoding:'utf8'}).filter(f=>/\.sndh$/i.test(f)).sort();
const count=Math.min(120,all.length);
const files=explicit.length ? explicit : Array.from({length:count},(_,i)=>all[Math.floor(i*all.length/count)]);
const m=await core();
for (const file of files) {
  try {
    const song=await analyze(fs.readFileSync(path.join(root,file))), track=song.meta.defaultTrack;
    const plan={...timing(song.meta,track,{format:'vgm'}),track,timer:song.meta.rate*256+song.meta.timer.charCodeAt(0)};
    const tape=new EventTape(), writer=new VgmEncoder({cpuHz:m._cpu_hz(),psgHz:m._psg_hz()});
    const base=trace(m,song.data,plan,w=>{writer.append(w); tape.push(w);},()=>{});
    if (plan.frames && !base.frameEnd) throw Error('Incomplete FRMS');
    const a=analyzeLoop(m,song.data,plan,base,tape,writer.hasVolume,false,
      mode==='assisted' && (!!plan.frames || plan.source==='TIME'),()=>{});
    console.log(JSON.stringify({file,...a}));
  } catch(e) {console.log(JSON.stringify({file,error:String(e)}));}
}
