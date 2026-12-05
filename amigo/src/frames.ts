/*
 * Frame loop: Amigo owns the emulator's frame hook.
 * - every frame (vertical blank): onFrame(), which writes the next frame
 * - god step: run exactly one emulator frame now, with the hook quiet,
 *   so a frame written by JS is drawn without anything else changing it.
 */
import type { EmuWindow } from './vamigahook';

export interface FrameLoop {
    /** True once setup has run (first frame after boot). */
    readonly ready: boolean;
    /** Runs one emulator frame now without calling onFrame (god mode scrubbing). */
    stepQuiet(): void;
}

export function frameLoop(w: EmuWindow, setup: () => void, onFrame: () => void): FrameLoop {
    let ready = false, quiet = false;
    w.vAmigaHook.onFrame(() => {
        if (quiet) return;
        if (!ready) { setup(); ready = true; }
        onFrame();
    });
    return {
        get ready() { return ready; },
        stepQuiet() {
            quiet = true;
            try { w.Module._wasm_execute_one_frame(); } finally { quiet = false; }
        },
    };
}
