import {uniqueName} from './archive';
import type {Metadata} from './metadata';
import type {Options} from './timing';
import type {Mode, Output, Reply, Request} from './protocol';
import type {Level} from './engine';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);
const bar = el<HTMLProgressElement>('progress');
const term = el('console');
const repo = import.meta.env.VITE_REPOSITORY_URL;
if (repo) el<HTMLAnchorElement>('repo').href = repo;
interface Row { file: File; meta?: Metadata; state: string; track?: number }
const rows: Row[] = [];
let busy = false, cancelled = false, abort: (() => void) | undefined;
let resultUrl: string | undefined;

function log(level: Level, text: string) {
  const bottom = term.scrollHeight-term.scrollTop-term.clientHeight < 12;
  term.append(document.createTextNode(`[${level}] ${text}\n`));
  if (term.childNodes.length > 2000) term.firstChild!.remove();
  if (bottom) term.scrollTop = term.scrollHeight;
}
function downloadsReset() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = undefined; el('downloads').textContent = 'Completed files will appear here.';
}
function download(out: Output) {
  const mime = out.name.endsWith('.zip') ? 'application/zip' : out.name.endsWith('.vgz') ? 'application/gzip' : 'application/octet-stream';
  resultUrl = URL.createObjectURL(new Blob([out.bytes],{type:mime}));
  const a = document.createElement('a');
  a.href = resultUrl; a.download = out.name; a.className = 'download';
  a.textContent = `Download ${out.name}`; el('downloads').replaceChildren(a);
}
function render() {
  el('count').textContent = String(rows.length);
  el('empty').hidden = !!rows.length;
  const body = document.createDocumentFragment();
  for (const row of rows) {
    const tr = document.createElement('tr');
    tr.insertCell().textContent = row.file.name;
    const cell = tr.insertCell(), m = row.meta;
    if (m && select('mode').value === 'pick') {
      const choices = document.createElement('select');
      choices.setAttribute('aria-label',`Subsong for ${row.file.name}`);
      for (let i=1; i<=m.count; i++) choices.add(new Option(`${i}${m.names[i-1] ? ' · '+m.names[i-1] : ''}`,String(i)));
      choices.value = String(row.track ?? m.defaultTrack); choices.disabled = busy;
      choices.onchange = () => {row.track = +choices.value;};
      cell.append(choices);
    } else cell.textContent = m ? `${m.count} · default ${m.defaultTrack}${m.names[m.defaultTrack-1] ? ' · '+m.names[m.defaultTrack-1] : ''}` : '—';
    tr.insertCell().textContent = row.state;
    const remove = document.createElement('button');
    remove.textContent = 'Remove'; remove.disabled = busy;
    remove.onclick = () => {rows.splice(rows.indexOf(row),1); render();};
    tr.insertCell().append(remove); body.append(tr);
  }
  el('rows').replaceChildren(body);
  for (const id of ['format','mode','duration','seconds','loop','start','end','drop'])
    (el(id) as HTMLInputElement).disabled = busy;
  button('convert').disabled = busy || !rows.length;
  button('clear').disabled = busy || !rows.length;
  button('cancel').hidden = !busy;
}
function state(row: Row, value: string) {row.state = value; render();}
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

