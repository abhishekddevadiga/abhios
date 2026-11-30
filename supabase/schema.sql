-- abhiOS database. Paste this whole file into Supabase > SQL Editor > New query, then Run.

-- 1. App data: every record the app saves (days, todos, money, schedule, journal, settings...)
create table if not exists public.docs (
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  path       text not null,            -- e.g. "todos/abc123", "days/2026-11-30"
  coll       text not null,            -- e.g. "todos"
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, path)
);
create index if not exists docs_user_coll on public.docs (user_id, coll);
alter table public.docs enable row level security;
drop policy if exists "own docs" on public.docs;
create policy "own docs" on public.docs for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
alter table public.docs replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 2. Server-only tables (no policies = only the service role used by /api can read them)
create table if not exists public.google_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);
alter table public.google_tokens enable row level security;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription jsonb not null,
  tz text not null default 'Asia/Kolkata',
  updated_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;

create table if not exists public.reminders_sent (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.reminders_sent enable row level security;

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  n int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;

create or replace function public.bump_ai_usage(uid uuid) returns int
language sql security definer set search_path = public as $$
  insert into ai_usage (user_id, day, n) values (uid, current_date, 1)
  on conflict (user_id, day) do update set n = ai_usage.n + 1
  returning n;
$$;
revoke all on function public.bump_ai_usage(uuid) from public, anon, authenticated;

-- 3. Reminders: call the site every 5 minutes.
--    Before running this part, replace YOUR-DOMAIN and YOUR-CRON-SECRET (same value as CRON_SECRET in Vercel).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('abhios-reminders') where exists (select 1 from cron.job where jobname = 'abhios-reminders');
select cron.schedule('abhios-reminders', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://YOUR-DOMAIN/api/cron-reminders',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer YOUR-CRON-SECRET"}'::jsonb,
    body := '{}'::jsonb
  );
$$);
-- Clean up old reminder keys daily
select cron.unschedule('abhios-cleanup') where exists (select 1 from cron.job where jobname = 'abhios-cleanup');
select cron.schedule('abhios-cleanup', '0 3 * * *', $$ delete from public.reminders_sent where sent_at < now() - interval '3 days'; $$);
