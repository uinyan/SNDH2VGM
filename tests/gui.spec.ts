import {test, expect, type Download, type Page, type TestInfo} from '@playwright/test';
import fs from 'node:fs/promises';
import {gunzipSync,unzipSync,zipSync} from 'fflate';
import {fixture, packLiteral} from './fixture';
import {parse} from './parse';
const file = (name:string,bytes = fixture()) => ({name,mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
async function ready(p:Page) {await expect(p.locator('#convert')).toBeEnabled();}
async function saved(download:Download) {
  return {name:download.suggestedFilename(),bytes:await fs.readFile((await download.path())!)};
}
async function convert(p:Page) {
  const [download] = await Promise.all([p.waitForEvent('download'),p.locator('#convert').click()]);
  return saved(download);
}
async function redownload(p:Page) {
  const [download] = await Promise.all([p.waitForEvent('download'),p.locator('#download').click()]);
  return saved(download);
}
function durations(log:string, entries:Record<string,Uint8Array>) {
  for (const [name,bytes] of Object.entries(entries)) {
    const {t}=parse(bytes,false);
    expect(log).toContain(`${name} (Duration: ${(t/44100).toFixed(3)} s`);
  }
}
interface Attempts {
  block: boolean;
  clicks: {name:string; url:string; color?:string; percent:string; enabled:boolean}[];
}
const attempts = (p:Page) => p.evaluate(()=>(window as unknown as {zipAttempts:Attempts}).zipAttempts.clicks);
interface ProgressSample {value:number; status:string; color?:string}
async function watchProgress(p:Page) {
  await p.evaluate(()=>{
    const bar=document.querySelector<HTMLProgressElement>('#progress')!, status=document.querySelector('#status')!;
    const history:ProgressSample[]=[];
    Object.assign(window,{progressHistory:history});
    const observer=new MutationObserver(()=>history.push({value:bar.hasAttribute('value') ? bar.value : -1,
      status:status.textContent!,color:bar.dataset.result}));
    observer.observe(bar,{attributes:true,attributeFilter:['value','data-result']});
    observer.observe(status,{childList:true,subtree:true});
  });
}
const progressHistory = (p:Page) => p.evaluate(()=>(window as unknown as {progressHistory:ProgressSample[]}).progressHistory);
function monotonic(history:ProgressSample[]) {
  expect(history.length).toBeGreaterThan(0);
  expect(history[0].value).toBeGreaterThanOrEqual(0);
  expect(history.find((x,i)=>i>0 && x.value<history[i-1].value)).toBeUndefined();
}
async function dropFiles(p:Page, files:ReturnType<typeof file>[]) {
  await p.evaluate(files => {
    const dataTransfer = new DataTransfer();
    for (const {name,buffer} of files)
      dataTransfer.items.add(new File([Uint8Array.from(buffer)],name));
    document.querySelector('#drop')!.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer}));
  },files.map(({name,buffer})=>({name,buffer:[...buffer]})));
}
async function screenshot(p:Page, testInfo:TestInfo, name:string) {
  if (!process.env.CI && testInfo.project.name === 'chromium')
    await p.screenshot({path:testInfo.outputPath(`${name}.png`),fullPage:true});
}
const emptySlot = [209,219,227,255];
const activeSlot = [129,178,214,255];
async function meterBlocks(p:Page) {
  const image = await p.locator('.meter').screenshot();
  return p.evaluate(async (base64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${base64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width=img.width; canvas.height=img.height;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(img,0,0);
    return Array.from({length:16},(_,i) =>
      Array.from(ctx.getImageData(Math.floor(2+(i+.5)*(img.width-4)/16),Math.floor(img.height/2),1,1).data));
  },image.toString('base64'));
}
async function meter(p:Page, state:'success'|'warning'|'failure', color:number[]) {
  await expect(p.locator('#percent')).toHaveText('100%');
  await expect(p.locator('#progress')).toHaveAttribute('data-result',state);
  expect(await meterBlocks(p)).toEqual(Array(16).fill([...color,255]));
}
async function emptyMeter(p:Page) {
  await expect(p.locator('#percent')).toHaveText('0%');
  await expect(p.locator('#progress')).toHaveAttribute('value','0');
  await expect(p.locator('#progress')).not.toHaveAttribute('data-result',/./);
  expect(await meterBlocks(p)).toEqual(Array(16).fill(emptySlot));
}
test.beforeEach(async ({page})=>{
  if (process.env.CI) {
    page.on('crash',()=>console.error('Browser page crashed.'));
    page.on('pageerror',error=>console.error(`Uncaught browser error: ${error.message}`));
    page.on('console',message=>{
      if (message.type() === 'error') console.error(`Browser console error: ${message.text()}`);
    });
    page.on('requestfailed',request=>{
      const {pathname} = new URL(request.url());
      console.error(`Browser request failed: ${request.method()} ${pathname}: ${request.failure()?.errorText}`);
    });
  }
  await page.goto('./');
  await page.evaluate(()=>{
    const zipAttempts:Attempts={block:false,clicks:[]};
    Object.assign(window,{zipAttempts});
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function() {
      if (this.download && this.href.startsWith('blob:')) {
        zipAttempts.clicks.push({name:this.download,url:this.href,
          color:document.querySelector<HTMLProgressElement>('#progress')!.dataset.result,
          percent:document.querySelector('#percent')!.textContent!,
          enabled:!document.querySelector<HTMLButtonElement>('#download')!.disabled});
        if (zipAttempts.block) {zipAttempts.block=false; return;}
      }
      click.call(this);
    };
  });
});
test('concise workbench copy, footer links and matching source at desktop and 320 px',async ({page:p},testInfo)=>{
  await p.setViewportSize({width:1220,height:920});
  const heading=p.getByRole('heading',{name:/^source files$/i});
  const note=p.locator('.source-heading .source-note');
  const hint=p.locator('#loop-hint'), manualHint=p.locator('#manual-loop-hint');
  const footer=p.locator('footer'), footerLine=footer.locator('p');
  await expect(heading).toBeVisible();
  await expect(note).toHaveText('(Local only, no uploads)');
  await expect(note).toHaveCSS('font-weight','400');
  await expect(note).toHaveCSS('font-size','12px');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('Falls back to no loop if undetected.');
  await expect(hint).toHaveCSS('font-size','12px');
  await expect(p.locator('#console')).toHaveText('[INFO] Ready.');
  await expect(footerLine).toHaveText('SNDH2VGM v0.2.2 · GPL-2.0-only · Powered by PSG play and fflate · Credits · @ui_nyan');
  for (const [name,href] of Object.entries({
    'GPL-2.0-only':'./notices/LICENSE','PSG play':'https://github.com/frno7/psgplay',
    Credits:'./notices/THIRD_PARTY_LICENSES.md','@ui_nyan':'https://x.com/ui_nyan'
  })) await expect(footer.getByRole('link',{name,exact:true})).toHaveAttribute('href',href);
  await expect(p.getByRole('link',{name:'GitHub ↗'})).toBeVisible();
  await expect(p.locator('a[href$="source.tar.gz"]')).toHaveCount(0);
  for (const line of [hint,footerLine])
    expect(await line.evaluate(el=>el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBe(true);

  await p.locator('#loop').selectOption('none');
  await expect(hint).toBeHidden(); await expect(manualHint).toBeHidden();
  await p.locator('#loop').selectOption('manual');
  await expect(hint).toBeHidden();
  await expect(manualHint).toHaveText('Loop times are in seconds from initialization. An empty end uses the track end.');
  await expect(manualHint).toBeVisible();
  await p.locator('#loop').selectOption('auto');
  await expect(hint).toBeVisible(); await expect(manualHint).toBeHidden();
  const archive=await p.request.get('./source.tar.gz');
  expect(archive.ok()).toBe(true);
  const body=await archive.body();
  // Vite Preview serves .gz with Content-Encoding: gzip, which the client decodes.
  const tar=body.readUInt16BE(0)===0x1f8b ? Buffer.from(gunzipSync(body)) : body;
  expect(tar.toString('ascii',257,262)).toBe('ustar');
  await p.locator('#loop').blur();
  await screenshot(p,testInfo,'copy-desktop');
  await p.setViewportSize({width:320,height:700});
  await expect(note).toBeVisible();
  expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual(await heading.evaluate(el=>el.getBoundingClientRect().bottom));
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await screenshot(p,testInfo,'copy-320');
});
test('single, manual loop, selected track, rerun as VGM and clear',async ({page:p})=>{
  const opening=p.waitForEvent('filechooser'); await p.locator('#drop').click();
  await (await opening).setFiles(file('日本語 Tone.sndh')); await ready(p);
  await p.locator('#mode').selectOption('pick'); await p.locator('td select').selectOption('1');
  await p.locator('#duration').selectOption('manual'); await p.locator('#seconds').fill('1');
  await expect(p.locator('#loop')).toHaveValue('auto');
  await p.locator('#loop').selectOption('none'); await expect(p.locator('#start')).toBeHidden();
  await p.locator('#loop').selectOption('manual'); await expect(p.locator('#start')).toBeVisible();
  await p.locator('#start').fill('0.2'); await p.locator('#end').fill('0.8');
  for(const format of ['vgz','vgm']){
    await p.locator('#format').selectOption(format);
    await watchProgress(p);
    const r=await convert(p); expect(r.name).toMatch(/^S2V_\d{14}(?:[ _]\(\d+\))?\.zip$/);
    const outputs=unzipSync(r.bytes), name=`日本語 Tone.${format}`;
    expect(Object.keys(outputs)).toEqual([name]);
    expect(r.bytes.readUInt16LE(8)).toBe(format==='vgz' ? 0 : 8);
    const d=parse(outputs[name]); expect(d.loopTime).toBe(8820); expect(d.t).toBe(35280);
    expect(d.tags[0]).toContain('First'); expect(d.tags[9]).toBe('SNDH2VGM v0.2.2');
    durations(await p.locator('#console').innerText(),outputs);
    const history=await progressHistory(p);
    monotonic(history);
    expect(history.some(x=>x.status.startsWith('Analyzing loop'))).toBe(false);
  }
  await p.locator('#clear').click(); await expect(p.locator('#empty')).toBeVisible();
  await p.locator('#clear-log').click(); await expect(p.locator('#console')).toBeEmpty();
});
test('mixed drop, remove, all subsongs, duplicate names, partial failure, both ZIP modes',async ({page:p},testInfo)=>{
  await dropFiles(p,[
    file('Collection.ZIP',zipSync({'Set/First.sndh':packLiteral(fixture({timer:true,dma:true})),'notes.txt':Uint8Array.of(1)})),
    file('bad.sndh',Buffer.from('not a song')),file('First.sndh'),file('Remove.snd')
  ]);
  await ready(p);
  await p.getByRole('button',{name:'Remove Remove.snd',exact:true}).click();
  await expect(p.locator('#rows tr')).toHaveCount(3);
  await p.locator('#mode').selectOption('all');
  for(const format of ['vgz','vgm']) {
    await p.locator('#format').selectOption(format);
    const r=await convert(p); expect(r.name).toMatch(/^S2V_\d{14}(?:[ _]\(\d+\))?\.zip$/);
    const files=unzipSync(r.bytes); expect(Object.keys(files).sort()).toEqual(
      ['Set/First_01','First_01','Set/First_02','First_02'].map(n=>`${n}.${format}`).sort());
    for(const bytes of Object.values(files)) parse(bytes);
    durations(await p.locator('#console').innerText(),files);
    await expect(p.locator('#status')).toHaveText('Files : 1 done, 1 warnings, 1 failed.');
    await expect(p.locator('#console')).toContainText('STE DMA audio detected.');
    await expect(p.locator('#console')).toContainText('[FAIL] bad.sndh:');
    await meter(p,'failure',[227,129,127]);
    await expect(p.locator('#rows td[data-state]')).toHaveText(['Warning','Failed','Done']);
    await expect(p.locator('#download-note')).toHaveText('4 files exported. Check console for details.');
    if (format==='vgz') await screenshot(p,testInfo,'failed-and-warned');
    await p.locator('#debug').check();
    await expect(p.locator('#console')).toContainText('STE DMA audio detected.');
    await expect(p.locator('#console')).toContainText('[FAIL] bad.sndh:');
    await p.locator('#debug').uncheck();
  }
  await p.setViewportSize({width:320,height:700});
  const statuses=p.locator('#rows td[data-state]');
  await expect(statuses).toHaveText(['Warning','Failed','Done']);
  expect(await statuses.evaluateAll(cells=>cells.every(cell=>cell.scrollWidth<=cell.clientWidth))).toBe(true);
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  const buttonBox=await p.locator('#download').boundingBox(), noteBox=await p.locator('#download-note').boundingBox();
  expect(buttonBox!.y+buttonBox!.height).toBeLessThan(noteBox!.y);
  await screenshot(p,testInfo,'mobile-status');
});
test('picker imports ZIP folders, reports unusable ZIPs and keeps the completion timestamp', async ({page:p})=>{
  await p.clock.setFixedTime(new Date('2026-01-02T03:04:05.006Z'));
  const packed=zipSync({'A/Tone.SND':fixture(),'B/Tone.sndh':packLiteral(fixture())});
  const broken=Buffer.from(zipSync({'Good.snd':fixture(),'Damaged.snd':[fixture({timer:true}),{level:0}]}));
  const payload=broken.indexOf(fixture({timer:true}));
  expect(payload).toBeGreaterThan(0);
  broken[payload] ^= 1;
  await p.locator('#files').setInputFiles([file('empty.zip',zipSync({})),file('broken.zip',broken),
    file('Tunes.zip',packed),file('Loose.sndh')]);
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(3);
  await expect(p.locator('#status')).toContainText('ZIP input: 2 failed archive(s), 0 rejected song(s).');
  await expect(p.locator('#console')).toContainText('empty.zip: ZIP contains no');
  await expect(p.locator('#console')).toContainText('[FAIL] broken.zip:');
  const row = p.locator('#rows tr').first();
  await row.locator('summary').focus(); await p.keyboard.press('Enter');
  await expect(row.locator('.file-info')).toContainText('Tunes.zip / A/Tone.SND');
  await expect(row.locator('.file-info')).toContainText('default 2 · Second');
  const first=await convert(p);
  await expect(p.locator('#download')).toHaveClass(/next-action/);
  const [automatic]=await attempts(p);
  expect(automatic).toMatchObject({name:/^S2V_\d{14}\.zip$/,color:'failure',percent:'100%',enabled:true});
  expect(first.name).toBe(automatic.name);
  await expect(p.locator('#status')).toHaveText('Files : 3 done, 0 warnings, 0 failed. ZIP input: 2 failed archive(s), 0 rejected song(s).');
  await expect(p.locator('#download-note')).toHaveText('3 files exported. Check console for details.');
  await expect(p.locator('#console')).toContainText(`[ OK ] ${automatic.name}`);
  await p.clock.setFixedTime(new Date('2026-01-02T03:04:08.900Z'));
  for (let i=0;i<2;i++) expect((await redownload(p)).bytes).toEqual(first.bytes);
  await expect(p.locator('#download')).not.toHaveClass(/next-action/);
  await expect(p.locator('#download')).toHaveText(`Download ${automatic.name}`);
  expect(await attempts(p)).toEqual([automatic,automatic,automatic]);
  const entries=unzipSync(first.bytes);
  expect(Object.keys(entries).sort()).toEqual(['A/Tone.vgz','B/Tone.vgz','Loose.vgz']);
  expect(entries['A/Tone.vgz']).toEqual(entries['B/Tone.vgz']);
  expect(parse(entries['A/Tone.vgz']).count).toBeGreaterThan(0);
  await p.locator('#debug').check();
  await p.locator('#format').selectOption('vgm');
  expect(await attempts(p)).toHaveLength(3);
  await convert(p);
  const clicks=await attempts(p);
  expect(clicks).toHaveLength(4);
  expect(clicks[3].name).not.toBe(automatic.name);
  await expect(p.locator('#download')).toHaveText(`Download ${clicks[3].name}`);
});
test('reject a new drop while busy, cancel the worker and convert again',async ({page:p},testInfo)=>{
  await p.locator('#files').setInputFiles(file('Busy.sndh',fixture({timer:true}))); await ready(p);
  await p.locator('#duration').selectOption('manual'); await p.locator('#seconds').fill('1800');
  await p.locator('#convert').click(); await expect(p.locator('#rows')).toContainText('Converting');
  await expect(p.locator('#download')).toBeDisabled();
  await expect(p.locator('#drop')).toBeDisabled();
  await expect(p.locator('#files')).toBeDisabled();
  await expect(p.locator('#convert')).not.toHaveClass(/next-action/);
  await expect(p.locator('#progress')).not.toHaveAttribute('data-result',/./);
  expect(await p.locator('#progress').evaluate(el=>getComputedStyle(el).accentColor)).toBe('rgb(129, 178, 214)');
  await dropFiles(p,[file('Ignored.sndh')]);
  await expect(p.locator('#rows')).toContainText('Busy.sndh');
  await expect(p.locator('#rows')).not.toContainText('Ignored.sndh');
  await p.waitForFunction(()=>{
    const progress=document.querySelector<HTMLProgressElement>('#progress')!;
    return progress.position>=0.15 && progress.position<=0.8;
  });
  const blocks=await meterBlocks(p);
  expect(blocks[0]).toEqual(activeSlot);
  expect(blocks[15]).toEqual(emptySlot);
  await screenshot(p,testInfo,'converting');
  await p.locator('#cancel').click(); await expect(p.locator('#rows')).toContainText('Cancelled');
  await expect(p.locator('#download')).toBeDisabled();
  expect(await attempts(p)).toHaveLength(0);
  await p.locator('#seconds').fill('0.2');
  const busy=unzipSync((await convert(p)).bytes);
  expect(parse(busy['Busy.vgz']).t).toBe(8820);
  durations(await p.locator('#console').innerText(),busy);
  await dropFiles(p,[file('Next.sndh')]); await ready(p);
  expect(Object.keys(unzipSync((await convert(p)).bytes))).toEqual(['Next.vgz']);
  await expect(p.locator('#console')).not.toContainText('Busy.sndh');
});
test('DMA without active PSG is explicitly marked and still downloadable',async ({page:p},testInfo)=>{
  await p.locator('#files').setInputFiles(file('DMA.sndh',fixture({dma:true,silent:true})));
  await ready(p); const archive=await convert(p);
  await expect(p.locator('#download')).toHaveClass(/next-action/);
  await expect(p.locator('#status')).toHaveText('Files : 0 done, 1 warnings, 0 failed.');
  await meter(p,'warning',[227,197,113]);
  await screenshot(p,testInfo,'warning');
  const entries=unzipSync(archive.bytes);
  expect(parse(entries['DMA.vgz']).count).toBeGreaterThan(0);
  durations(await p.locator('#console').innerText(),entries);
  await expect(p.locator('#download-note')).toHaveText('1 file exported. Check console for details.');
  expect(await attempts(p)).toMatchObject([{color:'warning',enabled:true,percent:'100%'}]);
  const state=p.locator('#rows td[data-state]');
  await expect(state).toHaveText('Warning');
  await expect(state).toHaveAttribute('title','Warning: includes likely silent PSG');
  await expect(p.locator('#console')).toContainText('[WARN] DMA.vgz');
  await expect(p.locator('#console')).toContainText('exported PSG may be silent.');
});
test('cancel in loop analysis; retry with verified and probe-fault subsongs from ZIP',async ({page:p})=>{
  const entries={
    'A/Melody.sndh':fixture({melody:true,frames:256}),
    'B/Stops.sndh':fixture({melody:true,frames:256,faultAt:280})
  };
  await p.locator('#files').setInputFiles(file('test.zip',zipSync(entries))); await ready(p);
  await p.locator('#mode').selectOption('all');
  const readyHeight = (await p.locator('.statusbar').boundingBox())!.height;
  // Observe the real worker's first analysis message; no race with the
  // very short synthetic song finishing before the next Playwright action.
  await p.evaluate(()=>{
    const status=document.querySelector('#status')!;
    const observer=new MutationObserver(()=>{
      if (!status.textContent?.startsWith('Analyzing loop')) return;
      observer.disconnect();
      status.setAttribute('data-analysis-percent',document.querySelector('#percent')!.textContent || '');
      (document.querySelector('#cancel') as HTMLButtonElement).click();
    });
    observer.observe(status,{childList:true,subtree:true});
  });
  await p.locator('#convert').click();
  await expect(p.locator('#status')).toHaveText('Cancelled.');
  expect((await p.locator('.statusbar').boundingBox())!.height).toBe(readyHeight);
  await expect(p.locator('#status')).toHaveAttribute('data-analysis-percent',/^[1-9]\d?%$/);
  await expect(p.locator('#download')).toBeDisabled();
  expect(await attempts(p)).toHaveLength(0);
  await watchProgress(p);
  const archive=await convert(p);
  expect(archive.name).toMatch(/^S2V_\d{14}\.zip$/);
  const outputs=unzipSync(archive.bytes);
  expect(Object.keys(outputs)).toHaveLength(4);
  for (const [name,bytes] of Object.entries(outputs)) {
    expect(parse(bytes).loopTime).toBe(name.startsWith('A/Melody') ? 300 : -1);
  }
  durations(await p.locator('#console').innerText(),outputs);
  await expect(p.locator('#console')).toContainText('[ OK ] A/Melody_01.vgz (Duration: 5.127 s, loop:');
  await expect(p.locator('#console')).toContainText(/B\/Stops_02\.vgz \(Duration: [\d.]+ s, no loop detected\)/);
  await expect(p.locator('#console')).not.toContainText('probe stopped:');
  await p.locator('#debug').check();
  await expect(p.locator('#console')).toContainText('probe stopped: Unhandled Atari exception');
  await expect(p.locator('#console')).not.toContainText('[INFO] Rendering');
  await expect(p.locator('#percent')).toHaveText('100%');
  const history=await progressHistory(p);
  monotonic(history);
  expect(history.filter(x=>x.status.startsWith('Analyzing loop')).every(x=>x.value>0)).toBe(true);
  expect(history.some(x=>x.status.includes('subsong 2') && x.value>0)).toBe(true);
  expect(history.some(x=>x.status==='Creating ZIP…' && x.value>=.98 && x.value<1 && !x.color)).toBe(true);
  expect(history.find(x=>x.value===1)?.color).toBe('success');
  await p.locator('#loop').selectOption('none');
  await p.locator('#clear-log').click();
  const ordinary=unzipSync((await convert(p)).bytes);
  for (const [name,bytes] of Object.entries(ordinary)) {
    expect(parse(bytes).loopTime).toBe(-1);
    if (name.startsWith('B/Stops')) expect(bytes).toEqual(outputs[name]);
  }
  await expect(p.locator('#console')).not.toContainText('Detecting PSG loop');
  await p.setViewportSize({width:320,height:700});
  await p.locator('#loop').selectOption('manual');
  await expect(p.locator('#end')).toBeVisible();
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});
test('invalid loop fails only the short track, leaving one entry in the ZIP',async ({page:p})=>{
  await p.locator('#files').setInputFiles([file('Short.sndh'),file('Long.sndh',fixture({frames:100}))]);
  await ready(p);
  await p.locator('#loop').selectOption('manual'); await p.locator('#end').fill('0.6');
  await watchProgress(p);
  const r=await convert(p);
  expect(r.name).toMatch(/^S2V_\d{14}\.zip$/);
  const entries=unzipSync(r.bytes);
  expect(Object.keys(entries)).toEqual(['Long.vgz']); expect(parse(entries['Long.vgz']).t).toBe(26460);
  await expect(p.locator('#status')).toHaveText('Files : 1 done, 0 warnings, 1 failed.');
  await meter(p,'failure',[227,129,127]);
  monotonic(await progressHistory(p));
  expect(await attempts(p)).toMatchObject([{color:'failure',enabled:true,percent:'100%'}]);
  await expect(p.locator('#console')).toContainText('beyond the actual FRMS');
});
test('new selections replace the session once, preserve settings and revoke the old ZIP',async ({page:p},testInfo)=>{
  await p.setViewportSize({width:1220,height:920});
  await expect(p.locator('#convert')).toBeDisabled();
  await expect(p.locator('#download')).toBeDisabled();
  await expect(p.locator('.next-action')).toHaveCount(0);
  expect(await p.evaluate(()=>({
    desktop:getComputedStyle(document.documentElement).backgroundImage,
    panel:getComputedStyle(document.querySelector('section')!).backgroundImage
  }))).toEqual({desktop:expect.stringContaining("width='4' height='4'"),panel:'none'});
  await p.evaluate(()=>{
    const created: string[] = [], revoked: string[] = [];
    Object.assign(window,{zipUrls:{created,revoked}});
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = blob => {const url=create(blob); created.push(url); return url;};
    URL.revokeObjectURL = url => {revoked.push(url); revoke(url);};
  });
  await p.locator('#files').setInputFiles(file('First melody.sndh',fixture({melody:true,frames:256})));
  await ready(p);
  await expect(p.locator('#convert.next-action')).toHaveCount(1);
  await expect(p.locator('footer')).toContainText('SNDH2VGM v0.2.2');
  await expect(p.locator('#rows td[data-state]')).toHaveText('Pending');
  await emptyMeter(p);
  await screenshot(p,testInfo,'files-loaded');
  const first=await convert(p);
  await expect(p.locator('#download.next-action')).toHaveCount(1);
  await expect(p.locator('#convert.next-action')).toHaveCount(0);
  await meter(p,'success',[134,196,129]);
  await expect(p.locator('#console')).toHaveText(/^\[INFO\] Converting 1 file\.\s+\[ OK \] First melody\.vgz \(Duration: 5\.127 s, loop: .+\)\s+\[ OK \] S2V_\d{14}\.zip\s+Files : 1 done, 0 warnings, 0 failed\.\s*$/);
  durations(await p.locator('#console').innerText(),unzipSync(first.bytes));
  await expect(p.locator('#download-note')).toBeHidden();
  expect(await attempts(p)).toMatchObject([{color:'success',enabled:true,percent:'100%'}]);
  await screenshot(p,testInfo,'success');
  await p.locator('#debug').focus(); await p.keyboard.press('Space');
  await expect(p.locator('#debug')).toBeChecked();
  await expect(p.locator('#console')).toContainText('Initializing PSG play');
  await expect(p.locator('#console')).toContainText('FRMS: 256, 256; TIME: 1, 2;');
  await expect(p.locator('#console')).toContainText('PSG 2002653 Hz');
  await expect(p.locator('#console')).toContainText('PSG loop (duration-assisted)');
  await expect(p.locator('#console')).toContainText('gzip:');
  await expect(p.locator('#console')).not.toContainText('Rendering ');
  await expect(p.locator('#console')).not.toContainText('Loop analysis: replay ');
  await screenshot(p,testInfo,'debug-on');
  await p.locator('#format').selectOption('vgm');
  await p.locator('#mode').selectOption('pick');
  await p.locator('#duration').selectOption('manual');
  await p.locator('#seconds').fill('1.3');
  await p.locator('#loop').selectOption('manual');
  await p.locator('#start').fill('0.1'); await p.locator('#end').fill('0.9');
  const chooser=p.waitForEvent('filechooser');
  await p.locator('#drop').click(); await (await chooser).setFiles([]);
  await expect(p.locator('#download.next-action')).toHaveCount(1);
  await expect(p.locator('#rows')).toContainText('First melody.sndh');
  await expect(p.locator('#percent')).toHaveText('100%');
  await expect(p.locator('#console')).toContainText('First melody.vgz');

  await dropFiles(p,[file('Other.zip',zipSync({'Set/Second.sndh':fixture(),'Set/Third.snd':fixture()})),file('Fourth.sndh')]);
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(3);
  for (const name of ['Second.sndh','Third.snd','Fourth.sndh'])
    await expect(p.locator('#rows')).toContainText(name);
  await expect(p.locator('#rows')).not.toContainText('First melody');
  await expect(p.locator('#console')).not.toContainText('First melody');
  await expect(p.locator('#status')).toHaveText('Ready.');
  await emptyMeter(p);
  await expect(p.locator('#download')).toBeDisabled();
  await expect(p.locator('#download')).toHaveText('Download');
  await expect(p.locator('#download-note')).toBeHidden();
  await expect(p.locator('#convert.next-action')).toHaveCount(1);
  const urls = await p.evaluate(()=>(window as unknown as {zipUrls:{created:string[];revoked:string[]}}).zipUrls);
  expect(urls.created).toHaveLength(1);
  expect(urls.revoked).toEqual(urls.created);
  for (const [id,value] of Object.entries({format:'vgm',mode:'pick',duration:'manual',seconds:'1.3',loop:'manual',start:'0.1',end:'0.9'}))
    await expect(p.locator(`#${id}`)).toHaveValue(value);
  await expect(p.locator('#debug')).toBeChecked();
  await p.locator('#end').fill('0.05');
  await expect(p.locator('#convert')).toBeDisabled();
  await expect(p.locator('.next-action')).toHaveCount(0);
  await p.locator('#end').fill('0.9');
  await expect(p.locator('#convert.next-action')).toHaveCount(1);
  await dropFiles(p,[file('Single.zip',zipSync({'日本語/Album/Only.sndh':fixture()}))]);
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(1);
  await expect(p.locator('#rows')).toContainText('Only.sndh');
  await p.locator('td select').selectOption('1');
  expect(Object.keys(unzipSync((await convert(p)).bytes))).toEqual(['日本語/Album/Only.vgm']);
  await p.locator('#files').setInputFiles(file('Replacement.sndh'));
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(1);
  await expect(p.locator('#rows')).toContainText('Replacement.sndh');
  await p.getByRole('button',{name:'Remove Replacement.sndh'}).click();
  await expect(p.locator('#convert')).toBeDisabled();
  await expect(p.locator('.next-action')).toHaveCount(0);
});
test('subsong failures count as a warning with one successful output, and all failures make no ZIP',async ({page:p})=>{
  const mixed = Buffer.from(fixture());
  mixed.writeUInt32BE(100,mixed.indexOf('FRMS')+8);
  await p.locator('#files').setInputFiles(file('Tracks.sndh',mixed));
  await ready(p);
  await p.locator('#mode').selectOption('all');
  await p.locator('#loop').selectOption('manual');
  await p.locator('#end').fill('0.6');
  const entries=unzipSync((await convert(p)).bytes);
  expect(Object.keys(entries)).toEqual(['Tracks_02.vgz']);
  await expect(p.locator('#status')).toHaveText('Files : 0 done, 1 warnings, 0 failed.');
  await expect(p.locator('#download-note')).toHaveText('1 file exported. Check console for details.');
  expect(await attempts(p)).toHaveLength(1);
  await expect(p.locator('#console')).toContainText('[FAIL] Tracks.sndh, subsong 1:');
  await p.locator('#files').setInputFiles(file('Invalid.sndh',Buffer.from('bad')));
  await expect(p.locator('#rows')).toContainText('Failed');
  await expect(p.locator('#convert')).toBeDisabled();
  await expect(p.locator('.next-action')).toHaveCount(0);
  await p.locator('#files').setInputFiles(file('Fault.sndh',fixture({fault:true})));
  await ready(p);
  await p.locator('#convert').click();
  await expect(p.locator('#status')).toHaveText('Files : 0 done, 0 warnings, 1 failed.');
  await expect(p.locator('#download')).toBeDisabled();
  await expect(p.locator('.next-action')).toHaveCount(0);
  await expect(p.locator('#console')).not.toContainText('.zip');
  await expect(p.locator('#console')).toContainText('Unhandled Atari exception');
  await meter(p,'failure',[227,129,127]);
  expect(await attempts(p)).toHaveLength(1);
  await expect(p.locator('#download-note')).toBeHidden();
});
test('analysis-limit fallback reports only the emitted duration and still downloads',async ({page:p})=>{
  await p.locator('#files').setInputFiles(file('Limited.sndh',fixture({melody:true,frames:256})));
  await ready(p);
  await p.locator('#duration').selectOption('manual');
  await p.locator('#seconds').fill('7');
  await watchProgress(p);
  const outputs=unzipSync((await convert(p)).bytes);
  const header=parse(outputs['Limited.vgz']);
  expect(header.t).toBe(308700);
  expect(header.loopTime).toBe(-1);
  await expect(p.locator('#console')).toContainText('Limited.vgz (Duration: 7.000 s, no loop; analysis limit)');
  await expect(p.locator('#download-note')).toBeHidden();
  const history=await progressHistory(p);
  monotonic(history);
  expect(history.some(x=>x.status.startsWith('Analyzing loop') && x.value>0)).toBe(true);
  expect(await attempts(p)).toMatchObject([{color:'success',percent:'100%',enabled:true}]);
});
test('progress stays in place from Ready through loop analysis and into the next file',async ({page:p})=>{
  for (const width of [1220,320]) {
    await p.setViewportSize({width,height:800});
    await p.locator('#files').setInputFiles([
      file('Timer Melody.sndh',fixture({timer:true,melody:true,frames:256})),
      file('Second melody - a longer display name.sndh',fixture({melody:true,frames:256}))
    ]);
    await ready(p);
    const [{frames,readyLayout}] = await Promise.all([
      p.locator('#convert').evaluate((button:HTMLButtonElement)=>{
        const status=document.querySelector<HTMLElement>('#status')!;
        const bar=document.querySelector<HTMLProgressElement>('#progress')!;
        const readout=status.parentElement!, downloads=document.querySelector('.output-panel')!;
        const frames:{label:string; file:string; details:string; layout:number[]; value:number;
          fullText:string; firstLineAboveSecond:boolean; clippedName:boolean}[]=[];
        function measure() {
          const meter=bar.getBoundingClientRect();
          return [readout.offsetHeight,meter.top+scrollY,meter.width,meter.height,
            downloads.getBoundingClientRect().top+scrollY];
        }
        const readyLayout=measure();
        return new Promise<{frames:typeof frames; readyLayout:number[]}>(resolve=>{
          const observer=new MutationObserver(()=>{
            if (status.textContent!.startsWith('Files :')) {
              observer.disconnect(); resolve({frames,readyLayout}); return;
            }
            const phase=status.firstElementChild!, line=status.lastElementChild!;
            const name=line.firstElementChild!, detail=line.lastElementChild!;
            const a=phase.getBoundingClientRect(), b=line.getBoundingClientRect();
            frames.push({label:phase.textContent!,file:name.textContent!,details:detail.textContent!,
              layout:measure(),value:bar.position,fullText:status.title,
              firstLineAboveSecond:a.top<b.top && Math.abs(a.bottom-b.top)<.5 &&
                Math.abs(name.getBoundingClientRect().top-detail.getBoundingClientRect().top)<.5,
              clippedName:name.scrollWidth>name.clientWidth});
          });
          observer.observe(status,{childList:true,subtree:true});
          button.click();
        });
      }),
      p.waitForEvent('download')
    ]);
    const first=frames.findIndex(f=>f.label==='Analyzing loop 1/2:');
    const next=frames.findIndex(f=>f.label==='Converting file 2/2:');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(next).toBeGreaterThan(first);
    const changeover=frames.slice(first,next+1);
    expect(changeover[0].value).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.layout).toEqual(readyLayout);
      expect(frame.layout[2]).toBeGreaterThan(0);
      expect(frame.layout[3]).toBeGreaterThan(0);
    }
    expect(frames[0]).toMatchObject({label:'Converting file 1/2:',file:'Timer Melody.sndh',details:' · subsong 2 · 0.00 s'});
    expect(frames[next]).toMatchObject({file:'Second melody - a longer display name.sndh',details:' · subsong 2 · 0.00 s'});
    expect(frames[first]).toMatchObject({file:'Timer Melody.sndh',details:' · subsong 2 · 0.00 s'});
    expect(frames.every(frame=>frame.firstLineAboveSecond)).toBe(true);
    expect(frames.every(({fullText,label,file,details})=>fullText===(file ? `${label}\n${file}${details}` : label))).toBe(true);
    if (width===320) expect(frames[next].clippedName).toBe(true);
    expect(changeover.find((f,i)=>i>0 && f.value<changeover[i-1].value)).toBeUndefined();
    await expect(p.locator('#status')).not.toHaveAttribute('title',/./);
    await expect(p.locator('#status')).not.toHaveAttribute('data-converting',/./);
    await expect(p.locator('#status')).toHaveText('Files : 2 done, 0 warnings, 0 failed.');
  }
});
test('long input names are clipped during loading, while ZIP errors can wrap',async ({page:p})=>{
  await p.setViewportSize({width:320,height:800});
  const status=p.locator('#status'), readout=p.locator('.statusbar');
  const readyHeight=(await readout.boundingBox())!.height;
  const archiveName=`${'Long archive '.repeat(8).trimEnd()}.zip`;
  const songName=`${'Long song '.repeat(10).trimEnd()}.sndh`;
  await p.evaluate(()=>{
    const status=document.querySelector<HTMLElement>('#status')!;
    const samples:{text:string; title:string; clipped:boolean; height:number}[]=[];
    Object.assign(window,{importReadouts:samples});
    const observer=new MutationObserver(()=>{
      const text=status.textContent!;
      if (text==='Ready.') {observer.disconnect(); return;}
      const clipped=getComputedStyle(status).textOverflow==='ellipsis' && status.scrollWidth>status.clientWidth;
      samples.push({text,title:status.title,clipped,height:status.parentElement!.getBoundingClientRect().height});
    });
    observer.observe(status,{childList:true});
  });
  await p.locator('#files').setInputFiles(file(archiveName,zipSync({[songName]:fixture()})));
  await ready(p);
  const samples=await p.evaluate(()=>(window as unknown as {importReadouts:unknown[]}).importReadouts);
  expect(samples).toEqual([`Opening ${archiveName}`,`Analyzing ${songName}`]
    .map(text=>({text,title:text,clipped:true,height:readyHeight})));
  await expect(status).not.toHaveAttribute('title',/./);

  const broken=file('Broken.zip',Uint8Array.of(1,2,3));
  await p.locator('#files').setInputFiles(broken);
  await expect(status).toHaveText('ZIP input: 1 failed archive(s), 0 rejected song(s). See console.');
  expect((await readout.boundingBox())!.height).toBeGreaterThan(readyHeight);
  await expect(status).not.toHaveAttribute('data-loading-file',/./);
  await p.locator('#files').setInputFiles([broken,file('Mixed.zip',zipSync({
    'Album/Good.sndh':fixture(),'../Unsafe.sndh':fixture()
  }))]);
  await convert(p);
  await expect(status).toHaveText('Files : 1 done, 0 warnings, 0 failed. ZIP input: 1 failed archive(s), 1 rejected song(s).');
  expect((await readout.boundingBox())!.height).toBeGreaterThan(readyHeight);
});
test('ZIP paths merge safely across archives and ordinary files',async ({page:p},testInfo)=>{
  const raw=fixture();
  const first=zipSync({'Root.snd':raw,'Tao/Demo.sndh':raw,'Stu/Demo.snd':raw,
    'Tao/Demo.vgz/Inner.sndh':raw,'日本語/作品/曲.snd':raw,'../Unsafe.snd':raw,'cover.png':raw});
  const second=zipSync({'tao/demo.snd':raw,'Root.sndh':raw,'Tao/Ö/More.snd':raw,'Tao/O\u0308/More.sndh':raw});
  await p.locator('#files').setInputFiles([file('First.zip',first),file('Second.zip',second),file('Root.snd')]);
  await ready(p);
  await expect(p.locator('summary').filter({hasText:'Demo.sndh'})).toHaveAttribute('title','First.zip / Tao/Demo.sndh');
  await screenshot(p,testInfo,'zip-folders');
  const outputs=unzipSync((await convert(p)).bytes);
  expect(Object.keys(outputs)).toEqual(['Root.vgz','Tao/Demo (2).vgz','Stu/Demo.vgz','Tao/Demo.vgz/Inner.vgz',
    '日本語/作品/曲.vgz','Tao/demo (3).vgz','Root (2).vgz','Tao/Ö/More.vgz','Tao/Ö/More (2).vgz','Root (3).vgz']);
  for (const value of Object.values(outputs)) expect(value).toEqual(outputs['Root.vgz']);
  durations(await p.locator('#console').innerText(),outputs);
  await expect(p.locator('#status')).toHaveText('Files : 10 done, 0 warnings, 0 failed. ZIP input: 0 failed archive(s), 1 rejected song(s).');
  await expect(p.locator('#console')).toContainText('First.zip: rejected 1 song(s) with unsafe ZIP paths');
  await expect(p.locator('#download-note')).toHaveText('10 files exported. Check console for details.');
  expect(await attempts(p)).toMatchObject([{color:'failure',enabled:true,percent:'100%'}]);
  await p.locator('#files').setInputFiles(file('Fresh.sndh'));
  await ready(p);
  await emptyMeter(p);
  await expect(p.locator('#download-note')).toBeHidden();
  await expect(p.locator('#download')).toHaveText('Download');
  await convert(p);
  await expect(p.locator('#status')).toHaveText('Files : 1 done, 0 warnings, 0 failed.');
  expect(await attempts(p)).toHaveLength(2);
});
test('blocked automatic download leaves a stable manual download',async ({page:p})=>{
  await p.evaluate(()=>{(window as unknown as {zipAttempts:Attempts}).zipAttempts.block=true;});
  await p.locator('#files').setInputFiles(file('Manual.sndh'));
  await ready(p);
  const events:Download[]=[];
  p.on('download',download=>events.push(download));
  await p.locator('#convert').click();
  await expect(p.locator('#download')).toBeEnabled();
  expect(events).toHaveLength(0);
  const [automatic]=await attempts(p);
  expect(automatic).toMatchObject({color:'success',percent:'100%',enabled:true});
  const manual=await redownload(p);
  expect(events).toHaveLength(1);
  expect(Object.keys(unzipSync(manual.bytes))).toEqual(['Manual.vgz']);
  expect(await attempts(p)).toEqual([automatic,automatic]);
});
test('ZIP failure and cancelled ZIP replies never publish or download a result',async ({page:p})=>{
  interface ZipProbe {mode:'fail'|'hold'|'normal'; release?:()=>void}
  await p.evaluate(()=>{
    const probe:ZipProbe={mode:'fail'};
    Object.assign(window,{zipProbe:probe});
    const WorkerClass=window.Worker;
    window.Worker=class extends WorkerClass {
      postMessage(request:{kind:string},transfer:Transferable[]=[]) {
        if (request.kind!=='zip' || probe.mode==='normal') {
          super.postMessage(request,transfer); return;
        }
        const receive=this.onmessage!.bind(this);
        if (probe.mode==='fail') {
          queueMicrotask(()=>receive(new MessageEvent('message',{data:{kind:'error',text:'Fixture ZIP failure'}})));
          return;
        }
        const buffered:MessageEvent[]=[];
        this.onmessage=event=>{
          buffered.push(event);
          if (event.data.kind==='end') probe.release=()=>buffered.forEach(receive);
        };
        super.postMessage(request,transfer);
      }
    };
  });
  await p.locator('#files').setInputFiles(file('Before.sndh'));
  await ready(p);
  await watchProgress(p);
  await p.locator('#convert').click();
  await expect(p.locator('#status')).toHaveText('Fixture ZIP failure');
  await expect(p.locator('#progress')).toHaveAttribute('data-result','failure');
  await expect(p.locator('#percent')).toHaveText('98%');
  await expect(p.locator('#download')).toBeDisabled();
  await expect(p.locator('#download-note')).toBeHidden();
  monotonic(await progressHistory(p));
  expect(await attempts(p)).toHaveLength(0);

  await p.evaluate(()=>{(window as unknown as {zipProbe:ZipProbe}).zipProbe.mode='hold';});
  await p.locator('#convert').click();
  await p.waitForFunction(()=>!!(window as unknown as {zipProbe:ZipProbe}).zipProbe.release);
  await expect(p.locator('#status')).toHaveText('Creating ZIP…');
  await p.locator('#cancel').click();
  await expect(p.locator('#status')).toHaveText('Cancelled.');
  await expect(p.locator('#progress')).not.toHaveAttribute('data-result',/./);
  expect(await attempts(p)).toHaveLength(0);
  await p.locator('#files').setInputFiles(file('After.sndh'));
  await ready(p);
  await p.evaluate(()=>{
    const probe=(window as unknown as {zipProbe:ZipProbe}).zipProbe;
    probe.release!(); probe.release=undefined;
  });
  await emptyMeter(p);
  await expect(p.locator('#download')).toBeDisabled();
  expect(await attempts(p)).toHaveLength(0);

  const [start,done]=await p.evaluate(()=>[5,10].map(s=>new Date(2026,0,2,3,4,s).toISOString()));
  await p.clock.setFixedTime(new Date(start));
  const download=p.waitForEvent('download');
  await p.locator('#convert').click();
  await p.waitForFunction(()=>!!(window as unknown as {zipProbe:ZipProbe}).zipProbe.release);
  await expect(p.locator('#download')).toBeDisabled();
  await p.clock.setFixedTime(new Date(done));
  await p.evaluate(()=>(window as unknown as {zipProbe:ZipProbe}).zipProbe.release!());
  expect(Object.keys(unzipSync((await saved(await download)).bytes))).toEqual(['After.vgz']);
  expect(await attempts(p)).toMatchObject([{name:'S2V_20260102030410.zip'}]);
});
test('100 and 500 songs occupy the same panel; headers and row details stay usable',async ({page:p},testInfo)=>{
  test.setTimeout(300000);
  await p.setViewportSize({width:1220,height:900});
  const logo = p.getByRole('link',{name:'REPLAY89'});
  await expect(logo).toHaveAttribute('href','https://uinyan.com/replay89/');
  expect(await logo.locator('img').evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(139);
  const raw = fixture();
  await p.locator('#loop').selectOption('none');
  const filename = (i:number) => `Track ${String(i).padStart(3,'0')} - ${'Long name '.repeat(8)}.sndh`;
  let panelTops: number[] = [];
  for (const count of [100,500]) {
    if (count === 100) {
      await p.locator('#files').setInputFiles(Array.from({length:count},(_,i)=>file(filename(i),raw)));
    } else {
      const entries = Object.fromEntries(Array.from({length:count},(_,i)=>[`Folder/${filename(i)}`,raw]));
      await p.locator('#files').setInputFiles(file('Library.zip',zipSync(entries)));
    }
    await expect(p.locator('#convert')).toBeEnabled({timeout:90000});
    const rows = p.locator('#rows tr');
    await expect(rows).toHaveCount(count);
    await expect(rows.last().locator('td').nth(1)).toHaveText('2');
    const tops = await p.locator('#settings-title, #progress, #output-title, #console-title').evaluateAll(els=>
      els.map(el=>Math.round(el.getBoundingClientRect().top+scrollY)));
    if (count === 100) panelTops = tops; else expect(tops).toEqual(panelTops);
    if (count === 100) await screenshot(p,testInfo,'100-files');
    const list = p.locator('.scroll');
    await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    const geometry = await list.evaluate(el=>{
      const row = el.querySelector('tbody tr:last-child')!;
      const name = row.querySelector('summary span')!;
      return {height:el.clientHeight,content:el.scrollHeight,overflow:el.scrollWidth-el.clientWidth,
        headerOffset:el.querySelector('thead')!.getBoundingClientRect().top-el.getBoundingClientRect().top,
        lastVisible:row.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom+1,
        rowHeight:row.getBoundingClientRect().height,clipped:name.scrollWidth > name.clientWidth};
    });
    expect(geometry.height).toBeLessThanOrEqual(240);
    expect(geometry.content).toBeGreaterThan(geometry.height);
    expect(geometry.overflow).toBe(0);
    expect(geometry.headerOffset).toBeCloseTo(2,0);
    expect(geometry.lastVisible && geometry.clipped).toBeTruthy();
    expect(geometry.rowHeight).toBeLessThanOrEqual(36);
    const summary = rows.last().locator('summary');
    await summary.focus(); await p.keyboard.press('Enter');
    await expect(rows.last().locator('.file-info')).toContainText('default 2 · Second');
    expect(await summary.locator('span').evaluate(el=>el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await p.keyboard.press('Enter');
    await watchProgress(p);
    const started=Date.now();
    const download=p.waitForEvent('download',{timeout:120000});
    await p.locator('#convert').click();
    // Debug can be toggled while the real workers are running, even with 500 rows.
    await p.locator('#debug').check(); await p.locator('#debug').uncheck();
    await expect(p.locator('#status')).toHaveText(`Files : ${count} done, 0 warnings, 0 failed.`,{timeout:120000});
    const entries=unzipSync((await saved(await download)).bytes);
    expect(Object.keys(entries)).toHaveLength(count);
    const path=count===500 ? 'Folder/' : '';
    expect(entries[`${path}${filename(count-1).replace(/ \.sndh$/,'.vgz')}`]).toBeDefined();
    monotonic(await progressHistory(p));
    await expect(p.locator('#console span[data-level=" OK "]')).toHaveCount(count+1);
    await p.locator('#debug').check();
    await expect(p.locator('#console')).toContainText('[INFO] VGM:');
    const debugLines = await p.locator('#console span').count();
    expect(debugLines).toBeLessThanOrEqual(2400+count+3);
    await p.locator('#debug').uncheck();
    console.log(`Queue ${count}: list ${geometry.height}px, row ${geometry.rowHeight}px, panel tops ${tops.join('/')}; console ${count+3}/${debugLines} lines; ${((Date.now()-started)/1000).toFixed(2)} s to export and inspect.`);
  }
  expect(await attempts(p)).toHaveLength(2);
  await p.setViewportSize({width:320,height:700});
  await expect(logo).toBeVisible();
  expect(await p.locator('.scroll').evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await p.locator('#rows tr').last().getByRole('button',{name:/^Remove /}).click();
  await expect(p.locator('#count')).toHaveText('499');
});
