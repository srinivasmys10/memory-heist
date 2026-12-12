// Regenerates the PWA icons in public/ from public/icon.svg:  npm run icons
// Output names match the manifest in vite.config.ts (minimal-2023 preset).
import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

const background = '#0b1020';

export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: {
    ...minimal2023Preset,
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background, fit: 'contain' } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background, fit: 'contain' } },
  },
  images: ['public/icon.svg'],
});
