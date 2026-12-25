import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // True while Netlify builds the site. The emulator switch (src/lib/db/emulator.ts) is refused then.
  define: { __NETLIFY_BUILD__: JSON.stringify(process.env.NETLIFY === 'true') },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // tests/e2e holds Playwright specs, which run with the e2e script, not vitest.
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
    css: false,
    // Page tests type and click a lot. Shared CI runners can be 5 times slower than a laptop.
    testTimeout: 20_000,
  },
});
