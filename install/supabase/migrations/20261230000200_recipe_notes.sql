-- Notes as separate entries: each note a signed-in person keeps about a
-- recipe is its own row, dated automatically (created_at; updated_at when
-- edited). Private to its author; recipe admins can see and remove any.
-- The single dated note text in ratings.note (20261230000100) is split back
-- into entries here, and that column is dropped. Stars and tags stay in
-- ratings.
--   supabase.from('recipe_notes').insert({ recipe_id: 'chicken-alfredo', note: 'Doubled the garlic.' })

create table public.recipe_notes (
  id          bigint generated always as identity primary key,
  recipe_id   text not null references public.recipes (id) on update cascade on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  note        text not null check (char_length(note) between 1 and 2000 and note = btrim(note)),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index recipe_notes_user_idx on public.recipe_notes (user_id, recipe_id, created_at desc);
create index recipe_notes_recipe_idx on public.recipe_notes (recipe_id);

create function public.recipe_notes_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger recipe_notes_touch
  before update on public.recipe_notes
  for each row execute function public.recipe_notes_touch();

alter table public.recipe_notes enable row level security;
revoke all on public.recipe_notes from anon, authenticated;
grant select, delete on public.recipe_notes to authenticated;
grant insert (recipe_id, note) on public.recipe_notes to authenticated;
grant update (note) on public.recipe_notes to authenticated;

create policy "Users see their own notes; admins see all"
  on public.recipe_notes for select
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role('admin', 'recipe/' || recipe_id));

create policy "Users add their own notes"
  on public.recipe_notes for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "Users edit their own notes"
  on public.recipe_notes for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Users remove their own notes; admins remove any"
  on public.recipe_notes for delete
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role('admin', 'recipe/' || recipe_id));

-- Split "Dec 3, 2026: Doubled the garlic.\n\nDec 9, 2026: ..." into entries.
-- Each takes the time of that day's matching cooking when there is one
-- (the notes came from cookings), otherwise noon that day; a piece without
-- a date takes the row's updated_at.
with pieces as (
  select r.recipe_id, r.user_id, r.updated_at, p.piece, p.n
  from public.ratings r
  cross join lateral regexp_split_to_table(r.note, E'\n\n+') with ordinality as p (piece, n)
  where r.note is not null and btrim(p.piece) <> ''
), parsed as (
  select recipe_id, user_id, updated_at, n,
         to_date(substring(piece from '^([A-Z][a-z]{2} [0-9]{1,2}, [0-9]{4}): '), 'Mon DD, YYYY') as day,
         btrim(regexp_replace(piece, '^[A-Z][a-z]{2} [0-9]{1,2}, [0-9]{4}: ', '')) as text
  from pieces
), ranked as (
  select *, row_number() over (partition by recipe_id, user_id, day order by n) as k from parsed
), cooks as (
  select recipe_id, user_id, (cooked_at at time zone 'America/Denver')::date as day, cooked_at,
         row_number() over (partition by recipe_id, user_id, (cooked_at at time zone 'America/Denver')::date order by cooked_at) as k
  from public.cooking_history
  where user_id is not null
)
insert into public.recipe_notes (recipe_id, user_id, note, created_at, updated_at)
select r.recipe_id, r.user_id, r.text, t.at, t.at
from ranked r
left join cooks c on c.recipe_id = r.recipe_id and c.user_id = r.user_id and c.day = r.day and c.k = r.k
cross join lateral (
  select coalesce(c.cooked_at, (r.day + time '12:00') at time zone 'America/Denver' + r.n * interval '1 second', r.updated_at) as at
) t
where r.text <> '';

-- Rows that only held a note are no longer needed.
delete from public.ratings where note is not null and stars is null and cardinality(tags) = 0;

drop function public.save_recipe_thoughts(text, integer, text[], text);
alter table public.ratings drop column note;

-- Stars and tags at once; neither removes the row.
create function public.save_recipe_thoughts(p_recipe_id text, p_stars integer, p_tags text[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  clean_tags text[];
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to save your thoughts.' using errcode = '42501';
  end if;
  select coalesce(array_agg(tag order by position), '{}') into clean_tags
  from unnest(array['want-to-make', 'favorite', 'good-for-guests', 'needs-changes', 'never-again']) with ordinality as allowed (tag, position)
  where tag = any (coalesce(p_tags, '{}'));
  if not coalesce(p_tags, '{}') <@ clean_tags then
    raise exception 'That tag isn''t one of the choices.' using errcode = '22023';
  end if;

  if p_stars is null and cardinality(clean_tags) = 0 then
    delete from public.ratings where recipe_id = p_recipe_id and user_id = (select auth.uid());
  else
    insert into public.ratings (recipe_id, user_id, stars, tags)
    values (p_recipe_id, (select auth.uid()), p_stars, clean_tags)
    on conflict (recipe_id, user_id) do update
      set stars = excluded.stars, tags = excluded.tags, updated_at = now();
  end if;
end;
$$;

revoke all on function public.save_recipe_thoughts(text, integer, text[]) from public, anon;
grant execute on function public.save_recipe_thoughts(text, integer, text[]) to authenticated;

-- Older app versions: rate or (null) unrate, keeping any tags.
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
    delete from public.ratings
    where recipe_id = p_recipe_id and user_id = (select auth.uid()) and cardinality(tags) = 0;
    update public.ratings set stars = null, updated_at = now()
    where recipe_id = p_recipe_id and user_id = (select auth.uid());
  else
    insert into public.ratings (recipe_id, user_id, stars)
    values (p_recipe_id, (select auth.uid()), p_stars)
    on conflict (recipe_id, user_id) do update
      set stars = excluded.stars, updated_at = now();
  end if;
end;
$$;

-- A signed-in cook's note becomes one of their notes on the recipe, dated
-- now. Anonymous cooks can't see notes again, so theirs aren't kept.
create or replace function public.record_cooking(p_recipe_id text, p_note text default null)
returns table (cooked_count integer, cook_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_note text := nullif(btrim(p_note), '');
  cook uuid := (select auth.uid());
begin
  if char_length(clean_note) > 2000 then
    raise exception 'Notes can be up to 2000 characters.' using errcode = '22001';
  end if;
  insert into public.cooking_history (recipe_id, user_id) values (p_recipe_id, cook);
  if cook is not null and clean_note is not null then
    insert into public.recipe_notes (recipe_id, user_id, note) values (p_recipe_id, cook, clean_note);
  end if;
  return query
    select s.cooked_count, s.cook_count from public.recipe_cooking_stats s where s.recipe_id = p_recipe_id;
end;
$$;
