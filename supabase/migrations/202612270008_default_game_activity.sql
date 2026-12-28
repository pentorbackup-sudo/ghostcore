-- New profiles share detected game activity while online by default.
-- Existing choices are preserved and can be changed in the app settings.
alter table public.profiles
  alter column share_game_activity set default true;

notify pgrst, 'reload schema';
