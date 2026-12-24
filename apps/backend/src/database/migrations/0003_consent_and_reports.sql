-- When the person agreed that an external AI receives what it needs to answer. Null: not yet, or no
-- longer.
alter table users add column ai_consent_at timestamptz(3);

-- Answers that JARVIS should not have given, as told by who received them. The text is copied: it
-- must stay readable after the conversation is deleted.
create table reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('message', 'goal')),
  target_id uuid not null,
  reason text not null check (reason in ('offensive', 'dangerous', 'wrong', 'other')),
  note text not null,
  content text not null,
  created_at timestamptz(3) not null default now()
);
create index reports_user_idx on reports (user_id);
