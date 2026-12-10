// Makes the empty level files a declaration names (amigo/decl/*.json).
// Only files that do not exist yet: it never overwrites code, and never touches a pinned level.
// Usage: node amigo/tools/mkstubs.mjs        (from the repo root)
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const C_TYPES = { u8: 'uint8_t', u16: 'uint16_t', s16: 'int16_t', 'u8*': 'uint8_t *', 'const u8*': 'const uint8_t *', 'track*': 'const uint16_t *', 's16*': 'const int16_t *' };
const ctype = t => C_TYPES[t] ?? t;

function cStub(d) {
    const args = d.inputs.map(p => `${ctype(p.type)}${ctype(p.type).endsWith('*') ? '' : ' '}${p.name}`).join(', ');
    return `/*
 * ${d.name}: ${d.summary}
 * C level, empty. Made from amigo/decl/${d.name}.json: the interface lives there.
 *
${d.inputs.map(p => ` * in   ${p.name} (${p.reg}): ${p.note ?? p.type}`).join('\n')}
 * out  ${d.output ? d.output.reg + ': ' + d.output.type : 'nothing (writes memory)'}
${d.limits.map(l => ` * limit  ${l}`).join('\n')}
 */
#include <stdint.h>

${d.output ? ctype(d.output.type) : 'void'} ${d.levels.c.symbol}(${args});
`;
}
const MAKERS = { c: cStub };

for (const f of readdirSync('amigo/decl').filter(f => f.endsWith('.json'))) {
    const d = JSON.parse(readFileSync('amigo/decl/' + f, 'utf8'));
    for (const [level, info] of Object.entries(d.levels)) {
        if (info.pinned) { console.log(`${d.name}: ${level} is pinned, not touched`); continue; }
        if (existsSync(info.file)) continue;
        if (!MAKERS[level]) { console.log(`${d.name}: no stub maker for ${level} (${info.file} missing)`); continue; }
        mkdirSync(dirname(info.file), { recursive: true });
        writeFileSync(info.file, MAKERS[level](d));
        console.log(`${d.name}: made ${info.file}`);
    }
}
