-- requires: migrate-admin-role.sql, migrate-meter-clusters.sql, migrate-reading-audit.sql, migrate-unassigned-readings.sql
-- Expand only: retain original records. Stop old API processes before deploying this migration.
ALTER TABLE admin ADD COLUMN villages_id INT NULL;
ALTER TABLE admin ADD KEY ix_admin_village (villages_id);
ALTER TABLE water_rates ADD COLUMN villages_id INT NULL;
ALTER TABLE water_rates ADD KEY ix_water_rates_village (villages_id, status);

-- Only an unambiguous creator relationship can establish legacy ownership.
UPDATE admin a JOIN (
  SELECT create_by, MIN(id) AS village_id FROM villages GROUP BY create_by HAVING COUNT(*) = 1
) v ON v.create_by = a.id SET a.villages_id = v.village_id WHERE a.villages_id IS NULL;
UPDATE water_rates w JOIN admin a ON a.id = w.create_by
SET w.villages_id = a.villages_id WHERE w.villages_id IS NULL AND a.villages_id IS NOT NULL;
UPDATE unassigned_readings u JOIN admin a ON a.id = u.create_by
SET u.villages_id = a.villages_id WHERE u.villages_id IS NULL AND a.villages_id IS NOT NULL;

-- Add the narrower uniqueness rules before dropping the old global constraints.
ALTER TABLE members ADD UNIQUE KEY uq_members_village_cluster (villages_id, cluster_group_id, sequence_index);
ALTER TABLE members DROP INDEX uq_members_cluster_sequence;
ALTER TABLE meter_readings ADD UNIQUE KEY uq_reading_member_client (members_id, client_uuid);
ALTER TABLE meter_readings DROP INDEX uq_reading_client_uuid;
