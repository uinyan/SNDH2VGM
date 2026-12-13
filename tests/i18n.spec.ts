import {test, expect, type Download, type Page, type TestInfo} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {unzipSync,zipSync} from 'fflate';
import {fixture,packLiteral} from './fixture';
import {parse} from './parse';

const key = 'sndh2vgm.language';
const languageButton = (p: Page, lang: 'en' | 'ja') => p.locator(`button[data-language="${lang}"]`);
const upload = (name: string, bytes: Uint8Array) => ({name,mimeType:'application/octet-stream',buffer:Buffer.from(bytes)});
const status = (p: Page) => p.locator('#status');
const log = (p: Page) => p.locator('#console').textContent();
const melody = packLiteral(fixture({melody:true,frames:256}));

async function expectLanguage(p: Page, lang: 'en' | 'ja') {
  await expect(p.locator('html')).toHaveAttribute('lang',lang);
  await expect(languageButton(p,lang)).toHaveAttribute('aria-pressed','true');
  await expect(languageButton(p,lang==='en' ? 'ja' : 'en')).toHaveAttribute('aria-pressed','false');
  await expect(p.locator('#drop strong')).toHaveText(lang==='en' ? 'Drop SNDH or ZIP files here' : 'SNDH / ZIPファイルをドロップ');
}
async function setLanguage(p: Page, lang: 'en' | 'ja') {
  await languageButton(p,lang).click();
  await expectLanguage(p,lang);
}
async function save(download: Download) {
  const name = download.suggestedFilename();
  expect(name).toMatch(/^S2V_\d{14}\.zip$/);
  return {name,bytes:await readFile((await download.path())!)};
}
async function download(p: Page, id = 'convert') {
  const [event] = await Promise.all([p.waitForEvent('download'), p.locator(`#${id}`).click()]);
  return save(event);
}
async function capture(p: Page, info: TestInfo, name: string) {
  if (!process.env.CI && info.project.name==='chromium')
    await p.screenshot({path:info.outputPath(`${name}.png`),fullPage:true});
}

test('initial display language follows URL, preference, browser and English fallback',async ({browser,baseURL})=>{
  const cases = [
    {locale:'ja-JP',expected:'ja'},
    {locale:'en-US',expected:'en'},
    {locale:'fr-FR',expected:'en'},
    {locale:'en-US',query:'?lang=ja',expected:'ja'},
    {locale:'ja-JP',query:'?lang=en',expected:'en'},
    {locale:'ja-JP',query:'?lang=xx',expected:'ja'},
    {locale:'en-US',saved:'ja',expected:'ja'},
    {locale:'ja-JP',saved:'en',query:'?lang=ja',expected:'ja'},
    {locale:'ja-JP',saved:'invalid',expected:'ja'},
    {locale:'fr-FR',list:['fr-FR','ja'],expected:'ja'},
    {locale:'ja-JP',list:[],expected:'ja'},
    {locale:'ja-JP',blocked:true,expected:'ja'},
  ] as const;
  for (const item of cases) {
    const context = await browser.newContext({locale:item.locale});
    try {
      await context.addInitScript(({item,key})=>{
        if ('list' in item) Object.defineProperty(navigator,'languages',{get:()=>item.list});
        if ('saved' in item) localStorage.setItem(key,item.saved);
        if ('blocked' in item) Object.defineProperty(window,'localStorage',{
          get:()=>{throw new DOMException('Storage disabled','SecurityError');}
        });
      },{item,key});
      const p = await context.newPage();
      await p.goto(new URL('query' in item ? item.query : './',baseURL).href);
      await expectLanguage(p,item.expected);
      if ('blocked' in item) {
        await setLanguage(p,'en');
        await p.locator('#files').setInputFiles(upload('Still works.sndh',fixture()));
        expect(Object.keys(unzipSync((await download(p)).bytes))).toEqual(['Still works.vgz']);
      } else {
        expect(await p.evaluate(key=>localStorage.getItem(key),key)).toBe('saved' in item ? item.saved : null);
      }
    } finally { await context.close(); }
  }
});

