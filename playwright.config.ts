import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir:'tests',testMatch:'gui.spec.ts',timeout:60000,workers:2,
  use:{baseURL:'http://127.0.0.1:4175/converter/'},
  projects:['chromium','firefox','webkit'].map(browserName=>({name:browserName,use:{browserName:browserName as 'chromium'|'firefox'|'webkit'}})),
  webServer:{command:'npx vite preview --base=/converter/ --host 127.0.0.1 --port 4175 --strictPort',
    url:'http://127.0.0.1:4175/converter/',reuseExistingServer:false}
});
