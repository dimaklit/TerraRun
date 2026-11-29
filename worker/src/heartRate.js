import { recordsToHeartRates } from './fit.js';

export const GARMIN_PRIVACY_POLICY_VERSION = '2026-11-29-garmin';

export async function getGarminPrivacyAcknowledgement(sql, userId) {
  const [consent] = await sql`
    select enabled and privacy_policy_version = ${GARMIN_PRIVACY_POLICY_VERSION} as accepted
    from garmin_private.heart_rate_consents where user_id = ${userId}`;
  return consent?.accepted === true;
}

export async function acknowledgeGarminPrivacyPolicy(sql, userId) {
  await sql`
    insert into garmin_private.heart_rate_consents (user_id, enabled, consented_at, privacy_policy_version)
    values (${userId}, true, now(), ${GARMIN_PRIVACY_POLICY_VERSION})
    on conflict (user_id) do update set
      enabled = true,
      consented_at = now(),
      privacy_policy_version = excluded.privacy_policy_version,
      updated_at = now()`;
}

export async function disconnectGarminUser(sql, userId) {
  await sql.transaction([
    sql`update garmin_private.heart_rate_consents set enabled = false, updated_at = now() where user_id = ${userId}`,
    sql`delete from public.garmin_connections where user_id = ${userId}`,
  ]);
}

export async function deregisterGarminUser(sql, garminUserId) {
  await sql.transaction([
    sql`update garmin_private.heart_rate_consents set enabled = false, updated_at = now()
        where user_id = (select user_id from public.garmin_connections where garmin_user_id = ${garminUserId})`,
    sql`delete from public.garmin_connections where garmin_user_id = ${garminUserId}`,
  ]);
}

export async function saveGarminActivity(sql, { userId, externalId, name, geojson, recordedAt, records }) {
  const samples = recordsToHeartRates(records);
  const activity = sql`
    insert into public.external_activities (user_id, provider, external_id, name, geojson, recorded_at)
    values (${userId}, 'garmin', ${externalId}, ${name}, ${JSON.stringify(geojson)}::jsonb, ${recordedAt})
    on conflict (user_id, provider, external_id) do nothing`;
  if (!samples.length) {
    await activity;
    return;
  }
  await sql.transaction([
    activity,
    sql`
      with consent as (
        select user_id from garmin_private.heart_rate_consents
        where user_id = ${userId} and enabled and privacy_policy_version = ${GARMIN_PRIVACY_POLICY_VERSION}
        for update
      )
      insert into garmin_private.activity_heart_rates (external_activity_id, samples)
      select activity.id, ${JSON.stringify(samples)}::jsonb
      from public.external_activities as activity
      join consent on consent.user_id = activity.user_id
      where activity.user_id = ${userId} and activity.provider = 'garmin' and activity.external_id = ${externalId}
      on conflict (external_activity_id) do nothing`,
  ]);
}
