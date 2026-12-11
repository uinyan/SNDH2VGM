import {test, expect, type Page, type TestInfo} from '@playwright/test';
import fs from 'node:fs/promises';
import {gunzipSync,unzipSync,zipSync} from 'fflate';
import {fixture, packLiteral} from './fixture';
import {parse} from './parse';
const file = (name:string,bytes = fixture()) => ({name,mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
async function ready(p:Page) {await expect(p.locator('#convert')).toBeEnabled();}
async function result(p:Page) {
  const a=p.locator('#download'); await expect(a).toBeEnabled();
  const clicked=p.waitForEvent('download'); await a.click();
  const download=await clicked;
  return {name:download.suggestedFilename(),bytes:await fs.readFile((await download.path())!)};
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
  await expect(footerLine).toHaveText('SNDH2VGM v0.2.1 · GPL-2.0-only · Powered by PSG play and fflate · Credits · @ui_nyan');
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
    await p.locator('#format').selectOption(format); await p.locator('#convert').click();
    const r=await result(p); expect(r.name).toMatch(/^S2V_\d{14}(?: \(2\))?\.zip$/);
    const outputs=unzipSync(r.bytes), name=`日本語 Tone.${format}`;
    expect(Object.keys(outputs)).toEqual([name]);
    expect(r.bytes.readUInt16LE(8)).toBe(format==='vgz' ? 0 : 8);
    const d=parse(outputs[name]); expect(d.loopTime).toBe(8820); expect(d.t).toBe(35280);
    expect(d.tags[0]).toContain('First'); expect(d.tags[9]).toBe('SNDH2VGM v0.2.1');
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
    await p.locator('#format').selectOption(format); await p.locator('#convert').click();
    const r=await result(p); expect(r.name).toMatch(/^S2V_\d{14}(?: \(2\))?\.zip$/);
    const files=unzipSync(r.bytes); expect(Object.keys(files).sort()).toEqual(
      ['First_01','First_01 (2)','First_02','First_02 (2)'].map(n=>`${n}.${format}`).sort());
    for(const bytes of Object.values(files)) parse(bytes);
    await expect(p.locator('#status')).toHaveText('Files : 1 done, 1 warnings, 1 failed.');
    await expect(p.locator('#console')).toContainText('STE DMA audio detected.');
    await expect(p.locator('#console')).toContainText('[FAIL] bad.sndh:');
    await meter(p,'failure',[227,129,127]);
    await expect(p.locator('#rows td[data-state]')).toHaveText(['Warning','Failed','Done']);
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
  await screenshot(p,testInfo,'mobile-status');
});
test('picker imports ZIP folders, reports unusable ZIPs and timestamps every save', async ({page:p})=>{
  await p.clock.setFixedTime(new Date('2026-01-02T03:04:05.006Z'));
  const packed=zipSync({'A/Tone.SND':fixture(),'B/Tone.sndh':packLiteral(fixture())});
  const broken=Buffer.from(zipSync({'Good.snd':fixture(),'Damaged.snd':[fixture({timer:true}),{level:0}]}));
  const payload=broken.indexOf(fixture({timer:true}));
  expect(payload).toBeGreaterThan(0);
  broken[payload] ^= 1;
  await p.locator('#files').setInputFiles([file('empty.zip',zipSync({})),file('broken.zip',broken),file('Tunes.zip',packed)]);
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(2);
  await expect(p.locator('#status')).toContainText('Failed to import 2 ZIP');
  await expect(p.locator('#console')).toContainText('empty.zip: ZIP contains no');
  await expect(p.locator('#console')).toContainText('[FAIL] broken.zip:');
  const row = p.locator('#rows tr').first();
  await row.locator('summary').focus(); await p.keyboard.press('Enter');
  await expect(row.locator('.file-info')).toContainText('Tunes.zip / A/Tone.SND');
  await expect(row.locator('.file-info')).toContainText('default 2 · Second');
  await p.locator('#convert').click();
  await expect(p.locator('#download')).toHaveClass(/next-action/);
  const first=await result(p);
  await expect(p.locator('#download')).not.toHaveClass(/next-action/);
  await p.clock.setFixedTime(new Date('2026-01-02T03:04:05.900Z'));
  const again=await result(p);
  expect(first.name).toMatch(/^S2V_\d{14}\.zip$/);
  expect(again.name).toBe(first.name.replace('.zip',' (2).zip'));
  expect(again.bytes).toEqual(first.bytes);
  const entries=unzipSync(first.bytes);
  expect(Object.keys(entries).sort()).toEqual(['Tone (2).vgz','Tone.vgz']);
  expect(entries['Tone.vgz']).toEqual(entries['Tone (2).vgz']);
  expect(parse(entries['Tone.vgz']).count).toBeGreaterThan(0);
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
  await p.locator('#seconds').fill('0.2'); await p.locator('#convert').click();
  expect(parse(unzipSync((await result(p)).bytes)['Busy.vgz']).t).toBe(8820);
  await dropFiles(p,[file('Next.sndh')]); await ready(p);
  await p.locator('#convert').click();
  expect(Object.keys(unzipSync((await result(p)).bytes))).toEqual(['Next.vgz']);
  await expect(p.locator('#console')).not.toContainText('Busy.sndh');
});
test('DMA without active PSG is explicitly marked and still downloadable',async ({page:p},testInfo)=>{
  await p.locator('#files').setInputFiles(file('DMA.sndh',fixture({dma:true,silent:true})));
  await ready(p); await p.locator('#convert').click();
  await expect(p.locator('#download')).toHaveClass(/next-action/);
  await expect(p.locator('#status')).toHaveText('Files : 0 done, 1 warnings, 0 failed.');
  await meter(p,'warning',[227,197,113]);
  await screenshot(p,testInfo,'warning');
  expect(parse(unzipSync((await result(p)).bytes)['DMA.vgz']).count).toBeGreaterThan(0);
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
  // Observe the real worker's first analysis message; no race with the
  // very short synthetic song finishing before the next Playwright action.
  await p.evaluate(()=>{
    const status=document.querySelector('#status')!;
    const observer=new MutationObserver(()=>{
      if (!status.textContent?.includes('Loop analysis')) return;
      observer.disconnect();
      status.setAttribute('data-analysis-percent',document.querySelector('#percent')!.textContent || '');
      (document.querySelector('#cancel') as HTMLButtonElement).click();
    });
    observer.observe(status,{childList:true});
  });
  await p.locator('#convert').click();
  await expect(p.locator('#status')).toHaveText('Cancelled.');
  await expect(p.locator('#status')).toHaveAttribute('data-analysis-percent','…');
  await expect(p.locator('#download')).toBeDisabled();
  await p.locator('#convert').click();
  const saved=await result(p);
  expect(saved.name).toMatch(/^S2V_\d{14}\.zip$/);
  const outputs=unzipSync(saved.bytes);
  expect(Object.keys(outputs)).toHaveLength(4);
  for (const [name,bytes] of Object.entries(outputs)) {
    expect(parse(bytes).loopTime).toBe(name.startsWith('Melody') ? 300 : -1);
  }
  await expect(p.locator('#console')).toContainText('[ OK ] Melody_01.vgz (loop:');
  await expect(p.locator('#console')).toContainText('[ OK ] Stops_02.vgz (no loop detected)');
  await expect(p.locator('#console')).not.toContainText('probe stopped:');
  await p.locator('#debug').check();
  await expect(p.locator('#console')).toContainText('probe stopped: Unhandled Atari exception');
  await expect(p.locator('#console')).not.toContainText('[INFO] Rendering');
  await expect(p.locator('#percent')).toHaveText('100%');
  await p.locator('#loop').selectOption('none');
  await p.locator('#clear-log').click();
  await p.locator('#convert').click();
  const ordinary=unzipSync((await result(p)).bytes);
  for (const [name,bytes] of Object.entries(ordinary)) {
    expect(parse(bytes).loopTime).toBe(-1);
    if (name.startsWith('Stops')) expect(bytes).toEqual(outputs[name]);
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
  await p.locator('#convert').click(); const r=await result(p);
  expect(r.name).toMatch(/^S2V_\d{14}\.zip$/);
  const entries=unzipSync(r.bytes);
  expect(Object.keys(entries)).toEqual(['Long.vgz']); expect(parse(entries['Long.vgz']).t).toBe(26460);
  await expect(p.locator('#status')).toHaveText('Files : 1 done, 0 warnings, 1 failed.');
  await meter(p,'failure',[227,129,127]);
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
  await expect(p.locator('footer')).toContainText('SNDH2VGM v0.2.1');
  await expect(p.locator('#rows td[data-state]')).toHaveText('Pending');
  await emptyMeter(p);
  await screenshot(p,testInfo,'files-loaded');
  await p.locator('#convert').click();
  await expect(p.locator('#download.next-action')).toHaveCount(1);
  await expect(p.locator('#convert.next-action')).toHaveCount(0);
  await meter(p,'success',[134,196,129]);
  await expect(p.locator('#console')).toHaveText(/^\[INFO\] Converting 1 file\.\s+\[ OK \] First melody\.vgz \(loop: .+\)\s+\[ OK \] S2V_\d{14}\.zip\s+Files : 1 done, 0 warnings, 0 failed\.\s*$/);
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
  await dropFiles(p,[file('Single.zip',zipSync({'Only.sndh':fixture()}))]);
  await ready(p);
  await expect(p.locator('#rows tr')).toHaveCount(1);
  await expect(p.locator('#rows')).toContainText('Only.sndh');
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
  await p.locator('#convert').click();
  const entries=unzipSync((await result(p)).bytes);
  expect(Object.keys(entries)).toEqual(['Tracks_02.vgz']);
  await expect(p.locator('#status')).toHaveText('Files : 0 done, 1 warnings, 0 failed.');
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
    await p.locator('#convert').click();
    // Debug can be toggled while the real workers are running, even with 500 rows.
    await p.locator('#debug').check(); await p.locator('#debug').uncheck();
    await expect(p.locator('#status')).toHaveText(`Files : ${count} done, 0 warnings, 0 failed.`,{timeout:120000});
    await expect(p.locator('#console span[data-level=" OK "]')).toHaveCount(count+1);
    await p.locator('#debug').check();
    await expect(p.locator('#console')).toContainText('[INFO] VGM:');
    const debugLines = await p.locator('#console span').count();
    expect(debugLines).toBeLessThanOrEqual(2400+count+3);
    await p.locator('#debug').uncheck();
    console.log(`Queue ${count}: list ${geometry.height}px, row ${geometry.rowHeight}px, panel tops ${tops.join('/')}; console ${count+3}/${debugLines} lines.`);
  }
  await p.setViewportSize({width:320,height:700});
  await expect(logo).toBeVisible();
  expect(await p.locator('.scroll').evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await p.locator('#rows tr').last().getByRole('button',{name:/^Remove /}).click();
  await expect(p.locator('#count')).toHaveText('499');
});
