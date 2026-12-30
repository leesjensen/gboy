-- "Thoughts": a signed-in user's star rating, tags and note about a recipe,
-- all optional, one row per user per recipe. They live in the ratings table
-- (renaming it would break app versions that still call rate_recipe), so a
-- row can now have no stars. Like ratings, thoughts are private to the user
-- (admins can see and remove any); the public totals still count stars only.
--   supabase.rpc('save_recipe_thoughts', { p_recipe_id: 'chicken-alfredo', p_stars: 5,
--     p_tags: ['favorite'], p_note: 'Doubled the garlic.' })
-- A save with no stars, tags or note removes the row.
--
-- Cooking notes move here too: each signed-in cook's notes from
-- cooking_history become their note on that recipe, dated, and record_cooking
-- now adds a note it's given (from older app versions) to that note instead.

alter table public.ratings
  alter column stars drop not null,
  add column tags text[] not null default '{}'
    constraint ratings_tags_check check (tags <@ array['want-to-make', 'favorite', 'good-for-guests', 'needs-changes', 'never-again']::text[]),
  add column note text
    constraint ratings_note_check check (char_length(note) between 1 and 2000);

create index ratings_user_updated_idx on public.ratings (user_id, updated_at desc);
drop index public.ratings_user_idx;

grant insert (note, tags) on public.ratings to authenticated;
grant update (note, tags) on public.ratings to authenticated;

-- Totals count only rows with stars.
create or replace function public.refresh_recipe_rating_stats(p_recipe_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer;
  sum_stars integer;
begin
  select count(stars), coalesce(sum(stars), 0) into total, sum_stars
  from public.ratings
  where recipe_id = p_recipe_id;

  if total = 0 then
    delete from public.recipe_rating_stats where recipe_id = p_recipe_id;
  else
    insert into public.recipe_rating_stats (recipe_id, rating_count, rating_sum)
    values (p_recipe_id, total, sum_stars)
    on conflict (recipe_id) do update
      set rating_count = excluded.rating_count, rating_sum = excluded.rating_sum;
  end if;
end;
$$;

-- Sets everything the user thinks about a recipe at once. Tags are kept in
-- the order of the list above, without repeats; a blank note means none.
create function public.save_recipe_thoughts(p_recipe_id text, p_stars integer, p_tags text[], p_note text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  clean_note text := nullif(btrim(p_note), '');
  clean_tags text[];
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to save your thoughts.' using errcode = '42501';
  end if;
  if char_length(clean_note) > 2000 then
    raise exception 'Notes can be up to 2000 characters.' using errcode = '22001';
  end if;
  select coalesce(array_agg(tag order by position), '{}') into clean_tags
  from unnest(array['want-to-make', 'favorite', 'good-for-guests', 'needs-changes', 'never-again']) with ordinality as allowed (tag, position)
  where tag = any (coalesce(p_tags, '{}'));
  if not coalesce(p_tags, '{}') <@ clean_tags then
    raise exception 'That tag isn''t one of the choices.' using errcode = '22023';
  end if;

  if p_stars is null and clean_note is null and cardinality(clean_tags) = 0 then
    delete from public.ratings where recipe_id = p_recipe_id and user_id = (select auth.uid());
  else
    insert into public.ratings (recipe_id, user_id, stars, tags, note)
    values (p_recipe_id, (select auth.uid()), p_stars, clean_tags, clean_note)
    on conflict (recipe_id, user_id) do update
      set stars = excluded.stars, tags = excluded.tags, note = excluded.note, updated_at = now();
  end if;
end;
$$;

revoke all on function public.save_recipe_thoughts(text, integer, text[], text) from public, anon;
grant execute on function public.save_recipe_thoughts(text, integer, text[], text) to authenticated;

-- Older app versions: rate or (null) unrate, keeping any tags and note.
create or replace function public.rate_recipe(p_recipe_id text, p_stars integer)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to rate recipes.' using errcode = '42501';
  end if;
  if p_stars is null then
    update public.ratings set stars = null, updated_at = now()
    where recipe_id = p_recipe_id and user_id = (select auth.uid());
    delete from public.ratings
    where recipe_id = p_recipe_id and user_id = (select auth.uid())
      and note is null and cardinality(tags) = 0;
  else
    insert into public.ratings (recipe_id, user_id, stars)
    values (p_recipe_id, (select auth.uid()), p_stars)
    on conflict (recipe_id, user_id) do update
      set stars = excluded.stars, updated_at = now();
  end if;
end;
$$;

-- A dated line for a note moved from cooking: "Dec 3, 2026: Doubled the garlic."
create function pg_temp.dated(p_at timestamptz, p_note text)
returns text
language sql
as $$ select to_char(p_at at time zone 'America/Denver', 'Mon FMDD, YYYY') || ': ' || p_note $$;

insert into public.ratings (recipe_id, user_id, note, created_at, updated_at)
select recipe_id, user_id,
       left(string_agg(pg_temp.dated(cooked_at, note), E'\n\n' order by cooked_at), 2000),
       min(cooked_at), max(cooked_at)
from public.cooking_history
where user_id is not null and note is not null
group by recipe_id, user_id
on conflict (recipe_id, user_id) do update
  set note = excluded.note, updated_at = greatest(public.ratings.updated_at, excluded.updated_at);

update public.cooking_history set note = null where user_id is not null and note is not null;

-- Signed-in cooks' notes go to their thoughts on the recipe (dated, after
-- any note already there); anonymous cooks' notes stay with the cooking.
create or replace function public.record_cooking(p_recipe_id text, p_note text default null)
returns table (cooked_count integer, cook_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_note text := nullif(btrim(p_note), '');
  cook uuid := (select auth.uid());
  line text;
begin
  if char_length(clean_note) > 2000 then
    raise exception 'Notes can be up to 2000 characters.' using errcode = '22001';
  end if;
  if cook is not null and clean_note is not null then
    line := to_char(now() at time zone 'America/Denver', 'Mon FMDD, YYYY') || ': ' || clean_note;
    insert into public.ratings (recipe_id, user_id, note)
    values (p_recipe_id, cook, left(line, 2000))
    on conflict (recipe_id, user_id) do update
      set note = left(coalesce(public.ratings.note || E'\n\n', '') || excluded.note, 2000), updated_at = now();
    clean_note := null;
  end if;
  insert into public.cooking_history (recipe_id, user_id, note)
  values (p_recipe_id, cook, clean_note);
  return query
    select s.cooked_count, s.cook_count from public.recipe_cooking_stats s where s.recipe_id = p_recipe_id;
end;
$$;
