-- Older versions kept the raw installation ID of a deleted installation in the
-- audit log, and raw IDs as download rate-limit keys.
UPDATE admin_audit SET target_id = '' WHERE action = 'installation.delete';
DELETE FROM rate_limits WHERE key LIKE 'download:%';
