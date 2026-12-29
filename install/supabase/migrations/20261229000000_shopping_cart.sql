-- Shopping cart: each signed-in user's list of ingredients to buy, added from
-- recipe pages (optionally scaled for more or fewer servings). Rows are
-- private to their owner. Each row is one ingredient line as it was when
-- added (already scaled), so editing a recipe later doesn't change a cart.
-- Adding a recipe that is already in the cart replaces its lines
-- (add_to_shopping_cart below).

create table public.shopping_cart_items (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Kept (as null) if the recipe is deleted; recipe_title still says where it came from.
  recipe_id     text references public.recipes (id) on update cascade on delete set null,
  recipe_title  text not null check (char_length(recipe_title) between 1 and 300),
  scale         numeric not null default 1 check (scale > 0 and scale <= 20),
  section       text check (char_length(section) <= 200),
  text          text not null check (char_length(text) between 1 and 1000),
  position      integer not null default 0,
  checked       boolean not null default false,
  added_at      timestamptz not null default now()
);

create index shopping_cart_items_user_idx on public.shopping_cart_items (user_id, added_at, position);

-- Puts a recipe's ingredients in the caller's cart, replacing any lines from
-- that recipe already there. p_items: [{ "text": "...", "section": "..." }, ...]
-- in recipe order. Returns the new rows.
create function public.add_to_shopping_cart(p_recipe_id text, p_recipe_title text, p_scale numeric, p_items jsonb)
returns setof public.shopping_cart_items
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  added timestamptz := now();
begin
  if me is null then
    raise exception 'Sign in to use a shopping cart.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'There are no ingredients to add.' using errcode = '22023';
  end if;

  delete from public.shopping_cart_items where user_id = me and recipe_id = p_recipe_id;

  return query
    insert into public.shopping_cart_items (user_id, recipe_id, recipe_title, scale, section, text, position, added_at)
    select me, p_recipe_id, p_recipe_title, p_scale, nullif(btrim(item ->> 'section'), ''), btrim(item ->> 'text'), (ordinality - 1)::integer, added
    from jsonb_array_elements(p_items) with ordinality as items (item, ordinality)
    where nullif(btrim(item ->> 'text'), '') is not null
    returning *;
end;
$$;

revoke all on function public.add_to_shopping_cart(text, text, numeric, jsonb) from public, anon;
grant execute on function public.add_to_shopping_cart(text, text, numeric, jsonb) to authenticated;

-- Row level security: each user sees and changes only their own cart.
alter table public.shopping_cart_items enable row level security;

revoke all on public.shopping_cart_items from anon, authenticated;
grant select, insert, delete on public.shopping_cart_items to authenticated;
grant update (checked) on public.shopping_cart_items to authenticated;

create policy "Shoppers see their own cart"
  on public.shopping_cart_items for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Shoppers add to their own cart"
  on public.shopping_cart_items for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "Shoppers check off their own items"
  on public.shopping_cart_items for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "Shoppers remove their own items"
  on public.shopping_cart_items for delete
  to authenticated
  using (user_id = (select auth.uid()));
