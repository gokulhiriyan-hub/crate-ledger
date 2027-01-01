-- Crate Ledger — Optional Supabase Sync Table
-- Run once in your Supabase project's SQL Editor.

create table if not exists crate_ledger_sync (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table crate_ledger_sync enable row level security;

-- Shared workspace policy for Vijiyan & Gokul's devices.
-- Tighten with Supabase Auth if you want user login protection.
create policy "Allow ledger sync read/write"
  on crate_ledger_sync
  for all
  using (true)
  with check (true);
