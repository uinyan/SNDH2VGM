import {downloadName, uniqueName} from './archive';
import {conversionConsole} from './console';
import type {Metadata} from './metadata';
import {timing, tracks, type Options} from './timing';
import type {Mode, Output, Reply, Request} from './protocol';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);
const bar = el<HTMLProgressElement>('progress');
const percent = el('percent');
const term = el('console');
const consoleLog = conversionConsole(term,input('debug'));
const {log} = consoleLog;
const repo = import.meta.env.VITE_REPOSITORY_URL;
if (repo) el<HTMLAnchorElement>('repo').href = repo;
interface Row { file: File; source?: string; meta?: Metadata; state: string; track?: number; element?: HTMLTableRowElement }
const rows: Row[] = [];
const savedNames = new Set<string>();
let busy = false, cancelled = false, abort: (() => void) | undefined;
let resultUrl: string | undefined;
let nextAction: 'convert' | 'download' | undefined;

function setProgress(fraction: number) {
  bar.value = fraction;
  const wholePercent = bar.value === 1 ? 100 : Math.min(99,Math.round(bar.value*100));
  percent.textContent = `${wholePercent}%`;
}
function downloadsReset() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = undefined;
  button('download').textContent = 'Download';
}
function resetSession() {
  rows.length = 0;
  nextAction = undefined;
  downloadsReset();
  delete bar.dataset.result;
  setProgress(0);
  consoleLog.clear();
  el('status').textContent = 'Ready.';
}
function conversionSettings() {
  const options: Options = {format:select('format').value as Options['format']};
  if (select('duration').value === 'manual') options.duration = input('seconds').valueAsNumber;
  options.autoLoop = select('loop').value === 'auto';
  if (select('loop').value === 'manual') options.loop = {start:input('start').valueAsNumber,
    end:input('end').value === '' && !input('end').validity.badInput ? undefined : input('end').valueAsNumber};
  return {options,mode:select('mode').value};
}
function trackMode(row: Row, mode: string): Mode {
  return mode === 'pick' ? row.track ?? row.meta?.defaultTrack ?? 1 : mode as Mode;
}
function updateActions() {
  const convert = button('convert'), download = button('download');
  const {options,mode} = conversionSettings();
  convert.disabled = busy || !rows.some(row => {
    const meta = row.meta;
    return meta && tracks(meta,trackMode(row,mode)).some(track => {
      try { timing(meta,track,options); return true; }
      catch { return false; }
    });
  });
  download.disabled = busy || !resultUrl;
  convert.classList.toggle('next-action',nextAction === 'convert' && !convert.disabled);
  download.classList.toggle('next-action',nextAction === 'download' && !download.disabled);
}
function showSubsongs(row: Row) {
  const tr = row.element!, cell = tr.cells[1], m = row.meta;
  const info = tr.querySelector<HTMLElement>('.file-info')!;
  const defaultName = m?.names[m.defaultTrack-1];
  const description = m ? `${m.count} ${m.count === 1 ? 'subsong' : 'subsongs'} · default ${m.defaultTrack}${defaultName ? ' · '+defaultName : ''}` : '';
  const showInfo = (selection = '') => {
    info.textContent = [row.source,description,selection].filter(Boolean).join('\n');
  };
  cell.title = description;
  cell.textContent = m ? String(m.count) : '—';
  showInfo();
  if (m && select('mode').value === 'pick') {
    const choices = document.createElement('select');
    choices.setAttribute('aria-label',`Subsong for ${row.file.name}`);
    for (let i=1; i<=m.count; i++) choices.add(new Option(`${i}${m.names[i-1] ? ' · '+m.names[i-1] : ''}`,String(i)));
    choices.value = String(row.track ?? m.defaultTrack); choices.disabled = busy;
    const selected = () => showInfo(`Selected: ${choices.selectedOptions[0].text}`);
    choices.onchange = () => {row.track = +choices.value; selected(); updateActions();};
    selected(); cell.replaceChildren(choices);
  }
}
function state(row: Row, value: string) {
  row.state = value;
  const cell = row.element!.cells[2];
  cell.title = cell.dataset.state = value;
  if (value === 'Done with warnings' || value.startsWith('Warning:')) cell.textContent = 'Warning';
  else if (value === 'Analyzing') cell.textContent = 'Pending';
  else if (value === 'Compressing' || value === 'Loop analysis') cell.textContent = 'Converting';
  else cell.textContent = value;
}
function render() {
  el('count').textContent = String(rows.length);
  el('empty').hidden = !!rows.length;
  const body = document.createDocumentFragment();
  for (const row of rows) {
    const details = document.createElement('details');
    details.open = !!row.element?.querySelector('details')?.open;
    const tr = row.element = document.createElement('tr');
    const summary = document.createElement('summary'), name = document.createElement('span');
    name.textContent = summary.title = row.file.name;
    summary.append(name);
    const info = document.createElement('div'); info.className = 'file-info';
    details.append(summary,info); tr.insertCell().append(details);
    tr.insertCell(); showSubsongs(row);
    tr.insertCell(); state(row,row.state);
    const remove = document.createElement('button');
    remove.textContent = 'Remove'; remove.disabled = busy;
    remove.setAttribute('aria-label',`Remove ${row.file.name}`);
    remove.onclick = () => {
      const index = rows.indexOf(row);
      const focused = document.activeElement === remove;
      rows.splice(index,1); render();
      if (focused) {
        const next = el('rows').children[Math.min(index,rows.length-1)]?.querySelector('button');
        (next ?? button('drop')).focus();
      }
    };
    tr.insertCell().append(remove); body.append(tr);
  }
  el('rows').replaceChildren(body);
  for (const id of ['format','mode','duration','seconds','loop','start','end','drop'])
    (el(id) as HTMLInputElement).disabled = busy;
  input('files').disabled = busy;
  updateActions();
  button('clear').disabled = busy || !rows.length;
  button('cancel').hidden = !busy;
}
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

