# Deployment gates

1. Build and mock tests must pass on the exact candidate commit.
2. Publish frontend artifact only after tests pass.
3. Verify restricted server health and approved candidate integrity.
4. Back up current deployed files and verify restoration in isolation.
5. Require explicit production approval; deploy only the approved candidate.
6. Verify health after deployment; restore backup on failure.

Current limitations: GitHub connector cannot enumerate push workflow runs; actual artifact creation and deployment are unverified. Restricted SSH does not grant deployment or arbitrary shell access. Do not broaden SSH privileges or enable Ecount sending to bypass these gates.
