// Vite builds the test pages from tests/ into site/tests/.
// public/ (not in git) holds files copied as they are: the emulator
// (public/emu, from `npm run emu`) and the host disk (public/host.adf,
// built by vasm in CI).
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
    root: 'tests',
    base: './',
    publicDir: resolve(__dirname, 'public'),
    build: {
        outDir: resolve(__dirname, 'site/tests'),
        emptyOutDir: true,
        target: 'es2022',
        rollupOptions: {
            input: {
                test1: resolve(__dirname, 'tests/index.html'),
                test2: resolve(__dirname, 'tests/test2.html'),
            },
        },
    },
});
