// Records that a level of a function passed the compare: writes its stamp into
// the declaration (amigo/decl/<name>.json, levels.<level>.verified) with the
// hash of the level's code and of the owner's code. The page then shows the
// level as "current" until either code changes ("changed" / "stale").
// A variant is named <function>.<variant>: its stamp goes into the variant,
// and its owner is its TS level.
// Run it only after the compare in the test page passed for this level: the
// page shows the command when it is due.
// Usage (repo root): node amigo/tools/stamp.mjs <function>[.<variant>] <level>
import { readFileSync, writeFileSync } from 'node:fs';
import { scopeOf, hashScope } from '../src/scope.ts';

const [name, level] = process.argv.slice(2);
if (!name || !level) { console.error('usage: node amigo/tools/stamp.mjs <function>[.<variant>] <ts|c|asm>'); process.exit(1); }
const [base, variant] = name.split('.');
const file = `amigo/decl/${base}.json`;
const d = JSON.parse(readFileSync(file, 'utf8'));
const unit = variant ? d.variants?.[variant] : d;
if (!unit) { console.error(`${base}: no variant "${variant}"`); process.exit(1); }
const owner = variant ? 'ts' : d.owner;
const info = unit.levels[level];
if (!info) { console.error(`${name}: no level "${level}"`); process.exit(1); }
if (level === owner) { console.error(`${name}: ${level} is the owner; the other levels are verified against it`); process.exit(1); }
if (info.state === 'empty') { console.error(`${name}: ${level} is empty: nothing to verify`); process.exit(1); }

const hash = l => hashScope(scopeOf(readFileSync(unit.levels[l].file, 'utf8'), l, unit.levels[l].scope));
info.verified = { owner: hash(owner), self: hash(level), date: new Date().toISOString().slice(0, 10) };
writeFileSync(file, JSON.stringify(d, null, 2) + '\n');
console.log(`${name} ${level}: verified against ${owner} #${info.verified.owner} (own code #${info.verified.self})`);
