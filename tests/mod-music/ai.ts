/*
 * AI keys (object level, one shot): one call to the Claude API writes all the
 * keys of one sprite. No dialogue: the model gets a context packet (what it may
 * know) plus the prompt, and must answer with one JSON object in a fixed shape
 * (structured outputs: the API holds the answer to the schema).
 * The answer is then checked against the same rules the editor uses (screen,
 * 12-bit colours, timeline) before it touches the scene.
 *
 * The API key stays in this browser (localStorage); the call goes straight from
 * the browser to the Claude API.
 */
import * as Amigo from '../../amigo/src/amigo';
import { SPRITE_SIZE } from '../../amigo/src/sprites';
import { EASES, type Ease, type Key, type Pos } from './keys';
import { IMG_NAMES, type ImgName } from './images';

export const MODEL = 'claude-sonnet-5-5';
const MAX_TOKENS = 32000;
const KEY_STORE = 'asco.claudeApiKey';

// --- the API key (this browser only) ---------------------------------------------
export function getApiKey(): string { try { return localStorage.getItem(KEY_STORE) ?? ''; } catch { return ''; } }
export function setApiKey(k: string): void {
    try { if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE); } catch { /* storage off */ }
}

// --- what the model may know ---------------------------------------------------------
export const X_MAX = Amigo.PIC_W - SPRITE_SIZE, Y_MAX = Amigo.PIC_H - SPRITE_SIZE;

const IMAGE_INFO: Record<ImgName, string> = {
    bubble: 'round soap bubble: rim in colour 1, a crescent inside in colour 2, a small highlight in colour 3, rest transparent',
    checker: '2 x 2 checkerboard of 8 x 8 squares in colour 1 and colour 2 (colour 3 unused)',
};

export interface Context {
    name: string;
    frames: number;                         // timeline length: frames 0 .. frames-1
    image: ImgName;
    sharesColoursWith: string | null;
    pos: { static: Pos } | { keys: Key<Pos>[] };
    colours: ({ static: number } | { keys: Key<number>[] })[];
    img: { static: ImgName } | { keys: Key<ImgName>[] };
}

const hex = (c: number) => '#' + c.toString(16).toUpperCase().padStart(3, '0');

const SYSTEM = `You animate one hardware sprite in ASCO, an editor for the Amiga 500 (OCS, PAL).
You answer once, only with one JSON object in the given shape. There is no dialogue and no feedback.

The world:
- Screen: ${Amigo.PIC_W} x ${Amigo.PIC_H} pixels, x to the right, y down. 50 frames a second.
- The sprite is ${SPRITE_SIZE} x ${SPRITE_SIZE} pixels with 3 colours (colour 1, 2, 3) plus transparent.
- Position x, y is the sprite's top-left pixel, whole pixels: x 0..${X_MAX}, y 0..${Y_MAX} keeps it fully on screen.
- Colours are 12-bit, written #RGB: one hex digit (0-F) per channel, 4096 colours in total.
- The image is one of: ${IMG_NAMES.map(n => `${n} (${IMAGE_INFO[n]})`).join('; ')}.

Keys:
- A key sets a value at a frame t (a whole number, 0 .. last frame). One key per frame at most per track.
- Before the first key a track holds the first key's value; after the last key, the last value.
- Between two keys the value moves from the first to the second. The first key's ease shapes it:
  linear = constant speed; in = starts slow, ends fast (cubic); out = starts fast, ends slow (cubic);
  inOut = slow at both ends (cubic); hold = keeps the first value until the next key, then jumps.
- Positions move in whole pixels. Each colour channel (R, G, B) moves on its own in whole steps of 0-F,
  so a slow fade between close colours shows as a few visible steps.
- The image track only jumps (hold): the image changes at each key.

Your answer:
- Return all five tracks: pos, col1, col2, col3, img. Each needs at least one key.
- A track that should stay as it is: copy its current keys exactly (same t, value and ease).
  A track with a static value (no keys): one key at t 0 with that value.
- The context below gives the sprite's current tracks and the timeline length.`;

/** The user message: the context packet, then the prompt. */
function userText(c: Context, prompt: string): string {
    const tr = <T>(x: { static: T } | { keys: Key<T>[] }, v: (y: T) => unknown) =>
        'static' in x ? { static: v(x.static) } : { keys: x.keys.map(k => ({ t: k.t, value: v(k.v), ease: k.ease })) };
    const packet = {
        sprite: c.name,
        timeline: { frames: c.frames, lastFrame: c.frames - 1, seconds: c.frames / 50 },
        coloursSharedWith: c.sharesColoursWith ?? 'nobody',
        current: {
            pos: tr(c.pos, p => p),
            col1: tr(c.colours[0], hex), col2: tr(c.colours[1], hex), col3: tr(c.colours[2], hex),
            img: tr(c.img, n => n),
        },
    };
    return 'Context:\n' + JSON.stringify(packet, null, 1) + '\n\nPrompt:\n' + prompt;
}

