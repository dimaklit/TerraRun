alter table garmin_private.heart_rate_consents
  add column if not exists privacy_policy_version text;

update garmin_private.heart_rate_consents
set enabled = false, updated_at = now()
where privacy_policy_version is null and enabled;
