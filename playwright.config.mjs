import { defineConfig } from '@playwright/test';
const port = 4183;
export default defineConfig({
  testDir: './tests/visual',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  updateSnapshots: 'none',
  reporter: [['list'], ['html', {open: 'never'}]],
  outputDir: 'test-results',
  snapshotPathTemplate: '{testDir}/baselines/{platform}/{projectName}/{testFilePath}/{arg}{ext}',
  expect: { timeout: 10_000, toHaveScreenshot: {
    animations: 'disabled', caret: 'hide', scale: 'css', threshold: 0.1, maxDiffPixelRatio: 0.001,
  } },
  use: { baseURL: `http://127.0.0.1:${port}`, browserName: 'chromium',
    locale: 'en-US', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce',
    serviceWorkers: 'block', deviceScaleFactor: 1,
    trace: 'retain-on-failure', screenshot: 'only-on-failure',
  },
  webServer: {command: 'node tests/visual/start-server.mjs', url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false, timeout: 90_000, stdout: 'ignore', stderr: 'pipe'},
  projects: [
    {name:'mobile', testMatch:'**/screens.spec.mjs', use:{viewport:{width:390,height:844},isMobile:true,hasTouch:true}},
    {name:'tablet', testMatch:'**/screens.spec.mjs', use:{viewport:{width:768,height:1024},hasTouch:true}},
    {name:'desktop', testMatch:'**/screens.spec.mjs', use:{viewport:{width:1440,height:900}}},
    {name:'live-flow', testMatch:['**/live.spec.mjs','**/regressions.spec.mjs','**/app.spec.mjs','**/encryption.spec.mjs','**/invites.spec.mjs'], use:{viewport:{width:1440,height:900}}},
  ],
});
