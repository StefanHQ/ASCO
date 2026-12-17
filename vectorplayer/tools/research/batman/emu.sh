#!/bin/sh
# usage: emu.sh "<command>" [wait-seconds]   -> prints the output of that command
n=$(wc -l < /tmp/emu_out.txt)
echo "$1" > /tmp/emu_cmd
t=0; while [ $t -lt ${2:-60} ]; do sleep 0.5; t=$((t+1)); if tail -n +$((n+1)) /tmp/emu_out.txt | grep -q "^<<<DONE"; then break; fi; done
tail -n +$((n+1)) /tmp/emu_out.txt | grep -v "^<<<DONE"
