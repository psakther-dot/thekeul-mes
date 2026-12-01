#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin

test "$(id -un)" = mesautomation
test "$#" -eq 0
inbox=/opt/mes-deploy/staging/github-inbox
exec 9>"$inbox/.lock"
flock -w 5 9
IFS= read -r -t 10 -n 65 expected
[[ "$expected" =~ ^[a-f0-9]{64}$ ]]
candidate="$inbox/$expected.py"

tmp=$(mktemp "$inbox/.candidate.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
timeout 30 head -c 1048577 > "$tmp"
size=$(stat -c %s "$tmp")
(( size > 0 && size <= 1048576 ))
actual=$(sha256sum < "$tmp" | cut -d ' ' -f 1)
test "$actual" = "$expected"

if [ ! -e "$candidate" ]; then
    shopt -s nullglob
    files=("$inbox/"*.py)
    if (( ${#files[@]} >= 40 )); then
        echo 'BLOCKED: staging inbox is full' >&2
        exit 1
    fi
    mv -T -- "$tmp" "$candidate"
fi
test "$(sha256sum < "$candidate" | cut -d ' ' -f 1)" = "$expected"
printf 'STAGED: %s\n' "$expected"
