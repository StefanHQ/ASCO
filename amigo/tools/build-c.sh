#!/bin/sh
# Compiles the C level (amigo/c/*.c) with gcc for the 68000 into flat binaries:
# amigo/prebuilt/<name>_c.bin (the function's code, entry at its start, position
# independent) and <name>_c.lst (what gcc made of it, for reading).
# Needs an m68k gcc (Ubuntu: apt install gcc-m68k-linux-gnu). Run from the repo root.
set -e
P=${M68K_PREFIX:-m68k-linux-gnu-}
# (no -fno-expensive-optimizations: with it gcc calls a library multiply instead of using muls.w)
FLAGS="-mcpu=68000 -O2 -ffreestanding -fomit-frame-pointer -mpcrel -mstrict-align
  -fno-store-merging -fno-tree-loop-distribute-patterns
  -fno-delete-null-pointer-checks -fno-asynchronous-unwind-tables -Wall -Wextra"
mkdir -p build
for f in amigo/c/*.c; do
    n=$(basename "$f" .c)
    ${P}gcc $FLAGS -c "$f" -o "build/$n.o"
    # a flat binary has no linker: the code may not need relocations or other sections
    if ${P}readelf -r "build/$n.o" | grep -q "R_68K"; then echo "$n: needs relocations (a library call or a global?)"; ${P}readelf -r "build/$n.o"; exit 1; fi
    if [ "$(${P}nm "build/$n.o" | awk -v s="$n" '$3 == s { print $1 }')" != "00000000" ]; then echo "$n: not at the start of its code"; exit 1; fi
    if ${P}size -A "build/$n.o" | awk '($1 == ".data" || $1 == ".bss" || $1 ~ /^\.rodata/) && $2 > 0 { f = 1 } END { exit !f }'; then echo "$n: has data sections"; exit 1; fi
    ${P}objcopy -O binary -j .text "build/$n.o" "amigo/prebuilt/${n}_c.bin"
    ${P}objdump -d --no-show-raw-insn "build/$n.o" | sed -n '/<.*>:/,$p' > "amigo/prebuilt/${n}_c.lst"
    echo "$n: $(wc -c < "amigo/prebuilt/${n}_c.bin") bytes"
done
