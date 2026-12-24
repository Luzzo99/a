-- Every table that belongs to a person references users(id) with ON DELETE CASCADE, so that
-- deleting the account deletes the data. Timestamps have millisecond precision, like JavaScript
-- dates: cursors built from them compare exactly.

create extension if not exists vector;

-- Full-text queries ------------------------------------------------------------------------------

-- Any of the words, for finding text related to a sentence.
create function related_query(sentence text) returns tsquery language sql stable as $$
  select coalesce(string_agg(quote_literal(lexeme), ' | '), '')::tsquery
  from unnest(to_tsvector('italian'::regconfig, sentence))
$$;

-- All the words, each one also as a prefix, for searching while the user types.
create function typed_query(words text[]) returns tsquery language sql stable as $$
  select coalesce(
    string_agg(
      format('(%s | %s:*)', plainto_tsquery('italian'::regconfig, word), quote_literal(word)),
      ' & '
    ),
    ''
  )::tsquery
  from unnest(words) as word
  where numnode(plainto_tsquery('italian'::regconfig, word)) > 0
$$;

-- Accounts and sessions ------------------------------------------------------------------------

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  password_hash text not null,
  display_name text not null,
  locale text not null default 'it' check (locale in ('it', 'en')),
  timezone text not null default 'Europe/Rome',
  plan text not null default 'free' check (plan in ('free', 'pro')),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now()
);

create table user_settings (
  user_id uuid primary key references users (id) on delete cascade,
  settings jsonb not null,
  updated_at timestamptz(3) not null default now()
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  device_name text not null,
  platform text not null check (platform in ('ios', 'android', 'web')),
  app_version text,
  ip text,
  created_at timestamptz(3) not null default now(),
  last_seen_at timestamptz(3) not null default now(),
  revoked_at timestamptz(3)
);
create index sessions_user_idx on sessions (user_id, last_seen_at desc) where revoked_at is null;

-- Only hashes are stored: a copy of the database does not give access to any account.
create table refresh_tokens (
  token_hash text primary key,
  session_id uuid not null references sessions (id) on delete cascade,
  expires_at timestamptz(3) not null,
  used_at timestamptz(3),
  created_at timestamptz(3) not null default now()
);
create index refresh_tokens_session_idx on refresh_tokens (session_id);

create table password_resets (
  token_hash text primary key,
  user_id uuid not null references users (id) on delete cascade,
  expires_at timestamptz(3) not null,
  used_at timestamptz(3)
);

-- Projects and to-dos ---------------------------------------------------------------------------

create table projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  description text not null default '',
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now()
);
create index projects_user_idx on projects (user_id, created_at desc);

create table todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid references projects (id) on delete set null,
  title text not null,
  notes text not null default '',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  due_at timestamptz(3),
  completed_at timestamptz(3),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now()
);
create index todos_open_idx on todos (user_id, due_at) where completed_at is null;
create index todos_user_idx on todos (user_id, created_at desc);

-- Agents and conversations -----------------------------------------------------------------------

