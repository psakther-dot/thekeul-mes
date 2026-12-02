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

## Final verification checkpoint — 2026-12-02 KST

| Gate | Evidence and status |
|---|---|
| Repository, build, tests and candidate staging | Passed in [run 46770408218](https://github.com/psakther-dot/thekeul-mes/actions/runs/46770408218). Candidate SHA-256: `0a965ac43912aaf0211949b84ad3f8ebecd767276c390f6f0d6419a9591565cb`. |
| Supabase access and send records | Read-only query succeeded. Transmission and recovery tables each had zero records. Transmission RLS was enabled. No database changes. This does not establish activity outside MES. |
| Backup, deployment and rollback | Release scripts passed the combined isolated test, with service commands simulated. A separate isolated test restarted a real temporary process and verified recovery. The earlier production release succeeded from SSH. |
| New production release and audit | Awaiting separate approval. Verify the GitHub run result, exact installed digest, previous-file backup and checksum, and production health after dispatch. The deployment logs and backup metadata are separate evidence. A production rollback has not been triggered. |
| Ecount order integration | The MES send route returns `LIVE_SEND_DISABLED`. The current relay allowlist must be inspected before approving a production change. Sandbox API transmission, official form-field comparison, cleanup procedure, independent-session duplicate prevention, one explicitly approved live transmission, reconciliation, and restoring the transmission lock after that test remain open. |

Keep feature development paused until the verification criteria are met. Use a designated one-line order and pin its ID and revision for the live verification. Authorize one API call only. Never retry an ambiguous result. Confirm the vendor record and slip number before reporting success. Obtain separate approval before changing or deleting the verification order.

### Approved production deployment

- [Run 46772004389](https://github.com/psakther-dot/thekeul-mes/actions/runs/46772004389) applied SHA-256 `0a965ac43912aaf0211949b84ad3f8ebecd767276c390f6f0d6419a9591565cb` and passed release health checks. An independent health check returned HTTP 200 and status ok.
- The release succeeded after the automatic backup step. The administrator’s read-only audit verified the deployed file SHA-256, the previous-file backup SHA-256 in `mes-orders-Nt496fVK`, and the consumed approval for the exact deployed digest. No production rollback was triggered. No Ecount orders were sent as part of the release.

## Ecount order manual comparison

- Confirmed the documented test and production destinations are distinct: the test host has prefix `sboapi`, while the production host has prefix `oapi`. No order request was made.
- Confirmed field identifiers for customer, project, employee, item code, description, specification, quantity, unit price, supply amount, VAT, header/item due dates, header reference, and item remarks. Verify actual ERP codes and required fields against company configuration before testing.
- The supplied order-write contract has no explicit M/EA unit field. Verify that the test product's ERP master unit and MES order unit match, including how quantity is interpreted. Do not infer that unit conversion occurs.
- Current code maps delivery address to `U_MEMO1` but the supplied contract documents a six-character limit. Confirm the correct company-configured address field before sending a full address. Custom fields and the fallback warehouse code must also be checked. The supplied API document cannot verify the company's configured order form.
- The manual's examples show that top-level 200 can accompany row failure. Reconcile counts and the ERP order number; an unknown result must never cause a retry. The response table labels the counts as strings but examples show numbers, so actual types remain to be confirmed in the test environment.
- Test authentication configuration, a designated one-line test order, company form verification, and cleanup procedure remain pending. Production sending stays blocked.

### Company order form evidence

- User-designated sandbox item: `ctb3*1*3h1.8`; user-supplied unit: M. Verify the exact product code and unit in the ERP item master before posting. The screenshot shows the order unit column, not the item master value.
- The configured header shows site address as text field 1, sales-side order contact as text field 2, confidentiality as text field 3, and freight responsibility as text field 4. The user's screen confirms those labels. The supplied API reference still lists `U_MEMO1` at six characters, so omit the address from the initial minimal sandbox payload only if it is optional. A full-address round trip remains unverified.
- The configured line form displays product, description, dimensions, thickness, weight fields, order unit, quantity, unit price, supply amount, VAT, line delivery date and remarks. Keep the test to one line and reconcile the unit and registered values in the ERP test result where available.
- The screenshot does not establish which configured fields are required, the active warehouse/customer codes, or whether a separate test API credential is ready. No test or production request was sent.

### Sandbox order preparation

- The user confirmed that a test API key exists and specified customer `00150`, warehouse `1000`, and one product `ctb3*1*3h1.8` in M.
- The MES payload builder passed an offline calculation using 1 M and a provisional KRW 1,000 unit price. Supply amount was KRW 1,000 and VAT was KRW 100. The product-master unit is still to be reconciled in Ecount because it is not an explicit order API field.
- The test credential’s presence and provenance in the intended runtime, company-specific required fields, and the remote test response remain unverified. No credential values were collected and no order was submitted.

### Ecount sandbox order API result — 2026-12-02 KST

- The administrator confirmed the server credential matched the issued test key and executed a single order POST to the Ecount test host `sboapiAC` using document reference `MES-SANDBOX-CHECK`.
- Reported API result: status `200`, successful lines `1`, failed lines `0`, ERP order number `20261202-1`. The probe normalized counts to strings, so the original response types are not established by this output.
- Submitted one line for customer `00150`, warehouse `1000`, item `ctb3*1*3h1.8`, quantity 1, unit price KRW 1,000, supply KRW 1,000, VAT KRW 100, and item remark `MES API TEST`. Reconcile the stored values and M unit in the test environment if the vendor exposes a detail view. This result does not verify the company's optional fields.
- The sandbox probe used an exclusive attempt marker and was run outside the MES order route. Independent MES duplicate prevention and transmission audit behavior remain to be verified. The test cleanup procedure and live one-order test remain pending. The request used the test host and the MES production send block remained configured. Subsequent ERP screen evidence confirmed that the request nevertheless created an order visible in the company ERP (see correction below).

### Correction: test API request created an order in the company ERP

- The user showed the company order list containing `20261202-1`, reference `MES-SANDBOX-CHECK`, customer display name 테스트용, item summary CABLE TRAY(H.D.G) [W300*H100], and status 진행중. The displayed supply amount, VAT, and total were KRW 1,000, 100, and 1,100.
- A test hostname and test credential did not isolate this order from the company ERP. The earlier conclusion that no production order record was created is retracted.
- Suspend all Ecount order submission tests, including test-host calls. Do not retry, modify, cancel, or delete this order without separate user authorization. Treat the existing order as the single order for reconciliation unless the user explicitly decides otherwise. No further submission is authorized.
- The list does not show the line unit, quantity, or warehouse. Reviewing the existing record is read-only. MES order submission and the proxy allowlist were not modified by the direct test probe.

- Cleanup reported by the user on 2026-12-02 KST: the user deleted ERP order `20261202-1` (`MES-SANDBOX-CHECK`) directly in Ecount. This is user-confirmed. No deletion API was called. The test request and cleanup remain part of this verification history. All further order submissions remain paused.

### Concurrent duplicate claim check

- [Run 46789246004](https://github.com/psakther-dot/thekeul-mes/actions/runs/46789246004) applied the read-only snapshot of the current `begin_ecount_transmission` function to an isolated PostgreSQL 17 database with minimal synthetic tables. One independent session held the transaction open while another tried to claim the same order ID and revision.
- The second session waited on the advisory lock, then returned `Transmission blocked: sending`. The isolated table held exactly one row with attempt count one. No production DB writes or Ecount API requests were made.
- This establishes the concurrent claim behavior of the tested function and scenario. The full MES-to-ERP live one-order verification remains paused.

- [Run 46790113777](https://github.com/psakther-dot/thekeul-mes/actions/runs/46790113777) also verified that successful and uncertain claims each reject a new attempt in isolated Postgres. The attempt count remained one in each case. No Ecount calls or production writes were performed.
- The generic transmission-start function still permits retries in the failed state. The one-order production verification requires a separate one-use control that pins the approved order ID and revision and never permits a second registration API call, regardless of the outcome. Leave production sending blocked until this control is verified and the exact submission is explicitly approved.

- [Run 46790434012](https://github.com/psakther-dot/thekeul-mes/actions/runs/46790434012) verified a one-use approval primitive against mismatched order ID, revision, payload, line count, and expiry, plus concurrent and later repeat claims. It persists a consumed marker before returning. This is an isolated helper with no external calls. A trusted issuance and storage process, an integrated runner that validates and sends the same payload once, and an explicitly selected live order are still required. Production sending remains blocked.

- [Run 46790703202](https://github.com/psakther-dot/thekeul-mes/actions/runs/46790703202) exercised the one-use runner with a fake transport. It consumed approval before submitting the approved bytes, recorded the slip on success, and prevented a second transport call after explicit rejection or timeout. No real transport, administrator issuance process, production credentials, or real order were used. Production send remains blocked.

### Designated order rehearsal

- MES order `MES2612-001`, ID `1ac3981d-9fb1-4148-8e12-c8b16006052e`, revision 1, passed the project snapshot validation and had no MES transmission row at read time. Customer 00150, warehouse 1000, project 01876, employee 00083, item CTB3*1*3H1.8 with master unit M, quantity 1, unit price and supply KRW 1,000, VAT KRW 100.
- Offline payload SHA-256: `df96cdf11f54c2a4bf61e97b4ba9637349b570df905d1f260684219757bd7f73`. The rehearsal passed the exact encoded bytes to one fake transport and blocked a second invocation. No ERP request or real approval was made. Re-read and validate the exact saved revision before any authorized live verification.
- Production execution still requires a trusted, administrator-controlled issuance and execution path, verified production credentials, and separate explicit approval. The default MES and proxy send blocks remain in place.

### Production transmission journal preflight

- A read-only operating database inspection confirmed that `mes_ecount_transmissions.environment` accepts `test` and `production`, but the current begin, finish, and recovery functions all reference the test environment and have no production execution path.
- Do not use the existing test functions to journal a production request as test data. Before issuing a live approval, verify a production-only journal path in isolation that reserves the approved order/revision once, prevents a second reservation after every outcome, records the ERP slip on confirmed success, and preserves an uncertain result for manual reconciliation without retry. Retain the default MES and proxy transmission blocks.
- No production DB changes or ERP API calls were made during this inspection.

- [Run 46792318072](https://github.com/psakther-dot/thekeul-mes/actions/runs/46792318072) verified the draft production journal against synthetic orders in isolated Postgres. It rejected an incorrect revision, repeated reservation, and repeated completion, and retained a single production attempt for success, failure, and uncertainty. Success retained its slip number. The draft revokes default PUBLIC execution and is not deployed. The administrator-controlled runner, privileges and migration require separate integration and verification before any approved live send.

- [Run 46792802585](https://github.com/psakther-dot/thekeul-mes/actions/runs/46792802585) verified runner integration with fake journal callbacks. A rejected reservation prevented any order call. After an accepted reservation, the returned slip was written durably before journal completion; a rejected completion preserved the slip and blocked another attempt. This did not connect to a real database or ERP API. Production operator wiring and scoped DB permissions remain open.

- [Run 46793988114](https://github.com/psakther-dot/thekeul-mes/actions/runs/46793988114) connected the one-use runner to real isolated PostgreSQL journal functions. For simulated ERP success and timeout, each case made one fake transport call, retained exactly one production-labeled attempt in the isolated database, and blocked another reservation. The successful case retained its slip number. No production DB privileges, actual ERP traffic, or production configuration were used.

- [Run 46794303877](https://github.com/psakther-dot/thekeul-mes/actions/runs/46794303877) verified restricted operator access on isolated Postgres. The role could reserve and complete only the pinned synthetic order revision, could not reserve a different order or revision, and could not directly edit the tables or call unrestricted journal functions. No production role, DB migration, server configuration, or ERP submission was made.

- [Run 46795190918](https://github.com/psakther-dot/thekeul-mes/actions/runs/46795190918) verified the pinned operator rejects an altered header or line snapshot even at the same revision. The exact snapshot is compared under the order modification lock before creating a one-time production journal row. This change remains an isolated SQL draft; administrator-controlled runtime wiring and a separately approved production change remain open.

- [Run 46795446492](https://github.com/psakther-dot/thekeul-mes/actions/runs/46795446492) connected the pinned Python runner to the restricted journal SQL in isolated Postgres. Wrong order, revision, and stored contents were rejected; the correct snapshot produced one fake order request and exactly one completed journal entry. Production installation of the private functions and loginless role is a separate change, and neither installation nor live order transmission has occurred.

- Production Supabase migration `install_pinned_ecount_verification_journal_disabled` was installed after user approval. An initial attempt rolled back because managed PostgreSQL automatically creates an administrative membership for the role creator. The succeeding migration accepts that administrative-only entry and rejects memberships with SET or INHERIT. Read-only verification showed NOLOGIN, zero usable memberships, scoped function execution for the role, no execution for the app service role, and no direct order UPDATE permission. MES2612-001 revision 1 still passed project validation and had zero transmission attempts. The migration did not create an executable operator login, change a business row, or send an ERP request.

- Approved production migration `connect_dedicated_ecount_verification_runner_role` created a dedicated credentialless account (no password, connection limit one) and granted only explicit SET ROLE membership, without inheritance or administration. Read-only verification showed no direct execution on the reserve function, no direct table writes under the migration assertions, and zero attempts for the pinned order. Credential provisioning and an authenticated server connection test remain open. No Ecount API request occurred.

- The operator supplied a successful TLS-verified production pooler login from the MES server as `mes_ecount_verification_runner`, with explicit `SET ROLE mes_ecount_verification_operator` and no order UPDATE privilege. [Run 46834114136](https://github.com/psakther-dot/thekeul-mes/actions/runs/46834114136) verified the same role-switch pattern in the journal adapter with a dedicated PostgreSQL login and simulated ERP request. The runtime was not installed and no Ecount call was made.

- The administrator ran the installed operator in read-only mode on the MES server. It reported `PASS: restricted login and offline order preflight` for MES2612-001 revision 1, SHA-256 `df96cdf11f54c2a4bf61e97b4ba9637349b570df905d1f260684219757bd7f73`. The order was rechecked read-only after the server preflight. No live approval was issued and no ERP submission occurred.

### Approved production Ecount verification

- MES2612-001 revision 1 was sent through the separately approved one-use path. The operator reported success and ERP slip `20261202-12`. A read-only production query confirmed one attempt, environment production, status success, and the same slip.
- The ERP detail screenshot matched order reference, customer 00150, project 01876, warehouse 1000, employee 00083, item CTB3*1*3H1.8, description and specification, thickness 1.8, unit M, quantity 1, unit price and supply KRW 1,000, VAT KRW 100 and total KRW 1,100. Delivery dates were blank and the verification remark matched.
- The standard MES send guard remains in the source. The verification path used the single-use marker and a single journal reservation; no repeat request was sent. ERP order cleanup requires separate user authorization. The server-side consumed marker and absence of any residual active approval still need direct read-only inspection.

### Production verification closed

- The server administrator verified the consumed marker and saved response for slip `20261202-12`, archived the one-use approval, confirmed no active `approval.json` remained, and verified the normal MES send guard in the deployed file. Server output: `PASS: one-use approval closed; normal MES sending blocked`.
- The authorized production verification is complete for MES2612-001 revision 1, with exactly one journaled attempt and matching ERP details. The ERP slip was not deleted or canceled as part of verification. The regular sending feature remains disabled. Production rollback was rehearsed in isolation, not triggered against the live service.

### MES deletion confirmation

- The approved migration `install_mes_ecount_order_deletion_confirmation` was applied to production Supabase. Read-only checks verified RLS enabled, anonymous execution denied, direct client writes denied, no deletion request rows, and the verification order's successful transmission history retained.
- [Frontend CI](https://github.com/psakther-dot/thekeul-mes/actions/runs/46863151917) and [isolated DB tests](https://github.com/psakther-dot/thekeul-mes/actions/runs/46863151916) passed. Update the locally served MES frontend from `chatgpt-development` before using the workflow. No existing MES order or Ecount slip was deleted by this installation.

### Hosted MES frontend

- The MES frontend is served at `https://thekeul-ecount.duckdns.org/app/`. The page, JavaScript, CSS, runtime config, and existing relay health endpoint returned HTTP 200 after setup. The user confirmed login.
- [Run 46874411894](https://github.com/psakther-dot/thekeul-mes/actions/runs/46874411894) automatically staged a tested frontend bundle through restricted SSH. The administrator verified SHA-256 `2806a452f8fdbd873fff629974d13b861a51382916f4e0c737a1119e37f25a2a` and confirmed that the staged index and assets were byte-identical to the installed frontend.
- The administrator reported installing `/usr/local/sbin/mes-publish-frontend`. An isolated test covered publication, index rollback on failed health, and preserving the runtime configuration. No changed frontend was published in this checkpoint. The next changed bundle requires separate production approval and a first server publisher run. Browser users then use the same address and refresh. The frontend staging workflow does not publish to the live directory.

- The operator confirmed deletion of Ecount slip `20261202-12` for MES2612-001. A read-only production database query confirmed the MES deletion confirmation was recorded, the original order still existed, and the successful transmission record remained intact. The Ecount deletion itself was performed and confirmed by the operator, not called through an API.

### Sales order to production approval

- [Frontend CI 46880305741](https://github.com/psakther-dot/thekeul-mes/actions/runs/46880305741) built the production approval management screen and staged its frontend. The old order-registration tab was replaced in the candidate. Existing records and hosted frontend were not changed.
- [Database CI 46880305852](https://github.com/psakther-dot/thekeul-mes/actions/runs/46880305852) verified the initial approval transaction using synthetic data: no production row before approval; non-admin denied; invalid plan rolled back; identical repeat returned the same work order; processes, work note, and quantity conversion saved; direct approved line changes were blocked.
- A read-only production inspection showed that the existing production posting RPC requires an actual line and assigned stage and retains the existing stage permission and quantity checks. The new approval candidate does not alter those checks or Ecount transmission settings.
- Outstanding before rollout: a separate post-approval change request and approval UI/RPC, retention tests with existing production entries, and an end-to-end browser run against the new migration. The current SQL locks approved plans; it does not yet implement an authorized path for changes. No production DDL or frontend publication was performed.

- The development candidate now includes separate request, withdrawal, and approval of approved production line quantity, specification and process changes. [Isolated DB run 46881496226](https://github.com/psakther-dot/thekeul-mes/actions/runs/46881496226) verified that pending and withdrawn changes do not alter the active plan, that a recorded stage cannot be removed, that the requested plan cannot fall below actual completion, and that approved changes retain original production entry and correction rows. Amendments apply to the production plan while preserving the original sales order and ERP records.
- [Frontend run 46881496219](https://github.com/psakther-dot/thekeul-mes/actions/runs/46881496219) staged frontend SHA-256 `57f4366367ded166eb20784aad4bde64b6c7f1e4f2982aa59da61ae9923fc70a`. Initial approval and amendment SQL must be installed before this frontend. Production DB, hosted frontend, and browser workflow remain unverified for this change pending separate deployment approval.
