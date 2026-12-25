-- The browsers, and the pages added to the home screen of an iPhone.
alter table push_devices drop constraint push_devices_provider_check;
alter table push_devices add constraint push_devices_provider_check
  check (provider in ('apns', 'fcm', 'web'));
