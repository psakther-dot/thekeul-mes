#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

test "$(id -u)" -eq 0
test "$#" -eq 0
base=/opt/mes-deploy
live=/opt/ecount-proxy/mes_orders.py
candidate="$base/approved/mes_orders.py"
approval="$base/approval/mes-orders-release.sha256"

# Require a fresh, single-file approval created by the administrator.
exec 9>"$base/locks/deploy.lock"
flock -n 9
test -f "$approval" && test ! -L "$approval" || {
    echo 'BLOCKED: administrator approval required'
    exit 1
}
test "$(stat -c %u:%a "$approval")" = 0:600
test -f "$candidate" && test ! -L "$candidate"
expected=$(cat "$approval")
[[ "$expected" =~ ^[a-f0-9]{64}$ ]]
digest() { sha256sum -- "$1" | cut -d ' ' -f 1; }
test "$(digest "$candidate")" = "$expected"

python3 - "$candidate" <<'PY'
import ast
import pathlib
import sys

source = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
compile(source, sys.argv[1], "exec")
module = ast.parse(source)
routes = [
    func for func in module.body
    if isinstance(func, ast.AsyncFunctionDef) and func.name == "send_order"
]
guard = ast.parse('raise HTTPException(503, "LIVE_SEND_DISABLED")').body[0]
route = ast.parse('@router.post("/send")\nasync def f(): pass').body[0].decorator_list[0]
if (
    len(routes) != 1
    or [ast.dump(d) for d in routes[0].decorator_list] != [ast.dump(route)]
    or ast.dump(routes[0].body[0]) != ast.dump(guard)
):
    raise SystemExit("BLOCKED: Ecount send guard validation failed")
PY

health() {
    for attempt in {1..12}; do
        if systemctl is-active --quiet ecount-proxy.service &&
            curl --fail --silent --show-error --max-time 3 \
                https://thekeul-ecount.duckdns.org/health |
                jq -e '.status == "ok"' >/dev/null; then
            return 0
        fi
        sleep 2
    done
    return 1
}

test -f "$live" && test ! -L "$live"
if cmp -s -- "$candidate" "$live"; then
    echo 'NO_CHANGES: candidate already installed'
    exit 0
fi
health
backup=$(mktemp -d "$base/backups/mes-orders-XXXXXXXX")
cp -- "$live" "$backup/mes_orders.py"
digest "$backup/mes_orders.py" > "$backup/sha256"
stage=$(mktemp /opt/ecount-proxy/.mes-orders-XXXXXXXX)
changed=0

cleanup() {
    local rc=$?
    trap - EXIT INT TERM
    if (( changed )); then
        if test "$(digest "$backup/mes_orders.py")" = "$(cat "$backup/sha256")" &&
            install -o root -g ecountproxy -m 0640 -- "$backup/mes_orders.py" "$stage" &&
            mv -fT -- "$stage" "$live" &&
            systemctl restart ecount-proxy.service && health; then
            echo 'ROLLED_BACK: previous MES file restored and service healthy' >&2
        else
            printf 'RECOVERY_FAILED: inspect backup %s\n' "$backup" >&2
        fi
        rc=1
    fi
    rm -f -- "$stage" || :
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

install -o root -g ecountproxy -m 0640 -- "$candidate" "$stage"
test "$(digest "$stage")" = "$expected"
mv -T -- "$approval" "$backup/consumed-approval.sha256"
changed=1
mv -fT -- "$stage" "$live"
systemctl restart ecount-proxy.service
health
changed=0
printf 'DEPLOYED: %s\n' "$expected"