test('keyboard switch is offline, in place and persistent; the header fits both languages',async ({page:p,context},info)=>{
  await p.setViewportSize({width:1220,height:900});
  await p.goto('./?lang=en&keep=%2F#check');
  await expectLanguage(p,'en');
  await capture(p,info,'english-desktop');
  const consoleBefore = await log(p);
  const requests: string[] = [];
  p.on('request',request=>requests.push(request.url()));
  await p.evaluate(()=>{ document.body.dataset.samePage = 'yes'; });
  await context.setOffline(true);
  await p.locator('#repo').focus();
  const tab = info.project.name==='webkit' ? 'Alt+Tab' : 'Tab';
  await p.keyboard.press(tab);
  await expect(languageButton(p,'en')).toBeFocused();
  await p.keyboard.press(tab);
  await expect(languageButton(p,'ja')).toBeFocused();
  await p.keyboard.press('Space');
  await expectLanguage(p,'ja');
  expect(new URL(p.url()).searchParams.get('lang')).toBe('ja');
  expect(new URL(p.url()).searchParams.get('keep')).toBe('/');
  expect(new URL(p.url()).hash).toBe('#check');
  await expect(p.locator('body')).toHaveAttribute('data-same-page','yes');
  expect(await p.evaluate(key=>[localStorage.length,localStorage.getItem(key)],key)).toEqual([1,'ja']);
  await expect(status(p)).toHaveText('準備完了。');
  await expect(p.locator('.masthead p')).toHaveText('SNDH to VGM / VGZ Converter');
  await expect(p.locator('#mode option[value="default"]')).toHaveText('デフォルト曲のみ');
  await expect(p.locator('#duration option')).toHaveText(['自動','ユーザー指定']);
  await expect(p.locator('#loop option')).toHaveText(['自動検出','ループなし','ユーザー指定']);
  await expect(p.locator('#copy')).toHaveText('コピー');
  await expect(p.locator('#clear-log')).toHaveText('全消去');
  await capture(p,info,'japanese-desktop');
  await expect(p.getByRole('progressbar',{name:'変換の進捗'})).toBeVisible();
  await expect(p.locator('#console')).toHaveAccessibleName('変換ログ（英語）');
  await expect(p.locator('#console')).toHaveAttribute('lang','en');
  for (const width of [320,390,1220]) {
    await p.setViewportSize({width,height:800});
    for (const lang of ['en','ja'] as const) {
      await setLanguage(p,lang);
      await expect(languageButton(p,lang)).toHaveCSS('background-color','rgb(227, 197, 113)');
      expect(await p.evaluate(()=>{
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const strip = rect('.titlebar'), controls = rect('.language-selector');
        return [document.documentElement.scrollWidth, rect('#repo').right <= controls.left &&
          controls.right <= strip.right && strip.bottom <= rect('.wordmark').top &&
          rect('.wordmark').right <= rect('.replay-logo').left && strip.height < 34];
      })).toEqual([width,true]);
      for (const heading of ['Source files','Conversion settings','Downloads','Console'])
        await expect(p.getByRole('heading',{name:new RegExp(heading,'i')})).toBeVisible();
      expect(await p.locator('main').innerText()).not.toMatch(/\bundefined\b/);
    }
    if (width===320) await capture(p,info,'japanese-320px');
  }
  expect(await log(p)).toBe(consoleBefore);
  expect(requests).toEqual([]);
  await context.setOffline(false);
  await p.goto('./');
  await expectLanguage(p,'ja');
  await setLanguage(p,'en');
  await p.reload();
  await expectLanguage(p,'en');
});

