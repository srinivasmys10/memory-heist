import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts so tests never load the PWA plugin.
// Tests target pure modules only (logic/, ui/layout.ts): no Phaser, no DOM.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
