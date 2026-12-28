-- How much of the answer before a message, in characters, had been read aloud when the user began to
-- talk over it. Null when nobody was interrupted.
alter table messages add column heard integer;
