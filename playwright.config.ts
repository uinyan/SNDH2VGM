import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'tests',testMatch:['gui.spec.ts','i18n.spec.ts'],timeout:60000,
  retries:process.env.CI ? 2 : 0,
  workers:process.env.CI ? 1 : 2,
  reporter:process.env.CI ? [['list'],['json',{outputFile:'test-results/report.json'}]] : 'list',
  use:{
    baseURL:'http://127.0.0.1:4175/converter/',
    locale:'en-US',
    screenshot:process.env.CI ? 'only-on-failure' : 'off',
    // Keep failed attempts without collecting source files or network bodies.
    trace:process.env.CI ? {mode:'retain-on-failure',sources:false,snapshots:false,screenshots:false} : 'off',
  },
  projects:['chromium','firefox','webkit'].map(browserName=>({name:browserName,use:{browserName:browserName as 'chromium'|'firefox'|'webkit'}})),
  webServer:{command:'npx vite preview --base=/converter/ --host 127.0.0.1 --port 4175 --strictPort',
    url:'http://127.0.0.1:4175/converter/',reuseExistingServer:false}
});
