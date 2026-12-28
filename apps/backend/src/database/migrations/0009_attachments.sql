-- Photos sent in a conversation. Between being chosen and being sent they belong to no conversation.
create table images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  conversation_id uuid references conversations (id) on delete cascade,
  name text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  size integer not null,
  width integer not null,
  height integer not null,
  data bytea not null,
  -- No model could open it: it would stop every following answer of its conversation.
  unreadable boolean not null default false,
  created_at timestamptz(3) not null default now()
);
-- Already compressed: trying again would only take time.
alter table images alter column data set storage external;
create index images_user_idx on images (user_id);
create index images_conversation_idx on images (conversation_id);

-- What went with a message: photos, and documents that the user may have deleted since.
alter table messages add column attachments jsonb not null default '[]';
