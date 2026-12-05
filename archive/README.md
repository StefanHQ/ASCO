# Archive

Earlier code, kept to read and borrow from. Not built, not tested, not imported by anything.

| Folder | What | Why archived |
|---|---|---|
| `simulator/` | The virtual OCS chip core (`core/`), its hardware API (`api/`) and its tests | Replaced by "emulator first": the vAmigaWebEd emulator is the truth now (see `docs/roadmap.md`) |
| `editor-v2/` | The React + dockview editor (`editor/`), the project model with nodes, keyframes, ticks and behaviours (`project/`), its build files and v2 notes | The editor UI is rebuilt step by step from specs on top of Amigo |

The code inside still uses its old paths (`src/...`), so it does not build where it is.
