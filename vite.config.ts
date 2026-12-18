// Vite builds the test pages from tests/ into site/tests/.
// public/ (not in git) holds files copied as they are: the emulator
// (public/emu, from `npm run emu`) and the host disk (public/host.adf,
// built by vasm in CI).
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

const sha = (process.env.GITHUB_SHA ?? (() => {
    try { return execSync('git rev-parse HEAD').toString().trim(); } catch { return 'local'; }
})()).slice(0, 7);

export default defineConfig({
    root: 'tests',
    base: './',
    publicDir: resolve(__dirname, 'public'),
    plugins: [react()],
    define: {
        __BUILD_SHA__: JSON.stringify(sha),
        __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
    },
    build: {
        outDir: resolve(__dirname, 'site/tests'),
        emptyOutDir: true,
        target: 'es2022',
        rollupOptions: {
            input: {
                codeLevels: resolve(__dirname, 'tests/06-code-levels.html'),
                blits: resolve(__dirname, 'tests/01-blits.html'),
                godScrub: resolve(__dirname, 'tests/02-god-scrub.html'),
                spriteKeys: resolve(__dirname, 'tests/03-sprite-keys.html'),
                aiKeys: resolve(__dirname, 'tests/04-ai-keys.html'),
                modMusic: resolve(__dirname, 'tests/05-mod-music.html'),
                maskFill: resolve(__dirname, 'tests/08-mask-fill.html'),
                vectorAsm: resolve(__dirname, 'tests/11-vector-asm.html'),
                mazeLine: resolve(__dirname, 'tests/09-maze-line.html'),
                mazeLive: resolve(__dirname, 'tests/10-maze-live.html'),
                mazeRoll: resolve(__dirname, 'tests/12-maze-roll.html'),
                index: resolve(__dirname, 'tests/index.html'),
            },
        },
    },
});
