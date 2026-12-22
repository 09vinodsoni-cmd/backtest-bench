-- Backtest Bench: one-time setup for your Supabase project.
-- Supabase dashboard -> SQL Editor -> New query -> paste all of this -> Run.

-- 1. One table for datasets, strategies and presets. Each person sees only their own rows.
create table if not exists public.bb_items (
  user_id    uuid    not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text    not null,
  id         text    not null,
  data       jsonb   not null default '{}'::jsonb,
  updated_at bigint  not null,
  deleted    boolean not null default false,
  primary key (user_id, kind, id)
);

alter table public.bb_items enable row level security;

-- New projects do not open new tables to signed-in users on their own.
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.bb_items to authenticated;

drop policy if exists "own rows" on public.bb_items;
create policy "own rows" on public.bb_items
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- 2. Private file storage for candle data (one folder per person).
insert into storage.buckets (id, name, public)
values ('bb-data', 'bb-data', false)
on conflict (id) do nothing;

drop policy if exists "own files read" on storage.objects;
drop policy if exists "own files write" on storage.objects;
drop policy if exists "own files update" on storage.objects;
drop policy if exists "own files delete" on storage.objects;

create policy "own files read" on storage.objects for select to authenticated
  using (bucket_id = 'bb-data' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files write" on storage.objects for insert to authenticated
  with check (bucket_id = 'bb-data' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files update" on storage.objects for update to authenticated
  using (bucket_id = 'bb-data' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'bb-data' and (storage.foldername(name))[1] = auth.uid()::text);

-- 3. Keep-alive: a tiny public function the GitHub job calls every few days,
--    so the free project is never paused for inactivity. It reads nothing private.
create or replace function public.bb_ping() returns text
language sql security definer set search_path = public as $$ select 'ok'::text $$;
grant execute on function public.bb_ping() to anon;
