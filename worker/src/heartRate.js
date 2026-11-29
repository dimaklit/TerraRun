import { recordsToHeartRates } from './fit.js';

export async function getHeartRateConsent(sql, userId) {
  const [consent] = await sql`
    select enabled from garmin_private.heart_rate_consents where user_id = ${userId}`;
  return consent?.enabled ?? false;
}

export async function setHeartRateConsent(sql, userId, enabled) {
  await sql`
    insert into garmin_private.heart_rate_consents as consent (user_id, enabled, consented_at)
    values (${userId}, ${enabled}, case when ${enabled} then now() else null end)
    on conflict (user_id) do update set
      enabled = excluded.enabled,
      consented_at = case when excluded.enabled then now() else consent.consented_at end,
      updated_at = now()`;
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
        where user_id = ${userId} and enabled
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
