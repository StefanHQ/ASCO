/*
 * Scope: cuts one function's code out of a source file that may hold several,
 * so a code view shows only that function and the helpers its declaration names.
 * Its hash tells whether a level's code changed since it was verified. Used by
 * the test pages and by the node tools (amigo/tools/stamp.mjs), so it is plain
 * TS with no imports but types.
 */
import type { Level } from './decl';

const trimBlank = (lines: string[]) => {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines;
};

/** asm: a block runs from a label (with the comment lines right above it) to the next label's block. */
function asmBlocks(src: string): Map<string, string> {
    const lines = src.split('\n');
    const starts: { name: string; at: number }[] = [];
    lines.forEach((l, i) => {
        const m = /^([A-Za-z_]\w*):/.exec(l);
        if (!m) return;
        let at = i;
        while (at > 0 && lines[at - 1].startsWith(';') && !lines[at - 1].startsWith('; ---')) at--;
        starts.push({ name: m[1], at });
    });
    const out = new Map<string, string>();
    starts.forEach((s, i) => {
        const end = i + 1 < starts.length ? starts[i + 1].at : lines.length;
        out.set(s.name, trimBlank(lines.slice(s.at, end)).join('\n'));
    });
    return out;
}

/** TS: a function runs to the first line that is just "}"; a const to the line that ends it. */
function tsBlock(src: string, name: string): string | null {
    const lines = src.split('\n');
    const i = lines.findIndex(l => new RegExp('^(export )?(function|const) ' + name + '\\b').test(l));
    if (i < 0) return null;
    let at = i;
    while (at > 0 && /^(\/\*\*|\/\/| \*)/.test(lines[at - 1])) at--;
    let end = i;
    if (/^(export )?function /.test(lines[i])) { while (end < lines.length - 1 && lines[end] !== '}') end++; }
    else { while (end < lines.length - 1 && !/;\s*$/.test(lines[end])) end++; }
    return lines.slice(at, end + 1).join('\n');
}

/** The code of the named symbols, in the order given. C shows the whole file for now. */
export function scopeOf(src: string, level: Level, symbols: readonly string[]): string {
    if (level === 'c') return src.trimEnd();
    const asm = level === 'asm' ? asmBlocks(src) : null;
    return symbols.map(s => (asm ? asm.get(s) : tsBlock(src, s)) ?? `(${s}: not found)`).join('\n\n');
}

/** FNV-1a, 32 bits, of the scope's code (trailing spaces ignored), as 8 hex digits. */
export function hashScope(code: string): string {
    const text = code.split('\n').map(l => l.trimEnd()).join('\n').trim();
    let h = 0x811C9DC5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
}
