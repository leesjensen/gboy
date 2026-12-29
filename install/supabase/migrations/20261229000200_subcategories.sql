-- Subcategories become real rows: each category keeps an ordered list that
-- admins manage in the app (#/category/:id/edit). A recipe still stores its
-- subcategory's name in recipes.subcategory (null for none), so reads and
-- search don't change; a foreign key keeps it to a name listed for the
-- recipe's category. Renaming a subcategory renames it on its recipes, and
-- deleting one clears it from them (or delete_subcategory moves them first).

create table public.subcategories (
  id           bigint generated always as identity primary key,
  category_id  text not null references public.categories (id) on update cascade on delete cascade,
  name         text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  position     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (category_id, name)
);

-- No two names in a category that differ only in case.
create unique index subcategories_category_name_ci on public.subcategories (category_id, lower(name));

create trigger subcategories_audit
  before insert or update on public.subcategories
  for each row execute function public.set_audit_fields();

-- Every subcategory recipes use today, alphabetical with "Other …" last.
insert into public.subcategories (category_id, name, position)
select category_id, name,
       row_number() over (partition by category_id order by name ilike 'other %', name) - 1
from (select distinct category_id, btrim(subcategory) as name from public.recipes where btrim(subcategory) <> '') used;

alter table public.recipes
  alter column subcategory drop default,
  alter column subcategory drop not null;

update public.recipes set subcategory = nullif(btrim(subcategory), '')
where subcategory is distinct from nullif(btrim(subcategory), '');

alter table public.recipes
  add constraint recipes_subcategory_fkey foreign key (category_id, subcategory)
    references public.subcategories (category_id, name)
    on update cascade
    on delete set null (subcategory);

create index recipes_subcategory_idx on public.recipes (category_id, subcategory);

-- '' (or spaces) means no subcategory, as older app versions send it.
create function public.recipes_blank_subcategory()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.subcategory := nullif(btrim(new.subcategory), '');
  return new;
end;
$$;

create trigger recipes_blank_subcategory
  before insert or update of subcategory on public.recipes
  for each row execute function public.recipes_blank_subcategory();

-- Anyone may read them; category admins (a '*' grant today) may change them.
alter table public.subcategories enable row level security;
revoke all on public.subcategories from anon, authenticated;
grant select on public.subcategories to anon, authenticated;
grant insert, update, delete on public.subcategories to authenticated;

create policy "Public can read subcategories"
  on public.subcategories for select
  using (true);
create policy "Admins can insert subcategories"
  on public.subcategories for insert to authenticated
  with check (public.has_role('admin', 'category/' || category_id));
create policy "Admins can update subcategories"
  on public.subcategories for update to authenticated
  using (public.has_role('admin', 'category/' || category_id))
  with check (public.has_role('admin', 'category/' || category_id));
create policy "Admins can delete subcategories"
  on public.subcategories for delete to authenticated
  using (public.has_role('admin', 'category/' || category_id));

-- Reorders one category's subcategories: p_ids lists all of them in the new
-- order. Runs as the caller, so RLS limits it to category admins.
create function public.reorder_subcategories(p_category text, p_ids bigint[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.subcategories s
  set position = o.position - 1
  from unnest(p_ids) with ordinality as o (id, position)
  where s.id = o.id and s.category_id = p_category and s.position is distinct from o.position - 1;
  if exists (
    select 1 from public.subcategories s
    join unnest(p_ids) with ordinality as o (id, position) on o.id = s.id
    where s.category_id = p_category and s.position is distinct from o.position - 1
  ) then
    raise exception 'Your account is not allowed to reorder subcategories.' using errcode = '42501';
  end if;
end;
$$;

-- Deletes a subcategory. With p_move_to (another subcategory of the same
-- category), its recipes move there first, which merges the two; without it
-- they're left with no subcategory. Returns how many recipes it had. Runs as
-- the caller: the recipe updates need recipe admin rights, the delete
-- category admin rights.
create function public.delete_subcategory(p_id bigint, p_move_to bigint default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  source public.subcategories;
  target public.subcategories;
  affected integer;
begin
  select * into source from public.subcategories where id = p_id;
  if not found then
    raise exception 'That subcategory no longer exists.' using errcode = 'P0002';
  end if;
  select count(*) into affected from public.recipes
  where category_id = source.category_id and subcategory = source.name;

  if p_move_to is not null then
    select * into target from public.subcategories where id = p_move_to;
    if not found or target.category_id <> source.category_id or target.id = source.id then
      raise exception 'Choose another subcategory of the same category.' using errcode = '22023';
    end if;
    update public.recipes set subcategory = target.name
    where category_id = source.category_id and subcategory = source.name;
    if exists (select 1 from public.recipes where category_id = source.category_id and subcategory = source.name) then
      raise exception 'Your account is not allowed to move these recipes.' using errcode = '42501';
    end if;
  end if;

  delete from public.subcategories where id = p_id;
  if not found then
    raise exception 'Your account is not allowed to delete subcategories.' using errcode = '42501';
  end if;
  return affected;
end;
$$;

revoke all on function public.reorder_subcategories(text, bigint[]) from public, anon;
revoke all on function public.delete_subcategory(bigint, bigint) from public, anon;
grant execute on function public.reorder_subcategories(text, bigint[]) to authenticated;
grant execute on function public.delete_subcategory(bigint, bigint) to authenticated;