create table custom_agents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  description text not null,
  instructions text not null,
  tools text[] not null default '{}',
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now()
);
create index custom_agents_user_idx on custom_agents (user_id);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid references projects (id) on delete set null,
  agent_id text not null,
  title text,
  -- Set by the user: the automatic title never replaces it.
  title_locked boolean not null default false,
  archived boolean not null default false,
  summary text,
  -- Messages up to these positions are already in the summary / already searched for memories.
  summarized_seq bigint not null default 0,
  learned_seq bigint not null default 0,
  last_message_at timestamptz(3),
  last_message_preview text,
  created_at timestamptz(3) not null default now()
);
create index conversations_user_idx on conversations
  (user_id, archived, (coalesce(last_message_at, created_at)) desc, id desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  conversation_id uuid not null references conversations (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  agent_id text,
  run_id uuid,
  source text not null default 'text' check (source in ('text', 'voice', 'automation')),
  activities jsonb not null default '[]',
  -- Third-party sources the text derives from. They keep the following runs tainted.
  untrusted_sources text[] not null default '{}',
  -- Client id of a text message or provider id of a voice one: makes retries idempotent.
  external_id text,
  created_at timestamptz(3) not null default now(),
  search tsvector generated always as (to_tsvector('italian'::regconfig, content)) stored,
  unique (conversation_id, external_id)
);
create index messages_conversation_idx on messages (conversation_id, seq desc);
create index messages_search_idx on messages using gin (search);
create index messages_user_idx on messages (user_id);

-- Memory ------------------------------------------------------------------------------------------

-- Vectors are searched exactly within one user, so there is no approximate index: it would be
-- shared by all users and return too few rows after filtering.
create table memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('fact', 'preference', 'project', 'episode')),
  content text not null,
  importance real not null default 0.5,
  pinned boolean not null default false,
  project_id uuid references projects (id) on delete cascade,
  source text not null check (source in ('user', 'conversation', 'agent')),
  conversation_id uuid references conversations (id) on delete set null,
  embedding vector(1536) not null,
  embedding_model text not null,
  access_count integer not null default 0,
  last_accessed_at timestamptz(3),
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now(),
  search tsvector generated always as (to_tsvector('italian'::regconfig, content)) stored
);
create index memories_user_idx on memories (user_id, created_at desc, id desc);
create index memories_search_idx on memories using gin (search);

-- Work done by agents ------------------------------------------------------------------------------

create table automations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  trigger jsonb not null,
  action jsonb not null,
  enabled boolean not null default true,
  webhook_secret_hash text,
  next_run_at timestamptz(3),
  last_run_at timestamptz(3),
  run_count integer not null default 0,
  created_at timestamptz(3) not null default now(),
  updated_at timestamptz(3) not null default now()
);
create index automations_user_idx on automations (user_id, created_at desc);
create index automations_due_idx on automations (next_run_at) where enabled;

create table goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete set null,
  automation_id uuid references automations (id) on delete set null,
  objective text not null,
  -- Third-party text that came with the objective, such as the body of a webhook.
  input text,
  mode text not null check (mode in ('manual', 'assisted', 'autonomous')),
  status text not null default 'planning',
  -- Every step is over and the final answer is being written.
  closing boolean not null default false,
  result text,
  error text,
  untrusted_sources text[] not null default '{}',
  created_at timestamptz(3) not null default now(),
  finished_at timestamptz(3)
);
create index goals_user_idx on goals (user_id, created_at desc, id desc);

