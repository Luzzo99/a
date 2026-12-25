-- Set when the phone comes back with the token before this one, because the answer that carried this
-- one never arrived. Whoever shows it afterwards is somebody else.
alter table refresh_tokens add column superseded_at timestamptz(3);