// Terminate the *actual* Wasm instance on cancellation, timeout or crash.
function job(req: Request, receive: (m: Reply) => void, transfer: Transferable[] = []) {
  return new Promise<number>((resolve,reject) => {
    const worker = new Worker(new URL('./worker.ts',import.meta.url),{type:'module'});
    let timer: ReturnType<typeof setTimeout>;
    let finished = false;
    const deadline = setTimeout(() => finish(Error('Worker exceeded 10 minute job limit.')),600_000);
    function finish(error?: Error,n = 0) {
      if (finished) return;
      finished = true;
      clearTimeout(timer); clearTimeout(deadline);
      worker.onmessage = worker.onmessageerror = worker.onerror = null;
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
      if (finished) return;
      refresh();
      if (m.kind === 'error') finish(Error(m.text));
      else if (m.kind === 'end') finish(undefined,m.failures);
      else {
        try { if (m.kind === 'log') log(m.level,m.text,m.verbose); else receive(m); }
        catch(e) { finish(Error(errorText(e))); }
      }
    };
    refresh();
    try { worker.postMessage(req,transfer); } catch(e) {finish(Error(errorText(e)));}
  });
}
function lock(value: boolean) {busy = value; if (value) cancelled = false; render();}
async function load(files: Iterable<File>) {
  if (busy) return;
  const selected = Array.from(files);
  if (!selected.length) return;
  resetSession();
  lock(true);
  const added: Row[] = [];
  let zipErrors = 0;
  let queuedBytes = 0;
  for (const file of selected) {
    if (cancelled) break;
    if (/\.zip$/i.test(file.name) || ['application/zip','application/x-zip-compressed'].includes(file.type)) {
      el('status').textContent = `Opening ${file.name}`;
      try {
        await job({kind:'unzip',file,queuedBytes},m => {
          if (m.kind !== 'songs') return;
          for (const song of m.files) {
            added.push({file:song.file,source:`${file.name} / ${song.path}`,state:'Pending'});
            queuedBytes += song.file.size;
          }
          log('INFO',`${file.name}: imported ${m.files.length} song(s) from ZIP.`,true);
        });
      } catch(e) {
        if (!cancelled) { zipErrors++; log('ERROR',`${file.name}: ${errorText(e)}`); }
      }
    } else added.push({file,state:'Pending'});
  }
  for (const row of added) rows.push(row);
  render();
  for (const row of added) {
    if (cancelled) {row.state = 'Cancelled'; continue;}
    state(row,'Analyzing'); el('status').textContent = `Analyzing ${row.file.name}`;
    try {
      await job({kind:'inspect',file:row.file}, m => {if (m.kind === 'meta') row.meta = m.meta;});
      showSubsongs(row); state(row,'Pending');
    } catch(e) {state(row,cancelled ? 'Cancelled' : 'Failed'); log(cancelled ? 'INFO':'ERROR',`${row.file.name}: ${errorText(e)}`);}
  }
  el('status').textContent = cancelled ? 'Cancelled.' : zipErrors ? `Failed to import ${zipErrors} ZIP(s). See console.` : 'Ready.';
  nextAction = 'convert';
  lock(false);
}
async function run() {
  if (busy || button('convert').disabled) return;
  const {options,mode} = conversionSettings();
  const outputs: Output[] = [], used = new Set<string>();
  let totalBytes = 0, success = 0, warnings = 0, failed = 0;
  nextAction = undefined;
  delete bar.dataset.result;
  rows.forEach(r => r.state = 'Pending'); downloadsReset(); setProgress(0); lock(true);
  log('INFO',`Converting ${rows.length} ${rows.length === 1 ? 'file' : 'files'}.`);
  try {
    for (const [i,row] of rows.entries()) {
      if (cancelled) {row.state = 'Cancelled'; continue;}
      const prefix = `Processing file ${i+1}/${rows.length}: ${row.file.name}`;
      el('status').textContent = prefix; log('INFO',prefix,true);
      state(row,'Analyzing');
      let warns = false, likelySilent = false;
      const before = outputs.length;
      try {
        const failures = await job({kind:'convert',file:row.file,mode:trackMode(row,mode),options},m => {
          if (m.kind === 'meta') {row.meta = m.meta; showSubsongs(row);}
          if (m.kind === 'state') state(row,m.state);
          if (m.kind === 'progress') {
            if (m.phase) {
              bar.removeAttribute('value'); percent.textContent='…'; state(row,m.phase);
            } else setProgress((i+m.fraction)/rows.length);
            el('status').textContent = `${prefix} · subsong ${m.track} · ${m.phase ? m.phase+' · ' : ''}${m.seconds.toFixed(2)} s`;
          }
          if (m.kind === 'output') {
            if (totalBytes+m.output.bytes.length > 128*1024*1024) {
              if (m.warnings.length) log('WARN',`${m.output.name}: ${m.warnings.join(' ')}`);
              throw Error('Batch output exceeds 128 MiB.');
            }
            totalBytes += m.output.bytes.length;
            m.output.name = uniqueName(m.output.name,used); outputs.push(m.output); warns ||= !!m.warnings.length;
            if (m.likelySilent) likelySilent = true;
            const label = m.output.name + (m.loopNote ? ` (${m.loopNote})` : '');
            if (m.warnings.length) log('WARN',`${label}: ${m.warnings.join(' ')}`);
            else log(' OK ',label);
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
      state(row,row.state);
      if (!cancelled) setProgress((i+1)/rows.length);
    }
    if (!cancelled && outputs.length) {
      el('status').textContent = 'Creating ZIP…'; log('INFO',`Packing ${outputs.length} output(s).`,true);
      await job({kind:'zip',files:outputs},m => {
        if (m.kind !== 'zip') return;
        resultUrl = URL.createObjectURL(new Blob([m.bytes],{type:'application/zip'}));
        const name = downloadName('zip');
        button('download').textContent = `Download ${name}`;
        log(' OK ',name);
        log('INFO',`ZIP: ${outputs.length} output(s), ${m.bytes.length} bytes.`,true);
      },outputs.map(o => o.bytes.buffer));
    }
    if (!cancelled) {
      const summary = `Files : ${success} done, ${warnings} warnings, ${failed} failed.`;
      bar.dataset.result = failed ? 'failure' : warnings ? 'warning' : 'success';
      el('status').textContent = summary; log(undefined,summary);
      if (resultUrl) nextAction = 'download';
    } else el('status').textContent = 'Cancelled.';
  } catch(e) {
    downloadsReset();
    el('status').textContent = cancelled ? 'Cancelled.' : errorText(e);
    if (!cancelled) { bar.dataset.result = 'failure'; log('ERROR',errorText(e)); }
  }
  finally { if (!bar.hasAttribute('value')) setProgress((success+warnings+failed)/rows.length); lock(false); }
}
button('drop').onclick = () => input('files').click();
input('files').onchange = () => {void load(input('files').files ?? []); input('files').value = '';};
el('drop').ondragover = e => {e.preventDefault(); if (!busy) el('drop').classList.add('over');};
el('drop').ondragleave = () => el('drop').classList.remove('over');
el('drop').ondrop = e => {e.preventDefault(); el('drop').classList.remove('over'); void load(e.dataTransfer?.files ?? []);};
window.addEventListener('dragover',e => e.preventDefault());
window.addEventListener('drop',e => e.preventDefault());
button('clear').onclick = () => { resetSession(); render(); };
button('convert').onclick = run;
button('download').onclick = () => {
  if (!resultUrl || busy) return;
  const link = document.createElement('a');
  link.href = resultUrl;
  link.download = uniqueName(downloadName('zip'),savedNames);
  link.click();
  button('download').textContent = `Download ${link.download}`;
  nextAction = undefined;
  updateActions();
};
button('cancel').onclick = () => {cancelled=true; abort?.(); log('INFO','Cancelled by user.');};
select('mode').onchange = render;
select('duration').onchange = () => {
  el('seconds-label').hidden = select('duration').value !== 'manual';
  updateActions();
};
select('loop').onchange = () => {
  const mode=select('loop').value;
  el('loop-fields').hidden=mode!=='manual';
  el('loop-hint').hidden=mode!=='auto';
  el('manual-loop-hint').hidden=mode!=='manual';
  updateActions();
};
for (const id of ['seconds','start','end']) input(id).oninput = updateActions;
button('clear-log').onclick = consoleLog.clear;
button('copy').onclick = async () => {
  try {await navigator.clipboard.writeText(consoleLog.text());}
  catch {const r = document.createRange(); r.selectNodeContents(term); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); log('INFO','Log selected; use the system copy command.');}
};
window.addEventListener('pagehide',e => {if (!e.persisted && resultUrl) URL.revokeObjectURL(resultUrl);});
log('INFO','Ready.'); render();
