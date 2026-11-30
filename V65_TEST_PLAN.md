# v65 release checklist
Development branch only. Do not apply to production before validation.
## Migration order (isolated test database)
1. supabase/20261130_v65_master.sql
2. supabase/20261130_v65_project_requests.sql
3. supabase/20261130_v65_project_request_rpc.sql
4. supabase/20261130_v65_project_admin.sql
5. supabase/20261130_v65_project_validation.sql
## Local checks
- npm ci (if lockfile present)
- npm run build
- node --test automation/project-mock.test.mjs automation/project-mock-worker.test.mjs
## Integration gates
- Verify schema and role policies against existing profiles and orders.
- Verify admin/sales enqueue; deny unauthorized users.
- Verify concurrent duplicate requests, ambiguous names, and request ownership.
- Verify changing project, loading/resetting orders, saving during polling, and locked orders.
- Verify request IDs survive save/reload.
- Verify server validation against the exact saved revision; integrate into simulation endpoint before release.
- Disable unverified local project master writes before ERP-backed operation.
- Mock codes must never enter production master data.
- Live ERP registration and order transmission remain disabled.
- Browser automation permission, real selectors and search completion remain unverified.
## Release
No merge or production migration until tests pass and administrator approves deployment.
