-- While it is set JARVIS answers and reads what it already has, and does nothing else.
alter table users add column locked_at timestamptz(3);

-- The second factor of a sign-in. The row is there from when the key is shown, and counts from when the
-- user has given a first code.
create table second_factors (
  user_id uuid primary key references users (id) on delete cascade,
  -- Encrypted: who reads the database cannot make the codes.
  secret text not null,
  enabled_at timestamptz(3),
  -- The half minute of the last code accepted: each one is good once.
  last_step bigint not null default 0,
  -- Hashes of those not used yet.
  recovery_codes text[] not null default '{}'
);

-- A year of the register can be long: what the page about security counts is found at once.
create index audit_log_sign_in_idx on audit_log (user_id, id)
  where action in (
    'auth.login', 'auth.second_factor_asked', 'auth.second_factor_failed',
    'auth.password_changed', 'auth.password_reset'
  );
