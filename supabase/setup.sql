-- ============================================================================
-- Zentrales Account- & Synchronisierungssystem (Supabase Auth + Postgres)
-- Geteilt über alle Apps hinweg (z. B. "BrickSort Pro", "schach", etc.)
-- ============================================================================
-- Dieses Skript ist idempotent (mehrfach sicher ausführbar).
-- Füge es im Supabase Dashboard unter: SQL Editor -> New Query -> Run ein.

-- 1. Erweiterung für UUIDs
create extension if not exists pgcrypto;

-- 2. Zentrale Tabelle: profiles (geteilt über alle Apps)
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  username_lower text generated always as (lower(btrim(username))) stored,
  created_at timestamptz not null default now(),
  constraint profiles_username_not_empty check (char_length(btrim(username)) between 3 and 24)
);

-- Case-insensitive Eindeutigkeit ("Max" und "max" gelten als identisch)
create unique index if not exists profiles_username_unique_idx
  on public.profiles (username);
create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (username_lower);

-- 3. Zentrale Tabelle: app_data (daten je App & Nutzer)
create table if not exists public.app_data (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  app_name text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint app_data_app_name_not_empty check (char_length(btrim(app_name)) > 0),
  constraint app_data_user_app_unique unique (user_id, app_name)
);

create index if not exists app_data_user_id_idx on public.app_data (user_id);
create index if not exists app_data_app_name_idx on public.app_data (app_name);

-- 4. Automatischer updated_at-Timestamp für app_data
create or replace function public.set_app_data_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_app_data_updated_at on public.app_data;
create trigger trg_app_data_updated_at
  before update on public.app_data
  for each row
  execute function public.set_app_data_updated_at();

-- 5. Automatisches Anlegen eines profiles-Eintrags nach Auth-Registrierung
--    (funktioniert auch zuverlässig bei aktiver E-Mail-Bestätigung)
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_username text;
begin
  requested_username := btrim(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if requested_username <> '' and char_length(requested_username) between 3 and 24 then
    insert into public.profiles (id, username)
    values (new.id, requested_username)
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_auth_user();

-- 6. Schema- & Tabellen-Rechte explizit setzen (verhindert 42501 "permission denied for table ...")
grant usage on schema public to anon, authenticated;

revoke all on table public.profiles from anon;
revoke all on table public.app_data from anon;

grant select, insert, update on table public.profiles to authenticated;
grant select, insert, update, delete on table public.app_data to authenticated;

-- 7. Row Level Security (RLS) aktivieren
alter table public.profiles enable row level security;
alter table public.app_data enable row level security;

-- Policies für profiles: Jeder eingeloggte Nutzer darf nur sein eigenes Profil lesen/anlegen/ändern.
-- Öffentliche Namensprüfungen laufen ausschließlich über die sichere RPC-Funktion is_username_available().
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Policies für app_data: Strikte Trennung – jeder eingeloggte Nutzer sieht & ändert nur eigene Einträge
drop policy if exists "app_data_select_own" on public.app_data;
create policy "app_data_select_own"
  on public.app_data
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "app_data_insert_own" on public.app_data;
create policy "app_data_insert_own"
  on public.app_data
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "app_data_update_own" on public.app_data;
create policy "app_data_update_own"
  on public.app_data
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "app_data_delete_own" on public.app_data;
create policy "app_data_delete_own"
  on public.app_data
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- 8. Sichere Read-Only-RPC-Funktion: is_username_available(name)
--    Gibt ausschließlich true (frei) oder false (vergeben/ungültig) zurück,
--    ohne E-Mails, IDs oder andere Nutzerdaten preiszugeben.
create or replace function public.is_username_available(name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when name is null or char_length(btrim(name)) < 3 then false
    else not exists (
      select 1
      from public.profiles
      where username_lower = lower(btrim(name))
    )
  end;
$$;

revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;

-- 9. PostgREST Schema-Cache sofort neu laden
notify pgrst, 'reload schema';
