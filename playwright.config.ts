import { defineConfig, devices } from '@playwright/test';

// Без UTF-8 локалі Chromium зберігає файл із кириличною назвою як «download».
if (!process.env.LANG) process.env.LANG = 'C.UTF-8';

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173/',
    trace: 'off',
    locale: 'uk-UA',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
    { name: 'pixel7', use: { ...devices['Pixel 7'] } },
  ],
  // тестуємо зібраний сайт — той самий, що піде на GitHub Pages
  webServer: {
    command: 'npm run build && npx vite preview',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
