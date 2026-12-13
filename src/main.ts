import {downloadName, OutputPaths} from './archive';
import {conversionConsole} from './console';
import {copy, localize} from './i18n';
import {en, type Copy, type Label} from './locales/en';
import type {Metadata} from './metadata';
import {timing, TimingError, tracks, type Options, type TimingIssue} from './timing';
import type {Mode, Output, Reply, Request} from './protocol';
import type {ZipImport} from './zip-input';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => el<HTMLButtonElement>(id);
const input = (id: string) => el<HTMLInputElement>(id);
const select = (id: string) => el<HTMLSelectElement>(id);
const bar = el<HTMLProgressElement>('progress');
const percent = el('percent');
const status = el('status');
const term = el('console');
const consoleLog = conversionConsole(term,input('debug'));
const {log} = consoleLog;
const repo = import.meta.env.VITE_REPOSITORY_URL;
if (repo) el<HTMLAnchorElement>('repo').href = repo;
interface Row {
  file: File; source?: string; directory?: string; inputError?: string; meta?: Metadata;
  state: RowState; track?: number; element?: HTMLTableRowElement;
}
interface Download { url: string; name: string }
const rows: Row[] = [];
let busy = false, cancelled = false, abort: (() => void) | undefined;
let result: Download | undefined;
let failedArchives = 0, rejectedSongs = 0;
let nextAction: 'convert' | 'download' | undefined;
let validationIssue: TimingIssue | undefined;
let exportCount: number | undefined;
let paintStatus = () => { status.textContent = copy().ui.ready; };
const fileShare = .98; // Reserve the last 2% for ZIP creation and publication.
const phases = {
  convert:['convertFile','Converting'], loop:['analyzeLoop','Loop analysis'],
  encode:['encodeFile','Converting'], compress:['compressFile','Compressing']
} as const;
const rowLabels = {
  Pending:['pending'], Analyzing:['pending','inspecting'],
  Converting:['converting'], 'Loop analysis':['converting','loopAnalysis'],
  Compressing:['converting'], Done:['done'], 'Done with warnings':['warning','doneWithWarnings'],
  'Warning: includes likely silent PSG':['warning','silentWarning'], Failed:['failed'], Cancelled:['cancelled'],
} as const satisfies Record<string,readonly [Label,Label?]>;
type RowState = keyof typeof rowLabels;

