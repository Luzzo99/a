-- The shortcut of the iPhone with which Siri asks JARVIS something aloud. One for each person: a second
-- one cannot go unnoticed, because with it the first stops working.
create table siri_commands (
  user_id uuid primary key references users (id) on delete cascade,
  -- SHA-256 of the key in its address: who reads the database cannot use it. Null once it opens nothing:
  -- on the iPhone the shortcut is still there, and only its address has to change.
  key_hash text unique,
  -- The device that made it: whoever sends that away takes away the shortcut too.
  session_id uuid references sessions (id) on delete set null,
  -- Whoever asks may hear everything, and not only what fills the day.
  tells_all boolean not null default false,
  created_at timestamptz(3) not null default now(),
  -- When its first words arrived. Before then, what arrives tells how the shortcut was made.
  proved_at timestamptz(3),
  last_used_at timestamptz(3),
  -- One had already asked something with the address of before.
  renewed boolean not null default false,
  problem text check (problem in ('action', 'address', 'method', 'words')),
  -- The last one, which goes on if the next question comes soon.
  conversation_id uuid references conversations (id) on delete set null,
  -- What was answered before then, with another key or other permissions, is not told any more.
  asked_since timestamptz(3) not null default now()
);

-- Asked through Siri, by nobody knows whom: whether the phone is still waiting to say the answer.
alter table agent_runs add column siri text check (siri in ('waiting', 'left')),
  -- When the last phone has begun to wait. Null for what JARVIS goes on with by himself.
  add column siri_at timestamptz(3);
create index agent_runs_siri_idx on agent_runs (user_id, created_at desc) where siri is not null;

-- Marked only because it was said to Siri: words of somebody else for the app, not for Siri itself.
alter table untrusted_items add column siri boolean not null default false;
