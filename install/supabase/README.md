# Supabase setup

This folder is a [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) project. It moves the recipe collection from `data/recipes.json` into Postgres. Anyone can read recipes. Anyone can sign in with a 6-digit code sent by email to rate recipes; admins use the same sign-in to create, update, and delete them in the app.

The scripts run the CLI with `--workdir install`, so `install/supabase/` acts as the project's `supabase/` folder. To run CLI commands yourself, use `supabase --workdir install <command>`.

## Requirements

- Supabase CLI 3.x: `brew install supabase/tap/supabase`
- `python3` and `curl`
- Docker, only for the local stack

## Configure

```sh
supabase login
cp install/supabase/.env.example install/supabase/.env
```

In `.env`, set `SITE_URL` and `SUPABASE_DB_PASSWORD`. Then set `SUPABASE_PROJECT_REF` for an existing project, or `SUPABASE_ORG_ID` (from `supabase orgs list`) to create a new one. The CLI also reads this file for the `env(...)` values in `config.jsonc`. It is git-ignored.

## Hosted project

```sh
install/supabase/setup.sh admin@example.com
```

This creates the project (when needed) and waits until it is healthy. It then links the folder to it, runs `db push` to apply `migrations/`, loads the recipes, and runs `config push` for the auth settings. It also creates the admin and writes `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the repo's `.env.local`. The CLI shows each hosted change and asks before applying it. Pass `--yes` (or export `SUPABASE_YES=1`) to run unattended. Every step is safe to re-run.

## Local stack

```sh
install/supabase/local.sh admin@example.com
```

This starts Supabase in Docker and runs `db reset` to rebuild the database from the migrations and `seed.sql`. It then adds the admin and points `.env.local` at the local API. Sign-in emails go to the local mail viewer that `supabase status` lists, so you can test sign-in without SMTP. Run `supabase --workdir install stop` when you're done.

## Files and scripts

| Path | Purpose |
| --- | --- |
| `config.jsonc` | Declares only the settings this project relies on: the seed path, site and redirect URLs, sign-ups on with email confirmation (so anyone can sign in to rate, but not with a made-up address), email sign-in with 6-digit codes that expire after 10 minutes, the code email templates, Amazon SES as the mail server, and an hourly email limit. `config push` changes just these on the hosted project |
| `migrations/` | Schema (`categories`, `recipes`, `roles`, audit triggers, full-text `search` column), the ranked `search_recipes` function, public read RLS, and role-based write RLS |
| `templates/magic_link.html`, `templates/confirmation.html` | The sign-in email for existing accounts and the confirm-your-email message for new ones. Both show the 6-digit code (`{{ .Token }}`). Custom templates need custom SMTP |
| `seed_recipes.sh [--local] [--force] [--prune]` | Generates `seed.sql` from `data/recipes.json` and loads it. By default only new IDs are inserted, so database edits are kept. `--force` overwrites existing rows with the JSON. `--prune` deletes recipes the JSON no longer has, except ones created or saved in the app |
| `add_admin.sh [--local] [--remove] email ['*'\|'recipe/*']` | Creates the auth user if needed and grants (or removes) `admin` on `*` (default) or `recipe/*`. `--list` shows all grants |
| `write_env_local.sh [--local]` | Writes the app's `.env.local` for the hosted or local API |

Scripts target the linked hosted project unless the first argument is `--local`.

To change the schema, add a migration with `supabase --workdir install migration new <name>`, test it with `local.sh`, and then run `supabase --workdir install db push`.

Sign-in email goes through Amazon SES (an authenticated Mail Manager ingress endpoint). The `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `SMTP_ADMIN_EMAIL` values live in `install/supabase/.env`, and `config.jsonc` reads them with `env()`. Fill them in before `config push`, because empty values fail. The sender address must be on a domain verified in SES. `auth.rate_limit.email_sent` caps sign-in emails for the whole site at 100 an hour.

## Recipe photo import

`functions/import-recipe` is an Edge Function that reads a recipe from a photo with Gemini. The app (`#/import`) shrinks the photo to 2000px, sends it with the chosen category and that category's subcategories, and opens the result in the recipe editor as a draft (if Gemini's recitation filter blocks a word-for-word reading, the function asks again for the recipe in Gemini's own words, with no transcription, and flags it); nothing is saved until an admin reviews it and clicks **Add recipe**. Photos are not stored. The function checks the caller's session and `has_role('admin', 'recipe/*')` itself, so `verify_jwt` is off for it in `config.jsonc`.

Set the Gemini key once (in your own terminal, so the key stays out of logs), then deploy:

```sh
supabase --workdir install secrets set GEMINI_API_KEY=your-key
supabase --workdir install functions deploy import-recipe --use-api --no-verify-jwt
```

The function uses `gemini-3.8-flash`; set a `GEMINI_MODEL` secret to use another model. Redeploy after changing the function or its prompt.

## Data model

`recipes` mirrors the JSON records: `id` (kebab-case, stable), `title`, `category_id`, `subcategory`, `source` (where the recipe came from, split out of titles written as "Dish (from Source)"), `source_page`, `source_end_page`, `blocks` (`jsonb` array of `{type, text}`; type is `ingredient`, `step`, `note`, `label`, `yield` or `time`), and `source_text`. It also has `created_at`, `updated_at`, `created_by`, and `updated_by`, which triggers maintain. `search` is a generated, weighted `tsvector` (title, then subcategory and source, then recipe text) with a GIN index. The app searches it through `search_recipes(p_query, p_limit)`, which requires every word (each also matching as a prefix), ranks title matches first, and returns the first matching recipe line.

Permissions live in `roles` as actor / object / predicate triples:

| Column | Meaning | Values today |
| --- | --- | --- |
| `actor` | The auth user the grant applies to | Admin users |
| `object` | What the grant applies to: `*`, `<type>/*`, or `<type>/<id>` | `*` or `recipe/*` |
| `predicate` | The actor's relationship to the object | `admin` |

RLS checks each row as an object, for example `recipe/baked-mushrooms-lindsey-fellars` or `category/desserts`, using `public.has_role(predicate, object)`. A grant matches when its object is `*`, the row's `<type>/*`, or the exact object. So `*` admins can write recipes and categories, and `recipe/*` admins can write recipes only. `roles` has no client write policies, so grants can only be managed with `add_admin.sh` or the SQL editor. To add a predicate or object type, write a migration that changes the `roles` check constraint, and update the allowed objects in `add_admin.sh`.

Categories carry their own `icon`, `tint` (coral, gold, blue, sage or rose) and `description`, which admins edit at `#/categories` in the app. `reorder_categories(p_ids)` sets the home page order in one call. A category with recipes can't be deleted, because `recipes.category_id` references it.

Subcategories are rows in `subcategories` (`category_id`, `name`, `position`), unique per category ignoring case, readable by everyone and written by category admins. `recipes.subcategory` holds the name (null for none; a trigger turns `''` into null) with a foreign key on `(category_id, subcategory)`, so a recipe can only use a subcategory listed for its category. Renaming a subcategory renames it on its recipes (`on update cascade`); deleting one leaves its recipes with none. `reorder_subcategories(p_category, p_ids)` sets the order, and `delete_subcategory(p_id, p_move_to)` can move the recipes to another subcategory first, which merges the two. `seed_recipes.sh` adds any subcategory the JSON uses.

Ratings and tags live in `ratings`: one row per user per recipe, primary key `(recipe_id, user_id)`, with optional `stars` (1–5) and `tags` (any of `want-to-make`, `favorite`, `good-for-guests`, `needs-changes`, `never-again`). The app calls `save_recipe_thoughts(p_recipe_id, p_stars, p_tags)` to set both; saving neither deletes the row. `rate_recipe(p_recipe_id, p_stars)` still works for older app versions and leaves tags alone. Notes live in `recipe_notes`: any number per user per recipe, each up to 2000 characters, with `created_at` as its date and `updated_at` set by a trigger when it's edited; the app inserts, updates and deletes them directly. Both tables are visible only to their owner and to recipe admins, who can also remove rows. A trigger keeps `recipe_rating_stats` (count, sum, average, from rows with stars only) current, and anyone can read it; the app merges those totals into the recipe summaries. Deleting a recipe or an account removes the related rows. `delete_my_account()` lets a signed-in person delete their own account from the account page.

Cooking history lives in `cooking_history`: a row each time someone finishes a recipe in cooking mode. The app calls `record_cooking(p_recipe_id)`, which anyone can call (it is `security definer`). Signed-in cooks are recorded under their own id, and everyone else as anonymous (`user_id` null). The optional `p_note` becomes one of a signed-in cook's `recipe_notes`; anonymous cooks' notes aren't kept, since no one could read them again. A trigger keeps `recipe_cooking_stats` current, and anyone can read it: `cooked_count` is the number of times cooked, `cook_count` the number of people (each anonymous cooking counts as one), and `last_cooked`. Deleting a recipe or an account removes the related history.

Recipe photos live in the public storage bucket `recipe-images` (10 MB limit; JPEG, PNG or WebP), one folder per recipe: `<recipe-id>/<uuid>.jpg`. `recipes.source_image` holds the path of the photo a recipe was read from. Anyone can view them by URL; uploading, listing and deleting need an admin grant on the recipe (`has_role('admin', 'recipe/<id>')`, checked against the folder name).

Shopping carts live in `shopping_cart_items`: one row per ingredient line a signed-in user has added from a recipe, already scaled to the servings they chose, with a `checked` flag for checking it off while shopping. Rows are private to their owner (select, insert, delete, and update of `checked` only). The app adds a recipe with `add_to_shopping_cart(p_recipe_id, p_recipe_title, p_scale, p_items)`, which replaces any lines from that recipe already in the cart. Deleting an account empties its cart; deleting a recipe keeps its lines, with `recipe_id` null and the title kept in `recipe_title`.

## Using it from the app

`src/supabase.js` creates the client from `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` and holds every query. The app loads categories and recipe summaries (no recipe text) on start, paging past PostgREST's 1,000-row limit, and fetches each recipe's full text when it is opened. People sign in at `#/account`: `signInWithOtp` emails a 6-digit code, and `verifyOtp` (type `email`) checks it, so nobody leaves the page or the installed app. The app calls `has_role('admin', 'recipe/*')` to decide whether to show the editing controls; RLS enforces the same rule on every write.

For GitHub Pages builds, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository variables; `.github/workflows/deploy.yml` passes them to the build. The anon key is meant to be public, and RLS protects the data.
