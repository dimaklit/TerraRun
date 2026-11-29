create schema if not exists garmin_private;
revoke all on schema garmin_private from public, anonymous, authenticated;

create table if not exists garmin_private.heart_rate_consents (
  user_id text primary key,
  enabled boolean not null,
  consented_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists garmin_private.activity_heart_rates (
  external_activity_id uuid primary key references public.external_activities(id) on delete cascade,
  samples jsonb not null,
  created_at timestamptz not null default now(),
  constraint activity_heart_rates_samples_array check (jsonb_typeof(samples) = 'array')
);

alter table garmin_private.heart_rate_consents enable row level security;
alter table garmin_private.activity_heart_rates enable row level security;
revoke all on garmin_private.heart_rate_consents from public, anonymous, authenticated;
revoke all on garmin_private.activity_heart_rates from public, anonymous, authenticated;
