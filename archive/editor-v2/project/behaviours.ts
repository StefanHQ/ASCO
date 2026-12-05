/* Behaviours (Cavalry style): procedural drivers attached to a numeric property.
 * Output o(t) is combined with the property's keyed/static value: add, multiply or replace.
 * On a real Amiga a behaviour is a precalculated table (sine or noise) read once per tick. */

export type BehaviourType = 'oscillator' | 'noise';
export type BehaviourMode = 'add' | 'multiply' | 'replace';
export type Wave = 'sine' | 'triangle' | 'square' | 'saw';

export interface BehaviourDoc {
  id: string;
  type: BehaviourType;
  mode: BehaviourMode;
  /** Oscillator wave shape. */
  wave?: Wave;
  /** Output = offset + amplitude · signal (signal is −1…1). */
  amplitude: number;
  offset: number;
  /** Cycles per second. */
  frequency: number;
  /** 0–1 of a cycle. */
  phase: number;
  /** Noise variation. */
  seed?: number;
  enabled?: boolean;
}

/** CPU cycles per behaviour per tick on a 68000: table lookup + scale + add. */
export const BEHAVIOUR_CYCLES = 28;

const TAU = Math.PI * 2;

function waveAt(w: Wave, x: number): number {
  const p = x - Math.floor(x); // 0..1
  switch (w) {
    case 'triangle': return 1 - 4 * Math.abs(p - 0.5);
    case 'square': return p < 0.5 ? 1 : -1;
    case 'saw': return 2 * p - 1;
    default: return Math.sin(p * TAU);
  }
}

/** Smooth 1D value noise, −1…1, deterministic for (x, seed). */
function hash(i: number, seed: number) {
  let h = (Math.imul(i, 374761393) + Math.imul(seed | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (((h ^ (h >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}
function noiseAt(x: number, seed: number) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return hash(i, seed) * (1 - u) + hash(i + 1, seed) * u;
}

/** Signal of one behaviour at time t (seconds). */
export function behaviourOutput(b: BehaviourDoc, t: number): number {
  const x = t * b.frequency + b.phase;
  const s = b.type === 'noise' ? noiseAt(x, b.seed ?? 1) : waveAt(b.wave ?? 'sine', x);
  return b.offset + b.amplitude * s;
}

/** Apply all enabled behaviours of a property to its base value, in order. */
export function applyBehaviours(list: BehaviourDoc[] | undefined, base: number, t: number): number {
  if (!list?.length) return base;
  let v = base;
  for (const b of list) {
    if (b.enabled === false) continue;
    const o = behaviourOutput(b, t);
    v = b.mode === 'replace' ? o : b.mode === 'multiply' ? v * o : v + o;
  }
  return v;
}

export function createBehaviour(type: BehaviourType, id: string): BehaviourDoc {
  return type === 'noise'
    ? { id, type, mode: 'add', amplitude: 10, offset: 0, frequency: 1, phase: 0, seed: 1 }
    : { id, type, mode: 'add', wave: 'sine', amplitude: 10, offset: 0, frequency: 0.5, phase: 0 };
}
