/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  test: {
    // Node environment on purpose: the chip core must run headless (no DOM).
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
