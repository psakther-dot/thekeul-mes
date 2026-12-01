# v65 safety verification — 2026-12-01

| Test | Observed result | Status |
|---|---|---|
| 193-8 Unregistered project | HTTP 409 Invalid project or order revision | PASS |
| 193-9 Registered project | HTTP 200 simulated, environment simulation, external_sent false | PASS |
| 193-10 Stale revision | HTTP 409 Order changed; reload first | PASS |
| 193-11 Employee mismatch | HTTP 409 Invalid employee; project validation true | PASS |
| 193-12 Direct send | HTTP 503 LIVE_SEND_DISABLED (dummy UUID, no authentication) | PASS |
| 193-12 Relay SaveSaleOrder | HTTP 403 API not allowed (authenticated relay, empty body) | PASS |
| Cleanup | TEST-193-11 removed; 4 remaining orders; 0 transmission rows | PASS |

Runtime responses supplied by operator; database counts verified by read-only SQL after cleanup. Temporary test order created and deleted; existing orders not modified during these tests. No real Ecount submission performed. Direct send tested with dummy order only. External field mapping, actual project-change regression, full authorization coverage, live integration and deployment/rollback remain unverified or deferred. Keep live registration and transmission disabled. No production merge or deployment authorized by this report.
