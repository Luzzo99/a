-- Written by infrastructure/database/backup.sh after each good copy, read by /metrics.
create table backups (
  created_at timestamptz primary key default now(),
  bytes bigint not null check (bytes > 0)
);
