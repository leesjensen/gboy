-- Cooking history: one row each time someone finishes cooking a recipe in
-- cooking mode, with an optional note about how it went. Signed-in chefs'
-- rows carry their user id; anyone not signed in is recorded as anonymous
-- (user_id null). Notes are private to the chef (and recipe admins); everyone
-- can read the per-recipe totals in recipe_cooking_stats.
--   supabase.rpc('record_cooking', { p_recipe_id: 'chicken-alfredo', p_note: 'Doubled the garlic.' })

create table public.cooking_history (
  id         bigint generated always as identity primary key,
  recipe_id  text not null references public.recipes (id) on update cascade on delete cascade,
  user_id    uuid references auth.users (id) on delete cascade,
  cooked_at  timestamptz not null default now(),
  note       text check (char_length(note) between 1 and 2000)
);

create index cooking_history_user_idx on public.cooking_history (user_id, recipe_id, cooked_at desc);
create index cooking_history_recipe_idx on public.cooking_history (recipe_id);

-- Per-recipe totals, maintained by the trigger below. cooked_count is every
-- time it was cooked; cook_count is how many people cooked it (each signed-in
-- chef once, and each anonymous cooking once, since those can't be told
-- apart). A row exists only while a recipe has been cooked at least once.
create table public.recipe_cooking_stats (
  recipe_id     text primary key,
  cooked_count  integer not null check (cooked_count > 0),
  cook_count    integer not null check (cook_count > 0),
  last_cooked   timestamptz not null
);

create function public.refresh_recipe_cooking_stats(p_recipe_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  total integer;
  people integer;
  latest timestamptz;
begin
  select count(*), count(distinct user_id) + count(*) filter (where user_id is null), max(cooked_at)
    into total, people, latest
  from public.cooking_history
  where recipe_id = p_recipe_id;

  if total = 0 then
    delete from public.recipe_cooking_stats where recipe_id = p_recipe_id;
  else
    insert into public.recipe_cooking_stats (recipe_id, cooked_count, cook_count, last_cooked)
    values (p_recipe_id, total, people, latest)
    on conflict (recipe_id) do update
      set cooked_count = excluded.cooked_count, cook_count = excluded.cook_count, last_cooked = excluded.last_cooked;
  end if;
end;
$$;

revoke all on function public.refresh_recipe_cooking_stats(text) from public, anon, authenticated;

create function public.cooking_history_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.refresh_recipe_cooking_stats(old.recipe_id);
  end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.recipe_id is distinct from old.recipe_id) then
    perform public.refresh_recipe_cooking_stats(new.recipe_id);
  end if;
  return null;
end;
$$;

revoke all on function public.cooking_history_changed() from public, anon, authenticated;

create trigger cooking_history_refresh_stats
  after insert or update or delete on public.cooking_history
  for each row execute function public.cooking_history_changed();

-- Records that the caller finished cooking a recipe: as themselves when
-- signed in, as anonymous otherwise. The note is trimmed; blank means none.
-- Returns the recipe's new totals.
create function public.record_cooking(p_recipe_id text, p_note text default null)
returns table (cooked_count integer, cook_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_note text := nullif(btrim(p_note), '');
begin
  if char_length(clean_note) > 2000 then
    raise exception 'Notes can be up to 2000 characters.' using errcode = '22001';
  end if;
  insert into public.cooking_history (recipe_id, user_id, note)
  values (p_recipe_id, (select auth.uid()), clean_note);
  return query
    select s.cooked_count, s.cook_count from public.recipe_cooking_stats s where s.recipe_id = p_recipe_id;
end;
$$;

revoke all on function public.record_cooking(text, text) from public;
grant execute on function public.record_cooking(text, text) to anon, authenticated;

-- Row level security. Rows are only added through record_cooking.
alter table public.cooking_history enable row level security;
alter table public.recipe_cooking_stats enable row level security;

revoke all on public.cooking_history, public.recipe_cooking_stats from anon, authenticated;
grant select, delete on public.cooking_history to authenticated;
grant update (note) on public.cooking_history to authenticated;
grant select on public.recipe_cooking_stats to anon, authenticated;

create policy "Chefs see their own history; admins see all"
  on public.cooking_history for select
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role('admin', 'recipe/' || recipe_id));

create policy "Chefs edit their own notes"
  on public.cooking_history for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Chefs remove their own history; admins remove any"
  on public.cooking_history for delete
  to authenticated
  using (user_id = (select auth.uid()) or public.has_role('admin', 'recipe/' || recipe_id));

create policy "Anyone can read cooking totals"
  on public.recipe_cooking_stats for select
  to anon, authenticated
  using (true);
