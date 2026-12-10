/*
 * The project: a real folder on this computer, opened through the browser's folder
 * access (Chrome and Edge; Safari and Firefox can't write to folders). Layout:
 *   project.json     the project's own settings
 *   proto/           sources: paint documents (.paint), sounds. The demo never reads these.
 *   demo/img/        pictures exported from proto for god mode (derived: rebuilt, never edited)
 *   demo/scenes/     demo scenes (.scene)
 *   demo/snd/        songs the demo plays (.mod)
 *   disk/            what the Amiga loads in asm mode (later)
 * The folder is remembered: on the next visit it opens again, or after one click when
 * the browser asks for permission again.
 * Paths here are always relative to the project folder, with '/' between the parts.
 */
import { kvGet, kvSet } from './pfile';

type Dir = FileSystemDirectoryHandle;
interface Permissions { queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>; requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>; }
type Picker = (o?: { id?: string; mode?: 'readwrite' }) => Promise<Dir>;
const picker = (): Picker | undefined => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker;
const entries = (d: Dir) => (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();

export const LAYOUT = ['proto', 'demo', 'demo/img', 'demo/scenes', 'demo/snd', 'disk'];
export interface Entry { path: string; name: string; kind: 'file' | 'dir'; depth: number; }

export const proj = {
    dir: null as Dir | null,
    name: '',
    tree: [] as Entry[],
    closed: new Set<string>(),                       // folders closed in the tree
    /** A remembered folder that needs the browser's permission again (one click). */
    waiting: null as Dir | null,
    /** A folder with files but no project.json: make it a project? */
    confirm: null as Dir | null,
    msg: '',
};
export const supported = (): boolean => typeof window !== 'undefined' && !!picker();

let version = 0;
const subs = new Set<() => void>();
export const subscribe = (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const getVersion = () => version;
function changed(): void { version++; for (const fn of subs) fn(); }
function say(m: string): void { proj.msg = m; changed(); }

// --- files ---
async function dirAt(path: string, create: boolean): Promise<Dir> {
    let d = proj.dir!;
    for (const part of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
    return d;
}
const split = (path: string) => { const i = path.lastIndexOf('/'); return { dir: i < 0 ? '' : path.slice(0, i), name: path.slice(i + 1) }; };
export async function exists(path: string): Promise<boolean> {
    if (!proj.dir) return false;
    try { const { dir, name } = split(path); await (await dirAt(dir, false)).getFileHandle(name); return true; } catch { return false; }
}
export async function readFile(path: string): Promise<File> {
    const { dir, name } = split(path);
    return (await (await dirAt(dir, false)).getFileHandle(name)).getFile();
}
export async function readText(path: string): Promise<string> { return (await readFile(path)).text(); }
/** Writes a file (its folders are made when missing). The tree is listed again afterwards. */
export async function writeFile(path: string, data: Blob | string): Promise<void> {
    const { dir, name } = split(path);
    const w = await (await (await dirAt(dir, true)).getFileHandle(name, { create: true })).createWritable();
    await w.write(data); await w.close();
    await refresh();
    for (const fn of onWrite) fn(path);
}
const onWrite = new Set<(path: string) => void>();
/** Called after a file was written (an exported picture a scene shows is read again). */
export function whenWritten(fn: (path: string) => void): void { onWrite.add(fn); }
export async function removeFile(path: string): Promise<void> {
    const { dir, name } = split(path);
    await (await dirAt(dir, false)).removeEntry(name);
    await refresh();
}
/** A file name in `dir` that is not taken yet: stem.ext, stem-2.ext, ... */
export async function freeName(dir: string, stem: string, ext: string): Promise<string> {
    for (let n = 1; ; n++) { const name = stem + (n > 1 ? '-' + n : '') + ext; if (!(await exists(dir + '/' + name))) return name; }
}
/** The files directly in a project folder (names only). */
export async function list(dir: string): Promise<string[]> {
    if (!proj.dir) return [];
    try { const out: string[] = []; for await (const h of entries(await dirAt(dir, false))) if (h.kind === 'file') out.push(h.name); return out.sort(); } catch { return []; }
}

/** Lists the whole folder again, folders first, hidden files left out. */
export async function refresh(): Promise<void> {
    if (!proj.dir) { proj.tree = []; changed(); return; }
    const out: Entry[] = [];
    const walk = async (d: Dir, path: string, depth: number) => {
        const kids: FileSystemHandle[] = [];
        for await (const h of entries(d)) if (!h.name.startsWith('.')) kids.push(h);
        kids.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1));
        for (const h of kids) {
            if (out.length >= 2000) return;
            const p = path ? path + '/' + h.name : h.name;
            out.push({ path: p, name: h.name, kind: h.kind === 'directory' ? 'dir' : 'file', depth });
            if (h.kind === 'directory' && depth < 6) await walk(h as Dir, p, depth + 1);
        }
    };
    try { await walk(proj.dir, '', 0); } catch (e) { say('the folder could not be read: ' + (e as Error).message); }
    proj.tree = out;
    changed();
}

// --- opening ---
/** Makes the folder the project: adds the missing folders and project.json (nothing is changed or removed). */
async function use(d: Dir): Promise<void> {
    proj.dir = d; proj.name = d.name; proj.waiting = null; proj.confirm = null;
    for (const f of LAYOUT) await dirAt(f, true);
    if (!(await exists('project.json'))) {
        const w = await (await d.getFileHandle('project.json', { create: true })).createWritable();
        await w.write(JSON.stringify({ format: 'asco-project', version: 1, name: d.name }, null, 2) + '\n'); await w.close();
    }
    await kvSet('project', d).catch(() => { /* not remembered: it still works this visit */ });
    await refresh();
    say('project ' + d.name);
    for (const fn of onOpen) fn();
}
const onOpen = new Set<() => void>();
/** Called each time a project is opened (the paint store uses it to look for its document there). */
export function whenOpened(fn: () => void): void { onOpen.add(fn); }

/** Asks for a folder. An empty folder, or one with project.json, becomes the project at once; any other one is asked about first. */
export async function openProject(): Promise<void> {
    const pick = picker();
    if (!pick) { say('this browser cannot open folders: use Chrome or Edge'); return; }
    let d: Dir;
    try { d = await pick({ id: 'asco-project', mode: 'readwrite' }); } catch { return; }     // cancelled
    await openDir(d);
}
/** The same as openProject, for a folder already in hand (tests use the browser's private folder). */
export async function openDir(d: Dir): Promise<void> {
    let empty = true, isProject = false;
    for await (const h of entries(d)) { if (h.name === 'project.json') isProject = true; if (!h.name.startsWith('.')) empty = false; }
    if (isProject || empty) await use(d);
    else { proj.confirm = d; changed(); }
}
export async function confirmProject(yes: boolean): Promise<void> {
    const d = proj.confirm;
    proj.confirm = null; changed();
    if (yes && d) await use(d);
}
/** The remembered folder, after the browser asked again (needs a click). */
export async function reopen(): Promise<void> {
    const d = proj.waiting;
    if (!d) return;
    try { if (await (d as unknown as Permissions).requestPermission({ mode: 'readwrite' }) === 'granted') await use(d); else say('no permission for ' + d.name); }
    catch (e) { say('could not open ' + d.name + ': ' + (e as Error).message); }
}
export async function closeProject(): Promise<void> {
    proj.dir = null; proj.name = ''; proj.tree = []; proj.waiting = null;
    await kvSet('project', undefined).catch(() => { /* nothing to forget */ });
    say('project closed');
    for (const fn of onOpen) fn();
}
export function toggleFolder(path: string): void { if (proj.closed.has(path)) proj.closed.delete(path); else proj.closed.add(path); changed(); }

// the folder from the last visit
if (typeof indexedDB !== 'undefined') {
    kvGet<Dir>('project').then(async d => {
        if (!d || proj.dir) return;
        const state = await (d as unknown as Permissions).queryPermission({ mode: 'readwrite' }).catch(() => 'denied' as PermissionState);
        if (state === 'granted') await use(d); else { proj.waiting = d; changed(); }
    }).catch(() => { /* nothing remembered */ });
}