// Terminate the *actual* Wasm instance on cancellation, timeout or crash.
function job(req: Request, receive: (m: Reply) => void, transfer: Transferable[] = []) {
  return new Promise<number>((resolve,reject) => {
    const worker = new Worker(new URL('./worker.ts',import.meta.url),{type:'module'});
    let timer: ReturnType<typeof setTimeout>;
    const deadline = setTimeout(() => finish(Error('Worker exceeded 10 minute job limit.')),600_000);
    function finish(error?: Error,n = 0) {
      clearTimeout(timer); clearTimeout(deadline);
      worker.terminate(); abort = undefined;
      if (error) reject(error); else resolve(n);
    }
    const refresh = () => {
      clearTimeout(timer); timer = setTimeout(() => finish(Error('Worker did not respond for 30 seconds.')),30_000);
    };
    abort = () => finish(Error('Cancelled'));
    worker.onerror = e => finish(Error(e.message || 'Worker crashed.'));
    worker.onmessageerror = () => finish(Error('Invalid worker response.'));
    worker.onmessage = ({data:m}: MessageEvent<Reply>) => {
      refresh();
      if (m.kind === 'error') finish(Error(m.text));
      else if (m.kind === 'end') finish(undefined,m.failures);
      else {
        try { if (m.kind === 'log') log(m.level,m.text); else receive(m); }
        catch(e) { finish(Error(errorText(e))); }
      }
    };
    refresh();
    try { worker.postMessage(req,transfer); } catch(e) {finish(Error(errorText(e)));}
  });
}
function lock(value: boolean) {busy = value; if (value) cancelled = false; render();}
async function add(files: Iterable<File>) {
  if (busy) return;
  const added = Array.from(files,file => ({file,state:'Pending'} as Row));
  if (!added.length) return;
  rows.push(...added); lock(true);
  for (const row of added) {
    if (cancelled) {row.state = 'Cancelled'; continue;}
    state(row,'Analyzing'); el('status').textContent = `Analyzing ${row.file.name}`;
    try {
      await job({kind:'inspect',file:row.file}, m => {if (m.kind === 'meta') row.meta = m.meta;});
      row.state = 'Pending';
    } catch(e) {row.state = cancelled ? 'Cancelled' : 'Failed'; log(cancelled ? 'INFO':'ERROR',`${row.file.name}: ${errorText(e)}`);}
  }
  el('status').textContent = cancelled ? 'Cancelled.' : 'Ready.'; lock(false);
}
async function run() {
  if (busy || !rows.length) return;
  const options: Options = {format:select('format').value as Options['format']};
  if (select('duration').value === 'manual') options.duration = input('seconds').valueAsNumber;
  if (input('loop').checked) options.loop = {start:input('start').valueAsNumber,
    end:input('end').value === '' ? undefined : input('end').valueAsNumber};
  const mode = select('mode').value;
  const outputs: Output[] = [], used = new Set<string>();
  let totalBytes = 0, success = 0, warnings = 0, failed = 0;
  rows.forEach(r => r.state = 'Pending'); downloadsReset(); bar.value = 0; lock(true);
  try {
    for (const [i,row] of rows.entries()) {
      if (cancelled) {row.state = 'Cancelled'; continue;}
      const prefix = `Processing file ${i+1}/${rows.length}: ${row.file.name}`;
      el('status').textContent = prefix; log('INFO',prefix);
      state(row,'Analyzing');
      let warns = false, likelySilent = false;
      const before = outputs.length;
      try {
        const failures = await job({kind:'convert',file:row.file,mode:mode === 'pick' ? row.track ?? row.meta?.defaultTrack ?? 1 : mode as Mode, options},m => {
          if (m.kind === 'meta') row.meta = m.meta;
          if (m.kind === 'state') state(row,m.state);
          if (m.kind === 'progress') {
            bar.value = (i+m.fraction)/rows.length;
            el('status').textContent = `${prefix} · subsong ${m.track} · ${m.seconds.toFixed(2)} s`;
          }
          if (m.kind === 'output') {
            if (totalBytes+m.output.bytes.length > 128*1024*1024) throw Error('Batch output exceeds 128 MiB.');
            totalBytes += m.output.bytes.length;
            m.output.name = uniqueName(m.output.name,used); outputs.push(m.output); warns ||= m.warnings;
            if (m.likelySilent) likelySilent = true;
            log(m.warnings ? 'WARN' : ' OK ',m.output.name + (m.likelySilent ? ' — likely silent PSG' : ''));
          }
        });
        if (failures && outputs.length === before) {row.state = 'Failed'; failed++;}
        else if (warns || failures) {row.state = 'Done with warnings'; warnings++;}
        else {row.state = 'Done'; success++;}
      } catch(e) {
        row.state = cancelled ? 'Cancelled' : outputs.length > before ? 'Done with warnings' : 'Failed';
        if (!cancelled) {if (outputs.length > before) warnings++; else failed++; log('ERROR',`${row.file.name}: ${errorText(e)}`);}
      }
      if (likelySilent && !cancelled) row.state = 'Warning: includes likely silent PSG';
      if (!cancelled) bar.value = (i+1)/rows.length;
    }
    if (!cancelled && outputs.length === 1) download(outputs[0]);
    else if (!cancelled && outputs.length > 1) {
      el('status').textContent = 'Creating ZIP…'; log('INFO',`Packing ${outputs.length} files.`);
      await job({kind:'zip',files:outputs},m => {
        if (m.kind === 'output') {download(m.output); log(' OK ',`${m.output.name}: ${m.output.bytes.length} bytes`);}
      },outputs.map(o => o.bytes.buffer));
    }
    const summary = `Files: ${success} done, ${warnings} with warnings, ${failed} failed.`;
    el('status').textContent = cancelled ? 'Cancelled.' : summary; log('INFO',summary);
  } catch(e) {el('status').textContent = errorText(e); log(cancelled ? 'INFO':'ERROR',errorText(e));}
  finally { lock(false); }
}
button('drop').onclick = () => input('files').click();
input('files').onchange = () => {void add(Array.from(input('files').files || [])); input('files').value = '';};
el('drop').ondragover = e => {e.preventDefault(); if (!busy) el('drop').classList.add('over');};
el('drop').ondragleave = () => el('drop').classList.remove('over');
el('drop').ondrop = e => {e.preventDefault(); el('drop').classList.remove('over'); void add(e.dataTransfer?.files ?? []);};
window.addEventListener('dragover',e => e.preventDefault());
window.addEventListener('drop',e => e.preventDefault());
button('clear').onclick = () => {rows.length=0; downloadsReset(); bar.value=0; el('status').textContent='Ready.'; render();};
button('convert').onclick = run;
button('cancel').onclick = () => {cancelled=true; abort?.(); log('INFO','Cancelled by user.');};
select('mode').onchange = render;
select('duration').onchange = () => el('seconds-label').hidden = select('duration').value !== 'manual';
input('loop').onchange = () => el('loop-fields').hidden = !input('loop').checked;
button('clear-log').onclick = () => term.replaceChildren();
button('copy').onclick = async () => {
  try {await navigator.clipboard.writeText(term.textContent ?? '');}
  catch {const r = document.createRange(); r.selectNodeContents(term); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); log('INFO','Log selected; use the system copy command.');}
};
window.addEventListener('pagehide',e => {if (!e.persisted && resultUrl) URL.revokeObjectURL(resultUrl);});
log('INFO','Ready. All conversion runs locally.'); render();
