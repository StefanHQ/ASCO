/*
 * Scope: cuts one function's code out of a source file that may hold several,
 * so a code view shows only that function and the helpers its declaration names.
 */
import type { Level } from '../../amigo/src/decl';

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
