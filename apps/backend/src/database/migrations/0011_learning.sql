-- How the user wants JARVIS to work, learnt from what they correct: a kind of memory of its own.
alter table memories drop constraint memories_kind_check;
alter table memories add constraint memories_kind_check
  check (kind in ('fact', 'preference', 'lesson', 'project', 'episode'));
-- How many times the user had to say it.
alter table memories add column corrections integer not null default 0;

-- The answer that a message corrects and why. It also keeps how that answer began, when others came
-- after it.
alter table messages add column correction jsonb;
-- What is asked again and again is looked for in the last weeks.
create index messages_asked_idx on messages (user_id, created_at desc) where role = 'user';

-- A goal can go on after it has stopped: each time it ends once more.
alter table goals add column attempt integer not null default 1;

-- Suggestions the user has put aside.
create table suggestion_dismissals (
  user_id uuid not null references users (id) on delete cascade,
  key text not null,
  created_at timestamptz(3) not null default now(),
  primary key (user_id, key)
);
