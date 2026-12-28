-- The history of what JARVIS has done, the most recent first.
create index tool_executions_user_idx on tool_executions (user_id, finished_at desc)
  where finished_at is not null;
