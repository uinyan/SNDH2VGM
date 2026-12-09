import {test, expect, type Page} from '@playwright/test';
import fs from 'node:fs/promises';
import {unzipSync} from 'fflate';
import {fixture, packLiteral} from './fixture';
import {parse} from './parse';
const file = (name:string,bytes = fixture()) => ({name,mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
async function ready(p:Page) {await expect(p.locator('#convert')).toBeEnabled();}
async function result(p:Page) {
  const a=p.locator('.download'); await expect(a).toBeVisible();
  const clicked=p.waitForEvent('download'); await a.click();
  const download=await clicked;
  return {name:download.suggestedFilename(),bytes:await fs.readFile((await download.path())!)};
}
test.beforeEach(async ({page})=>{await page.goto('./');});
test('single, manual loop, selected track, rerun as VGM and clear',async ({page:p})=>{
  const opening=p.waitForEvent('filechooser'); await p.locator('#drop').click();
  await (await opening).setFiles(file('日本語 Tone.sndh')); await ready(p);
  await p.locator('#mode').selectOption('pick'); await p.locator('td select').selectOption('1');
  await p.locator('#duration').selectOption('manual'); await p.locator('#seconds').fill('1');
  await p.locator('summary').click(); await p.locator('#loop').check();
  await p.locator('#start').fill('0.2'); await p.locator('#end').fill('0.8');
  for(const format of ['vgz','vgm']){
    await p.locator('#format').selectOption(format); await p.locator('#convert').click();
    const r=await result(p); expect(r.name).toBe('日本語 Tone.'+format);
    const d=parse(r.bytes); expect(d.loopTime).toBe(8820); expect(d.t).toBe(35280);
    expect(d.tags[0]).toContain('First');
  }
  await p.locator('#clear').click(); await expect(p.locator('#empty')).toBeVisible();
  await p.locator('#clear-log').click(); await expect(p.locator('#console')).toBeEmpty();
});
test('drop, add/remove, all subsongs, duplicate names, partial failure, both ZIP modes',async ({page:p})=>{
  await p.evaluate((bytes)=>{
    const d=new DataTransfer(); d.items.add(new File([Uint8Array.from(bytes)],'First.sndh'));
    d.items.add(new File(['zip?'],'bad.zip'));
    document.querySelector('#drop')!.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:d}));
  },Array.from(packLiteral(fixture({timer:true,dma:true}))));
  await ready(p);
  await p.locator('#files').setInputFiles([file('First.sndh'),file('Remove.snd')]); await ready(p);
  await p.getByRole('row').filter({hasText:'Remove.snd'}).getByRole('button').click();
  await expect(p.locator('#rows tr')).toHaveCount(3);
  await p.locator('#mode').selectOption('all');
  for(const format of ['vgz','vgm']) {
    await p.locator('#format').selectOption(format); await p.locator('#convert').click();
    const r=await result(p); expect(r.name).toBe('SNDH2VGM.zip');
    const files=unzipSync(r.bytes); expect(Object.keys(files).sort()).toEqual(
      ['First_01','First_01 (2)','First_02','First_02 (2)'].map(n=>`${n}.${format}`).sort());
    for(const bytes of Object.values(files)) parse(bytes);
    await expect(p.locator('#status')).toHaveText('Files: 1 done, 1 with warnings, 1 failed.');
    await expect(p.locator('#console')).toContainText('STE DMA audio detected.');
  }
});
test('cancel an active emulator and convert again',async ({page:p})=>{
  await p.locator('#files').setInputFiles(file('Busy.sndh',fixture({timer:true}))); await ready(p);
  await p.locator('#duration').selectOption('manual'); await p.locator('#seconds').fill('1800');
  await p.locator('#convert').click(); await expect(p.locator('#rows')).toContainText('Converting');
  await p.locator('#cancel').click(); await expect(p.locator('#rows')).toContainText('Cancelled');
  await expect(p.locator('.download')).toHaveCount(0);
  await p.locator('#seconds').fill('0.2'); await p.locator('#convert').click();
  expect(parse((await result(p)).bytes).t).toBe(8820);
});
test('DMA without active PSG is explicitly marked and still downloadable',async ({page:p})=>{
  await p.locator('#files').setInputFiles(file('DMA.sndh',fixture({dma:true,silent:true})));
  await ready(p); await p.locator('#convert').click();
  expect(parse((await result(p)).bytes).count).toBeGreaterThan(0);
  await expect(p.locator('#rows')).toContainText('Warning: includes likely silent PSG');
  await expect(p.locator('#status')).toHaveText('Files: 0 done, 1 with warnings, 0 failed.');
  await expect(p.locator('#console')).toContainText('[WARN] DMA.vgz — likely silent PSG');
});
test('invalid loop fails only the short track, leaving one direct download',async ({page:p})=>{
  await p.locator('#files').setInputFiles([file('Short.sndh'),file('Long.sndh',fixture({frames:100}))]);
  await ready(p);
  await p.locator('summary').click(); await p.locator('#loop').check(); await p.locator('#end').fill('0.6');
  await p.locator('#convert').click(); const r=await result(p);
  expect(r.name).toBe('Long.vgz'); expect(parse(r.bytes).t).toBe(26460);
  await expect(p.locator('#status')).toHaveText('Files: 1 done, 0 with warnings, 1 failed.');
  await expect(p.locator('#console')).toContainText('beyond the actual FRMS');
});
