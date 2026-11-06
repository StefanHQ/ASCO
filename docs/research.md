# Research notes (framework v2)

Short notes that shaped the v2 design. Sources at the bottom.

## Modern A500 / OCS demos (2015+)
Listed as A500 floppies in the CMU Demo Night list: *The Fall* (Deadliners & Lemon, 2018, "very impressive for OCS"),
*Blast from the Past!* (Lemon & The Deadliners, 2017), *Monomateria* (Pacific, 2017, ECS), *Dandelion* (TEK, 2017, ECS),
*Everyway* (Hoffman, 2016), *Oh Five!* (Pacific, 2015), *Gagrakacka Mind Zones* (Disaster Area, 2015).
Modern OCS productions lean on **copper tricks, palette work and precalculation** rather than brute-force CPU.

## Techniques worth modelling
| Technique | How it works on OCS | Cost driver |
|---|---|---|
| **Copper colour changes** (gradients, raster bars) | WAIT a beam position, MOVE a colour register; applies until changed | Copper DMA (≈2 cc per instruction) + CPU to rewrite moving parts |
| **Copper chunky** (copper plasma) | A row of MOVEs to COLOR00 per line: every MOVE = one 8-px "pixel" | Max ≈ 40–52 MOVEs per line at real speed; CPU rewrites the list |
| **Copper palette tricks** (Naphta) | Static patterned image, copper changes colours per section → beats the 32-colour limit; avoid colour 0 | Precalculate copper indexes: the slow part is computing them, not the copper |
| **Fake transparency** (Naphta) | Stack bitplanes: extra planes select "tinted" copies of the base colours | Bitplane DMA (5 planes) |
| **Scrolling** | Change bitplane pointers, no copying | Almost free |
| **Vertical zoom** (Mark Wrobel letter XII) | Per line: WAIT + MOVE BPL1MOD + MOVE BPL2MOD; modulo −40 repeats a line, 40·n skips | 3 copper instructions per line + CPU rebuilds a 256-entry table |
| **Chunky → planar (C2P)** | Render a chunky buffer, rearrange bits into planes | "Quite CPU-intensive"; the blitter is considered slow for it; usually done at low resolution and scaled (2×2, 4×4) |
| **Rotozoomer / plasma (chunky)** | Inner loop per chunky pixel + C2P | ≈ 30 CPU cycles per chunky pixel + C2P: full screen 1×1 is far out of reach on a 7 MHz 68000 |
| **Music sync** (Naphta) | Read E8 commands from the replayer to trigger effects | Future: a music node with sync markers |

Rule of thumb from all of the above: **on an A500 the magic is precalculation + copper + low chunky resolution.**

## Motion tools
| Tool | Idea | What ASCO takes from it |
|---|---|---|
| **Cavalry** | **Behaviours** are nodes connected to attributes (right-click attribute → *Add Behaviour*). Oscillator: wave style (sine, square, triangle, saw), min/max, frequency, time offset, time scale, strength. **Stagger** spreads values across Duplicator copies. **Duplicator** + distributions makes patterns. | Behaviours on properties (Oscillator, Noise) with add / multiply / replace. Later: Duplicator + Stagger for bobs and sprites. |
| **After Effects** | Layer stack, effects per layer, keyframes + graph editor, expressions (`wiggle`, `loopOut`), precomps. | Objects as a layer stack (top = front), keyframes with easing. Later: loop modes, precomps = scenes. |
| **Rive** | Timelines of keys; **state machines** pick what plays; **layers** of state machines mix at runtime; inputs trigger transitions. | Later: "parts" and triggers for demo flow and games. |

## What this means for ASCO v2
1. **Effects are nodes** with properties (keyable, tickable) and an honest **cost model** per technique.
2. **Copper is a shared resource**: every node adds copper ops; a compositor merges them by beam position, like hand-written lists.
3. **Playfield is a shared resource**: chunky effects render into it in layer order; the cost of C2P is charged to the effect.
4. **Behaviours** (Cavalry) drive properties procedurally; on the Amiga they become sine / noise tables (cheap lookups).
5. **Per-node budget**: the user must see *which* node eats the frame.

## Sources
- [CMU Demo Night: Amiga demo list](https://wiki.club.cc.cmu.edu/org/ccwiki/Events/Demo%20Night/Amiga%20Demo%20List)
- [Steffest: Naphta (OCS techniques write-up)](https://blog.stef.be/naphta)
- [Mark Wrobel: Amiga Machine Code Letter XII, vertical scaling using the copper](https://markwrobel.dk/post/amiga-machine-code-letter12-rotate)
- [Pouët: chunky to planar thread](https://m.pouet.net/topic.php?post=417)
- [Wikipedia: Demo effect](https://en.wikipedia.org/wiki/Demo_effect)
- [Cavalry docs: Oscillator](https://cavalry.studio/docs/nodes/behaviours/oscillator/) · [Stagger](https://cavalry.studio/docs/nodes/behaviours/stagger/) · [Duplicator](https://cavalry.studio/docs/nodes/shapes/duplicator/)
- [Rive: animation mixing (timelines, state machines, layers)](https://www.rive.app/blog/create-rich-interactions-with-animation-mixing)
