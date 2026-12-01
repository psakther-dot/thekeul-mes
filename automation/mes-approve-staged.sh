#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

test "$(id -u)" -eq 0
test "$#" -eq 1
expected=$1
[[ "$expected" =~ ^[a-f0-9]{64}$ ]]
base=/opt/mes-deploy
source="$base/staging/github-inbox/$expected.py"
candidate="$base/approved/mes_orders.py"
approval="$base/approval/mes-orders-release.sha256"

exec 9>"$base/locks/deploy.lock"
flock -n 9
if [ -e "$approval" ] || [ -L "$approval" ]; then
    echo 'BLOCKED: an approval is already pending' >&2
    exit 1
fi

work=$(mktemp -d "$base/approved/.mes-approval.XXXXXXXX")
approval_tmp=''
cleanup() {
    rm -rf -- "$work"
    if [ -n "$approval_tmp" ]; then rm -f -- "$approval_tmp"; fi
}
trap cleanup EXIT

# Read the inbox as its unprivileged owner. Verify the root-owned copy.
timeout 10 runuser -u mesautomation -- head -c 1048577 -- "$source" > "$work/mes_orders.py"
size=$(stat -c %s "$work/mes_orders.py")
(( size > 0 && size <= 1048576 ))
actual=$(sha256sum < "$work/mes_orders.py" | cut -d ' ' -f 1)
test "$actual" = "$expected"

if cmp -s -- "$work/mes_orders.py" /opt/ecount-proxy/mes_orders.py; then
    echo 'NO_CHANGES: candidate already installed'
    exit 0
fi

approval_tmp=$(mktemp "$base/approval/.mes-release.XXXXXXXX")
printf '%s\n' "$expected" > "$approval_tmp"
mv -fT -- "$work/mes_orders.py" "$candidate"
mv -fT -- "$approval_tmp" "$approval"
printf 'APPROVED: %s\n' "$expected"