function setProgress(fraction: number) {
  if (bar.value !== fraction) bar.value = fraction;
  const wholePercent = bar.value === 1 ? 100 : Math.min(99,Math.round(bar.value*100));
  const label = `${wholePercent}%`;
  if (percent.textContent !== label) percent.textContent = label;
}
function setStatus(message: (text: Copy) => string, tooltip = false) {
  paintStatus = () => {
    const label = message(copy());
    status.textContent = label;
    if (tooltip) status.title = label;
    else status.removeAttribute('title');
  };
  paintStatus();
}
function conversionStatus() {
  const phase = document.createElement('span');
  const fileLine = document.createElement('span');
  const filename = document.createElement('span');
  const details = document.createElement('span');
  fileLine.className = 'status-file';
  filename.className = 'status-name';
  details.className = 'status-details';
  fileLine.append(filename,details);
  status.replaceChildren(phase,fileLine);
  return (message: (text: Copy) => string, name = '', track?: number, seconds?: number) => {
    const time = seconds?.toFixed(2);
    paintStatus = () => {
      const text = copy();
      const label = message(text);
      const detail = track === undefined ? '' : text.trackProgress(track,time);
      if (phase.textContent !== label) phase.textContent = label;
      if (filename.textContent !== name) filename.textContent = name;
      if (details.textContent !== detail) details.textContent = detail;
      const title = name ? `${label}\n${name}${detail}` : label;
      if (status.title !== title) status.title = title;
    };
    paintStatus();
  };
}
function paintDownloadNote() {
  const note = el('download-note');
  note.hidden = exportCount === undefined;
  note.textContent = exportCount === undefined ? '' : copy().exported(exportCount);
}
function downloadsReset() {
  if (result) URL.revokeObjectURL(result.url);
  result = undefined;
  button('download').textContent = 'Download';
  exportCount = undefined;
  paintDownloadNote();
}
function resetSession() {
  rows.length = 0;
  failedArchives = rejectedSongs = 0;
  nextAction = undefined;
  downloadsReset();
  delete bar.dataset.result;
  setProgress(0);
  consoleLog.clear();
  setStatus(text => text.ui.ready);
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
function paintValidation() {
  const message = el('settings-error');
  const label = validationIssue === undefined ? '' : copy().validation[validationIssue];
  if (message.textContent !== label) message.textContent = label;
  message.hidden = !label;
}
function updateActions() {
  const convert = button('convert'), download = button('download');
  const {options,mode} = conversionSettings();
  let issue: TimingIssue | undefined;
  convert.disabled = busy || !rows.some(row => {
    const meta = row.meta;
    return meta && tracks(meta,trackMode(row,mode)).some(track => {
      try { timing(meta,track,options); return true; }
      catch (error) {
        if (error instanceof TimingError) issue ??= error.issue;
        return false;
      }
    });
  });
  validationIssue = !busy && convert.disabled ? issue : undefined;
  paintValidation();
  download.disabled = busy || !result;
  convert.classList.toggle('next-action',nextAction === 'convert' && !convert.disabled);
  download.classList.toggle('next-action',nextAction === 'download' && !download.disabled);
}
function paintSubsongDetails(row: Row) {
  const tr = row.element!, cell = tr.cells[1], m = row.meta;
  const info = tr.querySelector<HTMLElement>('.file-info')!;
  const choices = cell.querySelector('select'), text = copy();
  const defaultName = m?.names[m.defaultTrack-1];
  const description = m ? `${text.subsongDescription(m.count,m.defaultTrack)}${defaultName ? ' · '+defaultName : ''}` : '';
  const picked = choices?.selectedOptions[0]?.text;
  cell.title = description;
  choices?.setAttribute('aria-label',text.subsongFor(row.file.name));
  info.textContent = [row.source,description,picked ? text.selectedTrack(picked) : ''].filter(Boolean).join('\n');
}
function showSubsongs(row: Row) {
  const cell = row.element!.cells[1], m = row.meta;
  cell.textContent = m ? String(m.count) : '—';
  if (m && select('mode').value === 'pick') {
    const choices = document.createElement('select');
    for (let i=1; i<=m.count; i++) choices.add(new Option(`${i}${m.names[i-1] ? ' · '+m.names[i-1] : ''}`,String(i)));
    choices.value = String(row.track ?? m.defaultTrack); choices.disabled = busy;
    choices.onchange = () => {row.track = +choices.value; paintSubsongDetails(row); updateActions();};
    cell.replaceChildren(choices);
  }
  paintSubsongDetails(row);
}
function state(row: Row, value: RowState) {
  row.state = value;
  const cell = row.element!.cells[2];
  const [label,title] = rowLabels[value], {ui} = copy();
  cell.dataset.state = value;
  cell.title = ui[title ?? label];
  cell.textContent = ui[label];
}
function paintRemove(row: Row, remove: HTMLButtonElement) {
  const text = copy();
  remove.textContent = text.ui.remove;
  remove.setAttribute('aria-label',text.removeFile(row.file.name));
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
    name.textContent = row.file.name;
    summary.title = row.source ?? row.file.name;
    summary.append(name);
    const info = document.createElement('div'); info.className = 'file-info';
    details.append(summary,info); tr.insertCell().append(details);
    tr.insertCell(); showSubsongs(row);
    tr.insertCell(); state(row,row.state);
    const remove = document.createElement('button');
    paintRemove(row,remove); remove.disabled = busy;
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
  status.dataset.loadingFile = '';
  lock(true);
  const added: Row[] = [];
  let queuedBytes = 0;
  for (const file of selected) {
    if (cancelled) break;
    if (/\.zip$/i.test(file.name) || ['application/zip','application/x-zip-compressed'].includes(file.type)) {
      setStatus(text => text.openArchive(file.name),true);
      try {
        let imported: ZipImport | undefined;
        await job({kind:'unzip',file,queuedBytes},m => {
          if (m.kind === 'songs') imported = m.imported;
        });
        if (!imported) throw Error('No ZIP import result.');
        for (const song of imported.songs) {
          added.push({file:song.file,source:`${file.name} / ${song.path}`,directory:song.directory,state:'Pending'});
          queuedBytes += song.file.size;
        }
        if (imported.rejected) {
          rejectedSongs += imported.rejected;
          log('ERROR',`${file.name}: rejected ${imported.rejected} song(s) with unsafe ZIP paths or links (e.g. ${imported.example}).`);
        }
        log('INFO',`${file.name}: imported ${imported.songs.length} song(s) from ZIP.`,true);
      } catch(e) {
        if (!cancelled) { failedArchives++; log('ERROR',`${file.name}: ${errorText(e)}`); }
      }
    } else added.push({file,state:'Pending'});
  }
  for (const row of added) rows.push(row);
  render();
  for (const row of added) {
    if (cancelled) {row.state = 'Cancelled'; continue;}
    state(row,'Analyzing'); setStatus(text => text.inspectFile(row.file.name),true);
    try {
      await job({kind:'inspect',file:row.file}, m => {if (m.kind === 'meta') row.meta = m.meta;});
      showSubsongs(row); state(row,'Pending');
    } catch(e) {
      const reason = errorText(e);
      if (!cancelled) {row.inputError = reason; row.meta = undefined;}
      state(row,cancelled ? 'Cancelled' : 'Failed');
      log(cancelled ? 'INFO' : 'ERROR',`${row.source ?? row.file.name}: ${reason}`);
    }
  }
  delete status.dataset.loadingFile;
  if (cancelled) setStatus(text => text.ui.cancelledMessage);
  else if (failedArchives || rejectedSongs) {
    setStatus(text => `${zipInputSummary(text)} ${text.ui.seeConsole}`);
  } else setStatus(text => text.ui.ready);
  nextAction = 'convert';
  lock(false);
}
function zipInputSummary(text: Copy) {
  return text.zipInput(failedArchives,rejectedSongs);
}
function downloadZip(download: Download) {
  const link = document.createElement('a');
  link.href = download.url;
  link.download = download.name;
  link.click();
}
async function run() {
  if (busy || button('convert').disabled) return;
  const {options,mode} = conversionSettings();
  const outputs: Output[] = [], names = new OutputPaths();
  const folders = rows.map(row => names.folder(row.directory));
  const inputErrors = !!(failedArchives || rejectedSongs);
  let completed: Download | undefined;
  let totalBytes = 0, success = 0, warnings = 0, failed = 0;
  nextAction = undefined;
  delete bar.dataset.result;
  status.dataset.converting = '';
  rows.forEach(r => r.state = 'Pending'); downloadsReset(); setProgress(0); lock(true);
  const workingStatus = conversionStatus();
  log('INFO',`Converting ${rows.length} ${rows.length === 1 ? 'file' : 'files'}.`);
  try {
    for (const [i,row] of rows.entries()) {
      if (cancelled) {row.state = 'Cancelled'; continue;}
      if (row.inputError !== undefined) {
        state(row,'Failed'); failed++;
        log('ERROR',`${row.source ?? row.file.name}: ${row.inputError}`);
        setProgress(fileShare*(i+1)/rows.length);
        continue;
      }
      const position = `${i+1}/${rows.length}`;
      const selected = trackMode(row,mode);
      const firstTrack = selected === 'all' ? 1 : selected === 'default' ? row.meta?.defaultTrack : selected;
      workingStatus(text => text.convertFile(position),row.file.name,firstTrack,0);
      log('INFO',`${en.convertFile(position)} ${row.file.name}`,true);
      state(row,'Analyzing');
      let warns = false, likelySilent = false;
      const before = outputs.length;
      try {
        const failures = await job({kind:'convert',file:row.file,mode:selected,options},m => {
          if (m.kind === 'meta') {row.meta = m.meta; showSubsongs(row);}
          if (m.kind === 'progress') {
            const [action,rowState] = phases[m.phase];
            if (row.state !== rowState) state(row,rowState);
            setProgress(Math.max(bar.value,fileShare*(i+m.fraction)/rows.length));
            const time = m.seconds ?? (m.phase === 'loop' ? 0 : undefined);
            workingStatus(text => text[action](position),row.file.name,m.track,time);
          }
          if (m.kind === 'output') {
            if (totalBytes+m.output.bytes.length > 128*1024*1024) {
              if (m.warnings.length) log('WARN',`${m.output.name}: ${m.warnings.join(' ')}`);
              throw Error('Batch output exceeds 128 MiB.');
            }
            totalBytes += m.output.bytes.length;
            m.output.name = names.file(folders[i],m.output.name);
            outputs.push(m.output); warns ||= !!m.warnings.length;
            if (m.likelySilent) likelySilent = true;
            const duration = (m.samples/44100).toFixed(3);
            const label = `${m.output.name} (Duration: ${duration} s${m.loopNote ? `, ${m.loopNote}` : ''})`;
            if (m.warnings.length) log('WARN',`${label}: ${m.warnings.join(' ')}`);
            else log(' OK ',label);
          }
        });
        if (failures && outputs.length === before) {row.state = 'Failed'; failed++;}
        else if (warns || failures) {row.state = 'Done with warnings'; warnings++;}
        else {row.state = 'Done'; success++;}
      } catch(e) {
        row.state = cancelled ? 'Cancelled' : outputs.length > before ? 'Done with warnings' : 'Failed';
        if (!cancelled) {if (outputs.length > before) warnings++; else failed++; log('ERROR',`${row.source ?? row.file.name}: ${errorText(e)}`);}
      }
      if (likelySilent && !cancelled) row.state = 'Warning: includes likely silent PSG';
      state(row,row.state);
      if (!cancelled) setProgress(fileShare*(i+1)/rows.length);
    }
    if (!cancelled && outputs.length) {
      workingStatus(text => text.ui.zipCreating); log('INFO',`Packing ${outputs.length} output(s).`,true);
      let zipBytes: Uint8Array<ArrayBuffer> | undefined;
      await job({kind:'zip',files:outputs},m => {
        if (m.kind !== 'zip') return;
        zipBytes = m.bytes;
        setProgress(.99);
      },outputs.map(o => o.bytes.buffer));
      if (!cancelled) {
        if (!zipBytes) throw Error('No ZIP output.');
        const name = downloadName('zip');
        completed = result = {url:URL.createObjectURL(new Blob([zipBytes],{type:'application/zip'})),name};
        button('download').textContent = `Download ${name}`;
        log(' OK ',name);
        log('INFO',`ZIP: ${outputs.length} output(s), ${zipBytes.length} bytes.`,true);
      }
    }
    if (!cancelled) {
      const summary = (text: Copy) => text.results(success,warnings,failed) +
        (inputErrors ? ` ${zipInputSummary(text)}` : '');
      bar.dataset.result = failed || inputErrors ? 'failure' : warnings ? 'warning' : 'success';
      setProgress(1);
      setStatus(summary); log(undefined,summary(en));
      if (result) {
        nextAction = 'download';
        if (failed || warnings || inputErrors) {
          exportCount = outputs.length;
          paintDownloadNote();
        }
      }
    } else setStatus(text => text.ui.cancelledMessage);
  } catch(e) {
    downloadsReset();
    if (cancelled) setStatus(text => text.ui.cancelledMessage);
    else {
      const reason = errorText(e);
      setStatus(text => text.processingError(reason));
      bar.dataset.result = 'failure'; log('ERROR',reason);
    }
  }
  finally {
    delete status.dataset.converting;
    lock(false);
  }
  // The final color, summary and manual fallback are set before the one
  // automatic attempt. A rejected browser download must not discard the ZIP.
  if (completed && result === completed) {
    consoleLog.flush();
    downloadZip(completed);
  }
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
  if (!result || busy) return;
  downloadZip(result);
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
window.addEventListener('pagehide',e => {if (!e.persisted && result) URL.revokeObjectURL(result.url);});
localize(() => {
  paintStatus();
  paintValidation();
  paintDownloadNote();
  for (const row of rows) {
    paintSubsongDetails(row);
    state(row,row.state);
    paintRemove(row,row.element!.cells[3].querySelector('button')!);
  }
});
log('INFO','Ready.'); render();