create table goal_steps (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references goals (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  key text not null,
  position integer not null,
  title text not null,
  agent_id text not null,
  instructions text not null,
  depends_on text[] not null default '{}',
  success_criteria text not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  output text,
  error text,
  verification jsonb,
  started_at timestamptz(3),
  finished_at timestamptz(3),
  unique (goal_id, key)
);

create table automation_runs (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references automations (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  scheduled_for timestamptz(3) not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  input text,
  goal_id uuid references goals (id) on delete set null,
  error text,
  created_at timestamptz(3) not null default now()
);
create index automation_runs_idx on automation_runs (automation_id, created_at desc, id desc);

create table voice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  conversation_id uuid not null references conversations (id) on delete cascade,
  model text not null,
  max_seconds integer not null,
  -- Seconds charged to the user, known once the session is over.
  seconds integer,
  -- Null until the call is opened. The id lets the server end it at the provider.
  connected_at timestamptz(3),
  provider_call_id text,
  -- What the tools have read so far: every call is judged on the whole session.
  untrusted_sources text[] not null default '{}',
  seen_urls text[] not null default '{}',
  -- Tool calls not yet attached to a spoken answer.
  activities jsonb not null default '[]',
  created_at timestamptz(3) not null default now(),
  last_seen_at timestamptz(3) not null default now(),
  ended_at timestamptz(3)
);
create index voice_sessions_open_idx on voice_sessions (user_id) where ended_at is null;

create table agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('chat', 'step', 'voice')),
  agent_id text not null,
  mode text not null check (mode in ('manual', 'assisted', 'autonomous')),
  conversation_id uuid references conversations (id) on delete cascade,
  goal_id uuid references goals (id) on delete cascade,
  goal_step_id uuid references goal_steps (id) on delete cascade,
  voice_session_id uuid references voice_sessions (id) on delete cascade,
  -- Id given by the realtime provider: the same call sent twice runs once.
  voice_call_id text,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled')
  ),
  -- Resumable state. Null before the first checkpoint of a chat answer and once the run is over.
  state jsonb,
  activities jsonb not null default '[]',
  -- Changes every time a worker takes the run: a worker that lost it can no longer write.
  executor uuid,
  cancel_requested boolean not null default false,
  error_code text,
  error_message text,
  created_at timestamptz(3) not null default now(),
  finished_at timestamptz(3),
  unique (voice_session_id, voice_call_id)
);
create index agent_runs_conversation_idx on agent_runs (conversation_id, created_at desc);
create index agent_runs_step_idx on agent_runs (goal_step_id);
create index agent_runs_user_idx on agent_runs (user_id);
-- At most one answer at a time in a conversation.
create unique index agent_runs_active_chat_idx on agent_runs (conversation_id)
  where kind = 'chat' and status in ('queued', 'running', 'awaiting_approval');

-- What really happened: the evidence used to verify steps and to avoid repeating an action.
create table tool_executions (
  run_id uuid not null references agent_runs (id) on delete cascade,
  call_id text not null,
  user_id uuid not null references users (id) on delete cascade,
  tool text not null,
  status text not null check (status in ('started', 'completed', 'failed', 'denied')),
  summary text not null default '',
  output text,
  created_at timestamptz(3) not null default now(),
  finished_at timestamptz(3),
  primary key (run_id, call_id)
);

create table approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  run_id uuid not null references agent_runs (id) on delete cascade,
  goal_id uuid references goals (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete cascade,
  agent_id text not null,
  call_id text not null,
  -- Order of the actions inside the same answer.
  position smallint not null,
  tool text not null,
  tool_title text not null,
  risk text not null,
  reason text not null,
  summary text not null,
  args jsonb not null,
  grant_scopes text[] not null default '{}',
  status text not null default 'pending' check (
    status in ('pending', 'approved', 'denied', 'expired', 'cancelled')
  ),
  note text,
  expires_at timestamptz(3) not null,
  decided_at timestamptz(3),
  created_at timestamptz(3) not null default now(),
  unique (run_id, call_id)
);
create index approvals_user_idx on approvals (user_id, created_at desc, id desc);
create index approvals_pending_idx on approvals (expires_at) where status = 'pending';

-- To-dos, projects, transactions and automations an agent wrote after reading third-party text.
-- Reading them again taints the run, so an instruction cannot hide in them and strike later.
create table untrusted_items (
  item_id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  created_at timestamptz(3) not null default now()
);
create index untrusted_items_user_idx on untrusted_items (user_id);

-- Permissions and integrations -----------------------------------------------------------------------

create table permission_grants (
  user_id uuid not null references users (id) on delete cascade,
  scope text not null,
  granted_at timestamptz(3) not null default now(),
  primary key (user_id, scope)
);

create table tool_rules (
  user_id uuid not null references users (id) on delete cascade,
  tool text not null,
  rule text not null check (rule in ('always_allow', 'always_ask', 'never')),
  primary key (user_id, tool)
);

create table integrations (
  user_id uuid not null references users (id) on delete cascade,
  provider text not null check (provider in ('google', 'home_assistant', 'http_api', 'device')),
  status text not null default 'connected' check (status in ('connected', 'error')),
  account_label text,
  -- Encrypted with AES-256-GCM, bound to the user and the provider.
  credentials text,
  config jsonb not null default '{}',
  last_error text,
  connected_at timestamptz(3) not null default now(),
  primary key (user_id, provider)
);

