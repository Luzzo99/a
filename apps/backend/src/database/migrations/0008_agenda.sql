-- The engagements of the user, kept by JARVIS itself: the agenda needs no other calendar.
create table appointments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  title text not null,
  notes text not null default '',
  location text not null default '',
  -- The first time, when it repeats. Whole days go from midnight to midnight in `timezone`.
  starts_at timestamptz(3) not null,
  ends_at timestamptz(3) not null,
  all_day boolean not null default false,
  timezone text not null,
  repeat text check (repeat in ('daily', 'weekdays', 'weekly', 'monthly', 'yearly')),
  repeat_until date,
  -- Days on which it would begin, and does not.
  skipped text[] not null default '{}',
  notice_minutes integer,
  -- When the user has to be told of the next time.
  next_notice_at timestamptz(3),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now(),
  check (ends_at > starts_at)
);
create index appointments_user_idx on appointments (user_id, starts_at);
create index appointments_notice_idx on appointments (next_notice_at)
  where next_notice_at is not null;

-- Free text, written or dictated.
create table notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid references projects (id) on delete set null,
  content text not null,
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now(),
  search tsvector generated always as (to_tsvector('italian'::regconfig, content)) stored
);
create index notes_user_idx on notes (user_id, updated_at desc, id desc);
create index notes_search_idx on notes using gin (search);
create index notes_project_idx on notes (project_id) where project_id is not null;
