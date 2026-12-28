-- Computers linked to JARVIS, and the work done on them.
alter table integrations drop constraint integrations_provider_check;
alter table integrations add constraint integrations_provider_check
  check (provider in ('google', 'home_assistant', 'http_api', 'device', 'computer'));

create table computers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  -- SHA-256 of what the computer shows at every request.
  token_hash text not null unique,
  profile jsonb not null,
  last_seen_at timestamptz(3),
  created_at timestamptz(3) not null default now()
);
create index computers_user_idx on computers (user_id, created_at);

create table computer_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  computer_id uuid not null references computers (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete set null,
  agent_id text not null,
  -- The call that started it: asked again after an interruption, it finds the same task.
  run_id uuid references agent_runs (id) on delete set null,
  call_id text,
  title text not null,
  work jsonb not null,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'completed', 'failed', 'stopped')
  ),
  step text,
  -- The last part of what it wrote.
  output text not null default '',
  -- How many reports have arrived, which is also the number of the next one.
  reports integer not null default 0,
  result jsonb,
  error text,
  stop_requested boolean not null default false,
  undone boolean not null default false,
  -- The answer was given while it was still going on: the conversation waits for the outcome.
  follow_up boolean not null default false,
  created_at timestamptz(3) not null default now(),
  reported_at timestamptz(3) not null default now(),
  finished_at timestamptz(3),
  unique (run_id, call_id)
);
create index computer_tasks_user_idx on computer_tasks (user_id, created_at desc, id desc);
create index computer_tasks_active_idx on computer_tasks (computer_id)
  where status in ('queued', 'running');