-- Documents -------------------------------------------------------------------------------------------

create table documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  project_id uuid references projects (id) on delete set null,
  name text not null,
  mime_type text not null,
  size integer not null,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  error text,
  -- Original bytes, kept only until the text has been extracted.
  upload bytea,
  content text,
  chunk_count integer not null default 0,
  created_at timestamptz(3) not null default now()
);
create index documents_user_idx on documents (user_id, created_at desc, id desc);

create table document_chunks (
  document_id uuid not null references documents (id) on delete cascade,
  position integer not null,
  user_id uuid not null references users (id) on delete cascade,
  content text not null,
  embedding vector(1536) not null,
  embedding_model text not null,
  search tsvector generated always as (to_tsvector('italian'::regconfig, content)) stored,
  primary key (document_id, position)
);
create index document_chunks_user_idx on document_chunks (user_id);
create index document_chunks_search_idx on document_chunks using gin (search);

-- Finance ledger ----------------------------------------------------------------------------------------

create table transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('income', 'expense')),
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null,
  category text not null,
  description text not null default '',
  occurred_on date not null,
  created_at timestamptz(3) not null default now()
);
create index transactions_user_idx on transactions (user_id, occurred_on desc, id desc);

-- Notifications and phone bridge ---------------------------------------------------------------------------

create table push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  session_id uuid not null references sessions (id) on delete cascade,
  provider text not null check (provider in ('apns', 'fcm')),
  environment text not null default 'production',
  token text not null,
  token_hash text not null unique,
  created_at timestamptz(3) not null default now()
);
create index push_devices_user_idx on push_devices (user_id);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  data jsonb not null default '{}',
  dedupe_key text,
  read_at timestamptz(3),
  created_at timestamptz(3) not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on notifications (user_id, created_at desc, id desc);

create table device_commands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null,
  args jsonb not null,
  status text not null default 'pending' check (
    status in ('pending', 'completed', 'failed', 'expired')
  ),
  result jsonb,
  error text,
  expires_at timestamptz(3) not null,
  created_at timestamptz(3) not null default now()
);
create index device_commands_pending_idx on device_commands (user_id) where status = 'pending';

-- Limits, jobs and audit --------------------------------------------------------------------------------------

create table usage_daily (
  user_id uuid not null references users (id) on delete cascade,
  day date not null,
  tokens bigint not null default 0,
  voice_seconds integer not null default 0,
  primary key (user_id, day)
);

create table jobs (
  id bigint generated always as identity primary key,
  queue text not null,
  type text not null,
  payload jsonb not null,
  state text not null default 'queued' check (state in ('queued', 'running', 'dead')),
  run_at timestamptz(3) not null default now(),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  dedupe_key text,
  locked_by uuid,
  locked_until timestamptz(3),
  last_error text,
  created_at timestamptz(3) not null default now()
);
create index jobs_ready_idx on jobs (queue, run_at) where state = 'queued';
create index jobs_leased_idx on jobs (locked_until) where state = 'running';
create unique index jobs_dedupe_idx on jobs (dedupe_key) where state = 'queued';

create table audit_log (
  id bigint generated always as identity primary key,
  user_id uuid references users (id) on delete cascade,
  actor text not null check (actor in ('user', 'agent', 'system')),
  action text not null,
  target text,
  outcome text not null check (outcome in ('success', 'denied', 'failure')),
  metadata jsonb not null default '{}',
  ip text,
  created_at timestamptz(3) not null default now()
);
create index audit_log_user_idx on audit_log (user_id, id desc);

create function forbid_audit_update() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end;
$$;

create trigger audit_log_immutable before update on audit_log
  for each row execute function forbid_audit_update();
