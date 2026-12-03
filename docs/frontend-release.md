# MES frontend release

A push to chatgpt-development builds and tests the frontend once. The CI
summary links the commit and run to the ZIP digest received by the staging
server. Frontend-only paths skip the backend jobs. Unclassified or mixed
changes retain the existing backend checks and staging. Backend publication
remains governed by the existing server approval procedure.

Publication is manual and disabled initially. Merge the dispatch workflow into
the default branch (main) and restrict the mes-frontend-production environment
to main only. Production authorization is checked independently on the server.
Keep the staging workflow on chatgpt-development. Restrict workflow dispatch
to trusted repository writers. Place
**MES_FRONTEND_HOST**, **MES_FRONTEND_USER**, **MES_FRONTEND_KEY** and
**MES_FRONTEND_KNOWN_HOSTS** in that environment only. Use a dedicated SSH
key and a pinned host key. Do not reuse or change the staging key.

After installing the restricted publisher, install automation/mes-approve-frontend as root-owned 0700 at /usr/local/sbin/mes-approve-frontend. The administrator runs it with the exact staged SHA256 before dispatch. It verifies the ZIP and records an approval valid for 30 minutes. The publisher consumes it once under its release lock. Never grant the GitHub SSH account permission to approve.

After the non-production rehearsal, generate a new Ed25519 key pair in a
trusted administrator environment. Keep the private key in the dedicated
GitHub environment and copy only the public key to the production server.
From the reviewed checkout or with the two reviewed scripts on the server,
run this once:

```bash
sudo bash automation/install-frontend-publisher \
  automation/mes-publish-frontend-verified /path/to/mesfrontend.pub
```

The server administrator needs to install the repository's
automation/mes-publish-frontend-verified as root-owned 0700 at
/usr/local/sbin/mes-publish-frontend-verified. Use a dedicated SSH user with
no application groups. Its authorized key must use
`restrict,command="/usr/bin/sudo -n /usr/local/sbin/mes-publish-frontend-verified"`
and its root-owned sudoers entry must permit only
`/usr/local/sbin/mes-publish-frontend-verified ""`. The wrapper accepts one
line containing the staged SHA256. Keep existing staging and backend SSH
permissions unchanged. Check the dedicated account and key are permitted
by the site's SSHD configuration before enabling the workflow.

The wrapper expects a real web directory at /var/www/thekeul-mes with
regular index.html and mes-config.js files. It checks the public health
and previous asset hashes before publication. It refuses to overwrite
a referenced asset with different content. Confirm the current publisher
keeps old assets available and does not replace the web directory before
enabling. Validate the wrapper and rollback against a non-production
copy of the publisher and web root first.

From Actions > MES frontend release > Run workflow, select main and enter
the numeric run ID from the verified CI run URL. This explicitly requests
publication of that candidate. The workflow validates the successful push run,
branch, commit and staging receipt before the publisher can run. Older runs
without a receipt artifact are not eligible. The release summary records
verification or rollback. Enable MES_FRONTEND_MANUAL_PUBLISH only after
the server approval gate, the environment restriction, the dedicated key and recovery
have been verified.

If verification fails the wrapper restores the previous index and runtime
config and verifies the previous asset hashes and health. Recovery copies
are retained in root-only /opt/mes-deploy/backups/frontend-automation. On
FRONTEND_RECOVERY_REQUIRED or an interrupted connection, inspect the live
asset and health responses and the backup path before retrying. Do not
retry an uncertain deployment automatically.
