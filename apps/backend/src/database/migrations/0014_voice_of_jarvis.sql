-- JARVIS has a voice of his own. Until now "m3" read for whoever had chosen none, and the app wrote it
-- in the settings as soon as the natural voices were there: it was hardly ever anybody's choice.
update user_settings
set settings = jsonb_set(settings, '{voice,voice}', '"jarvis"')
where settings #>> '{voice,voice}' = 'm3';
