# MES server release

## Deploy a new version

1. Open the successful **MES isolated CI** push run for the desired commit on `chatgpt-development`. In the **Stage verified server candidate** log, copy the 64-character digest after `STAGED:`. The server already has this file in the staging inbox.
2. Obtain separate approval for the production release. In the administrator SSH session, run `/usr/local/sbin/mes-approve-staged <digest>` using that exact digest. If the command prints `NO_CHANGES`, stop. If it prints `APPROVED`, proceed. If it prints `BLOCKED` or otherwise fails, inspect the reason before dispatching.
3. In GitHub Actions, open [MES approved production release](https://github.com/psakther-dot/thekeul-mes/actions/workflows/mes-production-release.yml). Choose **Run workflow**, select `chatgpt-development`, and enter `DEPLOY APPROVED MES`. This asks the server to apply its currently approved file. The GitHub branch picker selects the workflow definition, while the server-side digest approval determines the file that gets installed.
4. Inspect the job log. `DEPLOYED` includes the installed digest and follows a successful health check. `ROLLED_BACK` means the previous file was restored and the service recovered. `RECOVERY_FAILED` requires administrator inspection of the backup path in the log.

For a read-only connection test, select the same branch and enter `VERIFY MES CONNECTION`. This calls only the server health command.

## Verification record

- [Automatic staging](https://github.com/psakther-dot/thekeul-mes/actions/runs/46765861108) verified the downloaded candidate, rehearsed restart and rollback, checked the Ecount send block, and transferred the file to the server inbox. The administrator confirmed the staged hash and compared the file byte-for-byte with the current production file. They matched.
- [Manual workflow test](https://github.com/psakther-dot/thekeul-mes/actions/runs/46768025064) returned `status: ok` in health-only mode.
- [Restricted server check](https://github.com/psakther-dot/thekeul-mes/actions/runs/46616868618) verified existing backup restoration in a temporary directory.
- The first production deployment of `28fcc82` succeeded through the restricted server command invoked from the administrator SSH session. Production health subsequently returned HTTP 200.
- The first changed-file deployment initiated from the GitHub button remains to be verified on a separately approved release. Actual production rollback has not been triggered. The workflow targets only `mes_orders.py`, with the Ecount live-send guard required. Frontend deployments and database migrations use separate procedures.
