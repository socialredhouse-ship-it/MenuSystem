-- SUNMI NT311 cloud printer: a log of every print job (automatic after payment, re-print from Admin, test print).
-- Run this once in the Supabase SQL Editor. Safe to run more than once.
-- Until it is run the printer still works: jobs are simply not listed in Admin -> Printer (a note says so).
-- The printer settings themselves (App ID, App key, serial number) live in site_settings (key 'printer'), no SQL.

create table if not exists print_jobs (
  id           bigint generated always as identity primary key,
  order_id     bigint,                              -- -> orders (empty for a test print)
  order_number text,
  trade_no     text not null,                       -- the id sent to SUNMI for this job
  kind         text not null default 'order',       -- order | test
  source       text not null default 'manual',      -- payment | manual | test
  status       text not null default 'queued',      -- queued | sent | failed
  copies       int  not null default 1,
  attempts     int  not null default 0,
  error        text,
  response     jsonb,                               -- SUNMI's answer in short form: { http, code, message }
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'print_jobs_order_id_fkey') then
    alter table public.print_jobs
      add constraint print_jobs_order_id_fkey foreign key (order_id) references orders(id) on delete cascade;
  end if;
end $$;

create index if not exists idx_print_jobs_created on print_jobs (created_at desc);
create index if not exists idx_print_jobs_order   on print_jobs (order_id);

alter table print_jobs enable row level security;   -- no policies: the browser cannot read or write it, only the server

-- make the API see the new table straight away
notify pgrst, 'reload schema';