test('file details, selected subsong, settings and validation update without replacing inputs',async ({page:p})=>{
  await p.goto('./');
  await p.setViewportSize({width:320,height:800});
  const name = `${'長い日本語のファイル名'.repeat(5)}.sndh`;
  await p.locator('#files').setInputFiles(upload('Library.zip',zipSync({[`作者/アルバム/${name}`]:melody})));
  await expect(p.locator('#convert')).toBeEnabled();
  await p.locator('#mode').selectOption('pick');
  const choices = p.locator('#rows select');
  await choices.selectOption('1');
  const original = (await choices.elementHandle())!;
  const filename = p.locator('#rows summary');
  expect(await filename.locator('span').evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  await filename.click();
  await p.locator('#format').selectOption('vgm');
  await p.locator('#duration').selectOption('manual');
  await p.locator('#seconds').fill('0');
  await p.locator('#loop').selectOption('manual');
  await p.locator('#start').fill('0.125');
  await p.locator('#end').fill('1.25');
  await p.locator('#debug').check();
  await expect(p.locator('#convert')).toBeDisabled();
  await expect(p.locator('#settings-error')).toContainText('Manual duration must be positive');
  const before = await log(p);
  await setLanguage(p,'ja');
  expect(await original.evaluate(el=>el===document.querySelector('#rows select'))).toBe(true);
  await expect(choices).toHaveValue('1');
  await expect(choices).toHaveAccessibleName(`${name}のサブソング`);
  await expect(p.locator('#rows details')).toHaveJSProperty('open',true);
  await expect(p.locator('#rows .file-info')).toContainText(`Library.zip / 作者/アルバム/${name}`);
  await expect(p.locator('#rows .file-info')).toContainText('選択中：1 · First');
  await expect(p.locator('#rows button')).toHaveAccessibleName(`${name}を削除`);
  await expect(p.locator('#rows td[data-state]')).toHaveText('待機中');
  for (const [id,value] of Object.entries({format:'vgm',mode:'pick',duration:'manual',seconds:'0',loop:'manual',start:'0.125',end:'1.25'}))
    await expect(p.locator(`#${id}`)).toHaveValue(value);
  await expect(p.locator('#end')).toHaveAttribute('placeholder','曲の終端');
  await expect(p.locator('#debug')).toBeChecked();
  await expect(p.locator('#settings-error')).toContainText('再生時間は1サンプル以上');
  expect(await log(p)).toBe(before);
  await p.locator('#seconds').fill('1');
  await expect(p.locator('#settings-error')).toHaveText('ループ終了が曲の範囲外です。');
  await p.locator('#end').fill('0.1');
  await expect(p.locator('#settings-error')).toContainText('ループ開始は');
  await p.locator('#end').fill('0.75');
  await expect(p.locator('#settings-error')).toBeHidden();
  const {bytes} = await download(p);
  const entries = unzipSync(bytes);
  expect(Object.keys(entries)).toEqual([`作者/アルバム/${name.replace(/\.sndh$/,'.vgm')}`]);
  expect(parse(Object.values(entries)[0]).loopTime).toBe(5513);
});

interface SwitchObservation {
  phase: string; after: string; value: number; afterValue: number;
  workers: number; afterWorkers: number; stops: number; afterStops: number; sameLog: boolean;
}
test('switch during live conversion and analysis without stopping workers, then switch after cancellation',async ({page:p},info)=>{
  await p.addInitScript(()=>{
    const counts={workers:0,stops:0};
    Object.assign(window,{workerCounts:counts});
    window.Worker = class extends Worker {
      constructor(...args: ConstructorParameters<typeof Worker>) { super(...args); counts.workers++; }
      terminate() { counts.stops++; super.terminate(); }
    };
  });
  await p.setViewportSize({width:1220,height:900});
  await p.goto('./');
  await p.locator('#files').setInputFiles(upload('Melody.sndh',melody));
  await expect(p.locator('#convert')).toBeEnabled();
  async function observe(cancel: boolean) {
    await p.evaluate(cancel=>{
      const status = document.querySelector('#status')!;
      const bar = document.querySelector<HTMLProgressElement>('#progress')!;
      const console = document.querySelector('#console')!;
      const counts = (window as unknown as {workerCounts:{workers:number;stops:number}}).workerCounts;
      const observations: SwitchObservation[] = [];
      Object.assign(window,{observations});
      const observer = new MutationObserver(()=>{
        const phase = status.firstElementChild?.textContent ?? '';
        const converting = observations.length===0 && phase.startsWith('Converting file') && bar.value>0;
        const analyzing = observations.length===1 && phase.startsWith('ループ解析中');
        if (!converting && !analyzing) return;
        const {workers,stops} = counts, value = bar.value, before = console.textContent;
        document.querySelector<HTMLButtonElement>(`[data-language="${converting ? 'ja' : 'en'}"]`)!.click();
        observations.push({phase,after:status.firstElementChild!.textContent!,value,afterValue:bar.value,
          workers,afterWorkers:counts.workers,stops,afterStops:counts.stops,sameLog:before===console.textContent});
        if (analyzing) {
          observer.disconnect();
          if (cancel) document.querySelector<HTMLButtonElement>('#cancel')!.click();
        }
      });
      observer.observe(status,{childList:true,subtree:true});
      observer.observe(bar,{attributes:true,attributeFilter:['value']});
    },cancel);
  }
  const counters = () => p.evaluate(()=>(window as unknown as {workerCounts:{workers:number;stops:number}}).workerCounts);
  const initial = await counters();
  await observe(false);
  const result = await download(p);
  const observations = await p.evaluate(()=>(window as unknown as {observations:SwitchObservation[]}).observations);
  expect(observations.map(x=>[x.phase,x.after])).toEqual([
    ['Converting file 1/1:','変換中 1/1：'],['ループ解析中 1/1：','Analyzing loop 1/1:'],
  ]);
  for (const x of observations) {
    expect(x.value).toBeGreaterThan(0);
    expect([x.afterValue,x.workers,x.afterWorkers,x.stops,x.afterStops,x.sameLog])
      .toEqual([x.value,initial.workers+1,initial.workers+1,initial.stops,initial.stops,true]);
  }
  expect(await counters()).toEqual({workers:initial.workers+2,stops:initial.stops+2});
  await setLanguage(p,'ja');
  await expect(status(p)).toHaveText('ファイル：1件成功、0件警告、0件失敗。');
  await capture(p,info,'japanese-completed');
  expect(await download(p,'download')).toEqual(result);
  await setLanguage(p,'en');
  await observe(true);
  let attempts = 0;
  p.on('download',()=>attempts++);
  await p.locator('#convert').click();
  await expect(status(p)).toHaveText('Cancelled.');
  await expect(p.locator('#console')).toContainText('[INFO] Cancelled by user.');
  const before = await log(p), stopped = await counters();
  await setLanguage(p,'ja');
  await expect(status(p)).toHaveText('キャンセルしました。');
  await expect(p.locator('#rows td[data-state]')).toHaveText('キャンセル');
  await expect(p.locator('#download')).toBeDisabled();
  expect(await log(p)).toBe(before);
  expect(await counters()).toEqual({workers:initial.workers+3,stops:initial.stops+3});
  expect(await counters()).toEqual(stopped);
  expect(attempts).toBe(0);
});

test('English and Japanese produce identical VGM, VGZ, paths and English logs for mixed results',async ({page:p})=>{
  await p.goto('./');
  const inputs = [
    upload('Collection.zip',zipSync({
      '作者/Album/Melody.sndh':melody,'Other/Melody.sndh':melody,
      'Other/DMA.sndh':fixture({dma:true,silent:true}),'../Unsafe.sndh':fixture(),
    })),
    upload('Broken.sndh',Uint8Array.of(0)),
    upload('Broken.zip',Uint8Array.of(0)),
  ];
  const normalize = (text: string | null) => text?.replace(/S2V_\d{14}\.zip/g,'S2V_TIMESTAMP.zip')
    .replace(/(Generated \d+ bytes in |stored writes; analysis )[0-9.]+ s/g,'$1TIME s');
  for (const format of ['vgm','vgz']) {
    await p.locator('#format').selectOption(format);
    const results = [];
    for (const lang of ['en','ja'] as const) {
      await setLanguage(p,lang);
      await p.locator('#debug').uncheck();
      await p.locator('#files').setInputFiles(inputs);
      if (lang==='ja') await expect(status(p)).toContainText('ZIP入力：1件の読み込み失敗、1曲を除外。');
      const saved = await download(p);
      const entries = unzipSync(saved.bytes);
      expect(Object.keys(entries).sort()).toEqual([`Other/DMA.${format}`,`Other/Melody.${format}`,`作者/Album/Melody.${format}`].sort());
      for (const [path,bytes] of Object.entries(entries)) {
        const result = parse(bytes,false);
        expect(result.tags[9]).toBe('SNDH2VGM v0.2.3');
        expect(result.loopTime).toBe(path.includes('Melody') ? 300 : -1);
        if (path.includes('Melody')) expect(result.t).toBe(226091);
      }
      await expect(status(p)).toContainText(lang==='ja' ? 'ファイル：2件成功、1件警告、1件失敗。' : 'Files : 2 done, 1 warnings, 1 failed.');
      await expect(p.locator('#progress')).toHaveAttribute('data-result','failure');
      await expect(p.locator('#console')).toContainText(`[ OK ] 作者/Album/Melody.${format} (Duration: 5.127 s, loop:`);
      await expect(p.locator('#console')).toContainText(`[WARN] Other/DMA.${format} (Duration:`);
      await expect(p.locator('#console')).toContainText('[FAIL] Broken.sndh:');
      await expect(p.locator('#console')).toContainText('Files : 2 done, 1 warnings, 1 failed.');
      const normal = normalize(await log(p));
      await p.locator('#debug').check();
      await expect(p.locator('#console')).toContainText('Detecting PSG loop:');
      const debug = await log(p);
      const automatic: string[] = [];
      const onDownload = (event: Download) => automatic.push(event.suggestedFilename());
      p.on('download',onDownload);
      await setLanguage(p,lang==='en' ? 'ja' : 'en');
      await expect(p.locator('#download')).toHaveText(`Download ${saved.name}`);
      await expect(p.locator('#download')).toBeEnabled();
      await expect(p.locator('#debug')).toBeChecked();
      await expect(p.locator('#download-note')).toHaveText(lang==='en'
        ? '3ファイルを出力しました。詳細はConsoleを確認してください。' : '3 files exported. Check console for details.');
      expect(await log(p)).toBe(debug);
      expect(await download(p,'download')).toEqual(saved);
      expect(automatic).toEqual([saved.name]);
      p.off('download',onDownload);
      results.push({entries,normal,debug:normalize(debug)});
    }
    expect(results[1]).toEqual(results[0]);
  }
});

test('Japanese warning and failure summaries fit narrow screens and keep English diagnostics',async ({page:p},info)=>{
  await p.setViewportSize({width:1220,height:900});
  await p.goto('./?lang=ja');
  await p.locator('#files').setInputFiles(upload('DMA.sndh',fixture({dma:true,silent:true})));
  const saved = await download(p);
  await expect(status(p)).toHaveText('ファイル：0件成功、1件警告、0件失敗。');
  await expect(p.locator('#progress')).toHaveAttribute('data-result','warning');
  await expect(p.locator('#rows td[data-state]')).toHaveAttribute('title','警告：無音の可能性があるPSG出力を含みます');
  await capture(p,info,'japanese-warning');
  await p.setViewportSize({width:320,height:800});
  await expect(p.locator('#download-note')).toHaveText('1ファイルを出力しました。詳細はConsoleを確認してください。');
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await expect(p.locator('#console')).toContainText('exported PSG may be silent.');
  await setLanguage(p,'en');
  await expect(p.locator('#rows td[data-state]')).toHaveText('Warning');
  expect(await download(p,'download')).toEqual(saved);
  await setLanguage(p,'ja');
  await p.locator('#files').setInputFiles(upload('Broken.zip',Uint8Array.of(0)));
  await expect(status(p)).toHaveText('ZIP入力：1件の読み込み失敗、0曲を除外。 詳細はConsoleを確認してください。');
  await expect(p.locator('#console')).toContainText('[FAIL] Broken.zip:');
  await setLanguage(p,'en');
  await expect(status(p)).toHaveText('ZIP input: 1 failed archive(s), 0 rejected song(s). See console.');
  expect(await p.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});

test('100 Japanese paths convert in Japanese with bounded layout, progress and one ZIP download',async ({page:p})=>{
  await p.setViewportSize({width:390,height:800});
  await p.goto('./?lang=ja');
  await p.locator('#loop').selectOption('none');
  const raw = fixture();
  const files = Object.fromEntries(Array.from({length:100},(_,i)=>[
    `作者/作品/曲 ${i} ${'長いファイル名'.repeat(8)}.sndh`,raw
  ]));
  await p.locator('#files').setInputFiles(upload('作品集.zip',zipSync(files)));
  await expect(p.locator('#convert')).toBeEnabled({timeout:30_000});
  await expect(p.locator('#rows tr')).toHaveCount(100);
  const layout = await p.locator('.scroll').evaluate(el=>({
    overflow:el.scrollWidth-el.clientWidth,height:el.clientHeight,content:el.scrollHeight,
    row:el.querySelector('tbody tr')!.getBoundingClientRect().height,
  }));
  expect(layout.overflow).toBe(0);
  expect(layout.height).toBeLessThan(layout.content);
  expect(layout.row).toBeLessThanOrEqual(60);
  await p.evaluate(()=>{
    const bar = document.querySelector<HTMLProgressElement>('#progress')!;
    const status = document.querySelector('#status')!;
    const progress: {value:number;label:string}[] = [];
    Object.assign(window,{progressSamples:progress});
    const observer = new MutationObserver(()=>progress.push({value:bar.value,label:status.textContent!}));
    observer.observe(bar,{attributes:true,attributeFilter:['value']});
    observer.observe(status,{childList:true,subtree:true});
  });
  let attempts = 0;
  p.on('download',()=>attempts++);
  const {bytes} = await download(p);
  const samples = await p.evaluate(()=>(window as unknown as {progressSamples:{value:number;label:string}[]}).progressSamples);
  expect(samples.some(sample=>sample.label.startsWith('変換中') && sample.value>0 && sample.value<.98)).toBe(true);
  expect(samples.some(sample=>sample.label==='ZIP生成中…' && sample.value>=.98 && sample.value<1)).toBe(true);
  expect(samples.every((sample,i)=>i===0 || sample.value>=samples[i-1].value)).toBe(true);
  expect(Object.keys(unzipSync(bytes)).sort()).toEqual(Object.keys(files).map(name=>name.replace(/\.sndh$/,'.vgz')).sort());
  expect(attempts).toBe(1);
  await expect(status(p)).toHaveText('ファイル：100件成功、0件警告、0件失敗。');
  await expect(p.locator('#progress')).toHaveAttribute('data-result','success');
  await expect(p.locator('#console span[data-level=" OK "]')).toHaveCount(101);
  await expect(p.locator('#console')).toContainText('Files : 100 done, 0 warnings, 0 failed.');
});
