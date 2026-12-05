/*
 * Types for the emulator page (vAmigaHook, bundled into the site).
 * Types only: nothing here runs. They describe window.vAmigaHook and the
 * few vAmigaWeb functions Amigo calls, so TypeScript checks those calls.
 * Source of truth: StefanHQ/vAmigaHook, js/vAmiga_hook.js and main.cpp.
 */

/** window.vAmigaHook: read and write the running Amiga. */
export interface VAmigaHook {
    readonly SLOW_BASE: number;
    /** Chip RAM as a live view into the emulator (index = Amiga address). */
    chip(): Uint8Array;
    slow(): Uint8Array;
    fast(): Uint8Array;
    /** Where autoconfig put fast RAM; 0 = not mapped in yet. */
    fastBase(): number;
    read8(addr: number): number;
    read16(addr: number): number;
    read32(addr: number): number;
    write8(addr: number, value: number): void;
    write16(addr: number, value: number): void;
    write32(addr: number, value: number): void;
    readBytes(addr: number, len: number): Uint8Array;
    writeBytes(addr: number, bytes: ArrayLike<number>): void;
    /** Big-endian 16-bit words, e.g. a copper list. */
    writeWords(addr: number, words: ArrayLike<number>): void;
    /** Custom chip register write with the side effects a CPU write has. */
    pokeReg(reg: number, value: number): void;
    peekReg(reg: number): number;
    /** The chip state the emulator holds, as text. */
    debug(): string;
    /** Called after every frame, in vertical blank. Returns "remove". */
    onFrame(callback: (frame: number) => void): () => void;
}

/** The Emscripten module of the emulator page (only what Amigo uses). */
export interface EmuModule {
    HEAPU8: Uint8Array;
    _wasm_hook_chip_size(): number;
    _wasm_execute_one_frame(): void;
    /** Address in HEAPU8 of the last finished picture: RGBA, 313 lines of HPIXELS. */
    _wasm_pixel_buffer(): number;
}

/** The emulator page's window, as seen from the parent page. */
export interface EmuWindow extends Window {
    vAmigaHook: VAmigaHook;
    Module: EmuModule;
    wasm_loadfile(name: string, data: Uint8Array, drive?: number): void;
    /** Settings as "KEY=value" lines; returns a problem text or "". */
    wasm_configure_multi(settings: string): string;
    /** JSON text: { address, size } of the snapshot in HEAPU8. */
    wasm_take_user_snapshot(): string;
    wasm_delete_user_snapshot(): void;
    wasm_halt(): void;
    wasm_run(): void;
    render_frame?: (now: number) => void;
    eval(code: string): unknown;
}
