# Backlog

A mirror of the GitHub issues (the issue is the source of truth: title, description, labels, open or closed).
This file is an index so the whole backlog can be read at once. One line per issue: `#id Title · labels`.

**Resync:** at the end of every feature phase the review compares this file with the open issues
(`gh api repos/StefanHQ/ASCO/issues`) and fixes the differences. New idea → create the issue, add its line here.
Closed issues move to **Done**.

## Open

### Music (parked 2026-12-10: start from #60)
- #60 Music: state of the audio editing and next steps (parked) · area:music
- #45 Music: check the MOD audio against the real emulator clock · area:music
- #46 Music: asm mode with LSP · area:music, area:asm
- #47 Music: song control track and triggers · area:music
- #48 Music: sample trigger mode · area:music, type:nice-to-have
- #49 Music: master volume (the volume curve itself is done: PRs #53, #56) · area:music, type:nice-to-have
- #50 Music: collapsed MOD track as an overview · area:music, type:nice-to-have

### Paint
- #68 Paint: state after the first pass, and what is left (slices D, E, F) · area:paint
- #75 Paint: export the animation with the asset (levels per property) · area:paint

### Timeline and keys
- #18 Timeline: cut / copy / paste keys
- #19 Keys: Flicker interpolation
- #39 Keyable sprite pair, for heavy copper scenes · area:keys, type:idea
- #40 Per-line and mid-line colour keys · area:keys, type:idea
- #42 Scrubbing: settle to real snapshots when the scrubber rests · area:timeline
- #28 Backlog: snapshot scrubbing in asm mode
- #9 Backlog: automatic god/real compare

### Editing and tools
- #82 Editing ideas (editor and document types, widgets, viewers)

### Asm, emulator, build
- #26 Backlog: cheaper asm player
- #27 Backlog: profiling and debug tools
- #44 CI and vasm: build host.adf and player.bin without a local rebuild · area:ci, area:asm
- #58 Code levels: mark compiled code in asm mode · area:asm
- #8 Backlog: PR preview links (Netlify or Cloudflare Pages)
- #41 Upstream PR to vAmiga for the SortedRingBuffer equal-key fix · area:emulator
- #43 Emulator: remove the "newer version available" note · area:emulator

## Done
- Music: mute and sound while scrubbing (PR #33)
- #51 Music: edit the song data in the inspector (PR #54: pattern editing, Save MOD)
- Music: tall MOD tracks with waveform, volume curve and effects (PR #53); volume curve drawn in the timeline (PR #56)