// --- the one tool: the shape of the answer ---------------------------------------------
// (rules the API may not take in a schema, such as minItems or a pattern, are in
// the descriptions; check() below enforces them anyway)
const tKey = { type: 'integer', description: 'frame, 0 .. last frame' };
const easeProp = { type: 'string', enum: EASES };
const colTrack = (n: number) => ({
    type: 'array', description: `keys of colour ${n}, at least one`,
    items: { type: 'object', required: ['t', 'rgb', 'ease'], additionalProperties: false,
        properties: { t: tKey, rgb: { type: 'string', description: '12-bit colour as #RGB, e.g. #6AE' }, ease: easeProp } },
});
const SCHEMA = {
    type: 'object', required: ['pos', 'col1', 'col2', 'col3', 'img'], additionalProperties: false,
    properties: {
        pos: { type: 'array', description: 'position keys, at least one',
            items: { type: 'object', required: ['t', 'x', 'y', 'ease'], additionalProperties: false,
                properties: { t: tKey, x: { type: 'integer' }, y: { type: 'integer' }, ease: easeProp } } },
        col1: colTrack(1), col2: colTrack(2), col3: colTrack(3),
        img: { type: 'array', description: 'image keys (always hold), at least one',
            items: { type: 'object', required: ['t', 'img'], additionalProperties: false,
                properties: { t: tKey, img: { type: 'string', enum: IMG_NAMES } } } },
    },
};

// --- checking the answer -------------------------------------------------------------
export interface AiKeys { pos: Key<Pos>[]; cols: Key<number>[][]; img: Key<ImgName>[]; }
export interface Checked { keys: AiKeys; fixes: number; }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Applies the editor's rules to the raw tool input: frames inside the timeline,
 * one key per frame (the last one wins), positions on screen, 12-bit colours,
 * known eases and images. Counts every value it had to change or drop.
 */
export function check(raw: unknown, frames: number): Checked {
    let fixes = 0;
    const o = (raw ?? {}) as Record<string, unknown>;
    const arr = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [];
    const num = (v: unknown, lo: number, hi: number): number | null => {
        if (typeof v !== 'number' || !isFinite(v)) return null;
        const r = clamp(Math.round(v), lo, hi);
        if (r !== v) fixes++;
        return r;
    };
    const ease = (v: unknown): Ease => { if (EASES.includes(v as Ease)) return v as Ease; fixes++; return 'linear'; };
    const keys = <T>(list: Record<string, unknown>[], val: (k: Record<string, unknown>) => T | null, ez: (k: Record<string, unknown>) => Ease): Key<T>[] => {
        const byT = new Map<number, Key<T>>();
        for (const k of list) {
            const t = num(k.t, 0, frames - 1), v = val(k);
            if (t === null || v === null) { fixes++; continue; }
            if (byT.has(t)) fixes++;
            byT.set(t, { t, v, ease: ez(k) });
        }
        return [...byT.values()].sort((a, b) => a.t - b.t);
    };
    const pos = keys<Pos>(arr(o.pos), k => {
        const x = num(k.x, 0, X_MAX), y = num(k.y, 0, Y_MAX);
        return x === null || y === null ? null : { x, y };
    }, k => ease(k.ease));
    const cols = ['col1', 'col2', 'col3'].map(n => keys<number>(arr(o[n]), k =>
        typeof k.rgb === 'string' && /^#?[0-9a-f]{3}$/i.test(k.rgb.trim()) ? parseInt(k.rgb.trim().replace('#', ''), 16) : null,
        k => ease(k.ease)));
    const img = keys<ImgName>(arr(o.img), k => IMG_NAMES.includes(k.img as ImgName) ? k.img as ImgName : null, () => 'hold');
    return { keys: { pos, cols, img }, fixes };
}

// --- the call ----------------------------------------------------------------------
export interface Result { checked: Checked; inTokens: number; outTokens: number; }

export async function run(c: Context, prompt: string, signal: AbortSignal): Promise<Result> {
    const key = getApiKey();
    if (!key) throw new Error('no API key: set it with ⚙ in the toolbar');
    const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal,
        headers: {
            'content-type': 'application/json',
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
            model: MODEL, max_tokens: MAX_TOKENS, system: SYSTEM,
            output_config: { format: { type: 'json_schema', schema: SCHEMA } },
            messages: [{ role: 'user', content: userText(c, prompt) }],
        }),
    });
    const body = await res.json().catch(() => null) as {
        error?: { message?: string }; stop_reason?: string;
        content?: { type: string; text?: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
    } | null;
    if (!res.ok) {
        const msg = body?.error?.message ?? res.statusText;
        throw new Error(res.status === 401 ? 'API key rejected (' + msg + ')' : 'API ' + res.status + ': ' + msg);
    }
    if (body?.stop_reason === 'max_tokens') throw new Error('answer too long (more than ' + MAX_TOKENS + ' tokens): try fewer keys');
    if (body?.stop_reason === 'refusal') throw new Error('the model refused this prompt');
    const text = body?.content?.find(b => b.type === 'text')?.text;
    let answer: unknown;
    try { answer = JSON.parse(text ?? ''); } catch { throw new Error('the answer is not JSON: ' + (text ?? '(empty)').slice(0, 120)); }
    return {
        checked: check(answer, c.frames),
        inTokens: body?.usage?.input_tokens ?? 0, outTokens: body?.usage?.output_tokens ?? 0,
    };
}
