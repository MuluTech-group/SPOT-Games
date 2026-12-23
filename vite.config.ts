/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // True while Netlify builds the site. The emulator switch (src/lib/db/emulator.ts) is refused then.
  define: { __NETLIFY_BUILD__: JSON.stringify(process.env.NETLIFY === 'true') },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Page tests type and click a lot. Shared CI runners can be 5 times slower than a laptop.
    testTimeout: 20_000,
  },
});
