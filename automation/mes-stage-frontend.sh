#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin

test "$(id -un)" = mesautomation
test "$#" -eq 0
inbox=/opt/mes-deploy/staging/frontend-inbox
exec 9>"$inbox/.lock"
flock -w 5 9
IFS= read -r -t 10 -n 65 digest
[[ "$digest" =~ ^[a-f0-9]{64}$ ]]

tmp=$(mktemp "$inbox/.frontend.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
timeout 30 head -c 8388609 > "$tmp"
size=$(stat -c %s "$tmp")
(( size > 0 && size <= 8388608 ))
test "$(sha256sum < "$tmp" | cut -d ' ' -f 1)" = "$digest"
dest="$inbox/$digest.zip"
if [ ! -e "$dest" ]; then
    shopt -s nullglob
    files=("$inbox/"*.zip)
    (( ${#files[@]} < 20 )) || { echo 'BLOCKED: frontend inbox is full' >&2; exit 1; }
    mv -T -- "$tmp" "$dest"
fi
test "$(sha256sum < "$dest" | cut -d ' ' -f 1)" = "$digest"
printf 'FRONTEND_STAGED: %s\n' "$digest"
