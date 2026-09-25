# Village ownership

Public `/auth/register` accepts the administrator's name, email, password, village name/number, and province/district/subdistrict. It creates an owner and a new village in one transaction. It never joins an existing village based on an ID sent by the browser. Configure the new village's water rate before billing.

`admin.villages_id` is the authority for ownership. `VillageScopeInterceptor` refreshes it on every authenticated administrator request, checks referenced IDs before the controller runs, and supplies audit identities. Its controller/handler allowlist fails closed for new routes. List controllers explicitly pass the verified village ID to SQL filters. Multipart batch scanning supplies that same ID after file parsing. Resident endpoints continue to use `account_members`; contacts are restricted to those households' villages.

The scope covers households, meters/readings, bills/payments, reports, queued photos/candidates, rates, village settings and audit/maintenance. Administrator profiles are self-only. The former administrator-create/delete and village-create endpoints are denied: public signup is the account/village creation path. Global orphan-file cleanup remains a scheduled system operation.

Meter evidence is no longer public static content. `/uploads/meters/:filename` checks ownership and returns `private, no-store`; the web client retrieves it with its bearer token and displays a temporary blob URL.

## Deployment and legacy records

1. Stop the previous API process; do not run the previous unscoped version beside this version.
2. Create a database/image backup with `npm run db:backup`.
3. Run `npm run migrate -- db/migrate-village-ownership.sql`, then deploy the matching API and web client together.
4. The migration links a legacy administrator only when exactly one village identifies that administrator as its creator. Rates and unassigned photos without a village inherit that verified ownership. Ambiguous/unassigned accounts receive 403 for village data until an operator resolves ownership from evidence. No automatic first-village fallback exists.
5. Verify with `npm run test:database`. This restores a disposable database, tests real HTTP requests between distinct villages, verifies that source table counts/checksums are unchanged, then removes only its generated database. Results: `docs/database-test-result.json`.

The migration adds columns/indexes and replaces global cluster/UUID uniqueness with village/member uniqueness. It does not delete records. Retries use the migration runner's existing-object handling; backfill updates only null ownership. Migration checksums prevent silently changing an already deployed migration.

## Recovery

Keep the API stopped during recovery. Restore the pre-migration backup to a **new** database with `npm run db:restore -- <backup-folder> <water_bill_restore_name>`, verify counts and image hashes, then select that database explicitly. Keep the current database intact for reconciliation of any post-migration signups or bills. Do not blindly remove ownership columns or reinstall the previous unscoped API while multiple villages are using the system.

## Verified installation

On 2026-09-23 the existing administrator (ID 1) was unambiguously linked to village ID 1 by `villages.create_by`. The 16 existing households retained their village and the 12 existing water rates were assigned to it. The pre-migration backup is `backups/2026-09-23T09-14-42-879Z-1f8ecd9b`.
