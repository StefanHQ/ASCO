// Records that a level of a function passed the compare: writes its stamp into
// the declaration (amigo/decl/<name>.json, levels.<level>.verified) with the
// hash of the level's code and of the owner's code. The page then shows the
// level as "current" until either code changes ("changed" / "stale").
// Run it only after the compare in the test page passed for this level: the
// page shows the command when it is due.
// Usage (repo root): node amigo/tools/stamp.mjs <function> <level>
import { readFileSync, writeFileSync } from 'node:fs';
import { scopeOf, hashScope } from '../src/scope.ts';

const [name, level] = process.argv.slice(2);
if (!name || !level) { console.error('usage: node amigo/tools/stamp.mjs <function> <ts|c|asm>'); process.exit(1); }
const file = `amigo/decl/${name}.json`;
const d = JSON.parse(readFileSync(file, 'utf8'));
const info = d.levels[level];
if (!info) { console.error(`${name}: no level "${level}"`); process.exit(1); }
if (level === d.owner) { console.error(`${name}: ${level} is the owner; the other levels are verified against it`); process.exit(1); }
if (info.state === 'empty') { console.error(`${name}: ${level} is empty: nothing to verify`); process.exit(1); }

const hash = l => hashScope(scopeOf(readFileSync(d.levels[l].file, 'utf8'), l, d.levels[l].scope));
info.verified = { owner: hash(d.owner), self: hash(level), date: new Date().toISOString().slice(0, 10) };
writeFileSync(file, JSON.stringify(d, null, 2) + '\n');
console.log(`${name} ${level}: verified against ${d.owner} #${info.verified.owner} (own code #${info.verified.self})`);
