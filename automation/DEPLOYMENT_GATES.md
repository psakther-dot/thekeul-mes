# MES server release

## Verified preparation

- [Isolated CI](https://github.com/psakther-dot/thekeul-mes/actions/runs/46615256383) built, uploaded, downloaded, and verified the server candidate. The downloaded file passed an isolated restart, rollback, and Ecount send-block check.
- [Restricted server check](https://github.com/psakther-dot/thekeul-mes/actions/runs/46616868618) restored an existing server backup into a temporary directory and checked its integrity.
- The server administrator installed the no-argument `mes-deploy-release` command for `mesautomation`. The server-side test returned `BLOCKED: administrator approval required`.
- The [manual release workflow](https://github.com/psakther-dot/thekeul-mes/pull/1) is registered on the default branch. Its release job accepts only a manual dispatch targeting `chatgpt-development` with `DEPLOY APPROVED MES`.

## Production gate

An administrator must approve the exact, tested `mes_orders.py` and place that candidate and its file-specific approval into the root-controlled deployment directories before dispatch. Do not create a production approval or dispatch the release as a connectivity test. The workflow calls the server's release command and uses the candidate staged by the administrator. Selecting a GitHub commit does not by itself select the file on the server.

The release command validates the hash and the Ecount send block, backs up the current `mes_orders.py`, consumes the approval when applying the change, restarts `ecount-proxy.service`, and checks health. If the restart or health check fails, it restores the backup and checks health again. A `RECOVERY_FAILED` result requires administrator inspection of the backup path printed by the command.

The first production deployment through this workflow, real post-restart health, and production rollback remain unverified. Database migrations and frontend deployment are outside this workflow.
