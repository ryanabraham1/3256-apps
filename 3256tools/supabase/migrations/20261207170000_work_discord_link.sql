-- Discord bot: each workspace account can link one Discord user, so updates posted from
-- Discord (the /update command or "Post to 3256tools" on a message) carry the right author.
-- Set by the signed-in user on /discord/link (from a link the bot's /link command gives them).
alter table public.work_access
  add column discord_id text unique check (discord_id ~ '^[0-9]{15,21}$');
