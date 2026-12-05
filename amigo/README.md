# Amigo

The lean core of ASCO: drives the emulated Amiga (vAmigaHook) from JavaScript.

- `src/amigo.ts`: boot, memory map (`MAP`), register names (`REG`), copper list builder, blits, chunky to planar, host status
- `src/vamigahook.ts`: types for the emulator page's API, so every call into it is checked
- `host/host.s`: the 68000 host on a boot block; takes over the machine, runs CPU blits, reports beam lines
- `tools/mkadf.mjs`: wraps the assembled host into a bootable `.adf`; `tools/fetch-emu.sh`: fetches the emulator
