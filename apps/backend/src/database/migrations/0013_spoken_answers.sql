-- JARVIS now reads his answers aloud and calls people "signore". A part of the settings is stored as a
-- whole, so whoever had changed anything in these two would have kept the old values of the rest.
-- Who had already chosen how to be called is not touched.
update user_settings
set settings = jsonb_set(settings, '{voice,speakReplies}', 'true')
where settings ? 'voice';

update user_settings
set settings = jsonb_set(settings, '{personality}',
  (settings -> 'personality') || '{"address": "signore", "formal": true}')
where settings ? 'personality' and coalesce(settings #>> '{personality,address}', '') = '';
