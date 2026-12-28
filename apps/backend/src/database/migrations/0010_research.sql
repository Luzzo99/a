-- What was found on the web, to read it again without searching again.
create table searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete cascade,
  query text not null,
  answer text not null,
  sources jsonb not null default '[]',
  created_at timestamptz(3) not null default now(),
  search tsvector generated always as (
    to_tsvector('italian'::regconfig, query || ' ' || answer)
  ) stored
);
create index searches_user_idx on searches (user_id, created_at desc, id desc);
create index searches_search_idx on searches using gin (search);
create index searches_conversation_idx on searches (conversation_id)
  where conversation_id is not null;

-- The pages that a text of JARVIS comes from, and what in it comes from none. Null when there is
-- nothing to say.
alter table messages add column citations jsonb;
alter table goal_steps add column citations jsonb;
alter table goals add column citations jsonb;
-- Pages found since the last words of JARVIS, which go with the next ones.
alter table voice_sessions add column sources jsonb not null default '[]';
