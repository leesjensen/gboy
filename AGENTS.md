# Repository Guidelines

## Purpose and Current State

This is a recipe browser for GBoy, the Giant Book of Yum (`gboy.pdf`, 273 pages): recipes Lisa Jensen compiled from many sources and shares with her children. Use "GBoy" or "Giant Book of Yum" in user-facing copy. It has a welcoming home page, 12 recipe categories, category filters, a detail page for each entry, star ratings from signed-in users, and admin editing. Recipes (about 822) live in a hosted Supabase Postgres database that the browser queries directly; there is no app server. `data/recipes.json` is the original extraction used to seed it. Search (`#/search/:query`, `src/Search.jsx`) calls the `search_recipes` database function, which ranks matches on the weighted `recipes.search` column (title, then subcategory, then recipe text).

## Architecture

- `src/App.jsx` implements the pages, data loading, and lightweight hash routing (`#/category/:id`, `#/recipe/:id`, `#/recipe/:id/edit`, `#/recipe/:id/cook`, `#/new[/:category]`, `#/account` (also `#/admin`), `#/search/:query`, `#/offline`, `#/categories`, `#/categories/edit`, `#/category/:id/edit`). Category pages take an optional sort: `#/category/:id/top-rated` or `/most-rated`.
- `src/Import.jsx` (`#/import[/:category]`) sends a recipe photo to the `import-recipe` Edge Function in `install/supabase/functions/`, which calls Gemini (key in Supabase secrets) and returns a draft for the editor; it never writes to the database.
- Categories follow the recipe pattern: everyone sees the view (`#/categories` tiles, `#/category/:id`), and admins with a `*` grant switch to editing. `src/Categories.jsx` has edit mode for all categories (`#/categories/edit`: add, edit, reorder, delete empty ones) and the single-category editor (`#/category/:id/edit`: name, icon, color, description, delete when empty). Category styling lives in the `categories` table (`icon`, `tint`, `description`), not in code; `src/App.jsx` falls back to ✦ and sage when it is missing.
- Cooking mode (`#/recipe/:id/cook`, `src/Cook.jsx`) is full screen without the site header. It keeps the screen awake (Screen Wake Lock API, requested again whenever the app returns to the foreground), offers ingredient and step checklists, all-steps or one-at-a-time views (swipe or arrow keys), read-aloud, a servings scale, and a Timer menu (quick times or a custom hours/minutes/seconds timer with an optional name). Header dropdowns use `HeaderMenu`, which renders on `<body>` and stays inside the screen. `src/speech.js` ranks the device's English voices (natural, premium and neural first; Apple's novelty voices hidden), remembers the choice in localStorage (`gboy-voice`), and falls back to an on-device voice offline, since Chrome's “Google” voices stream from the internet. Progress is kept per recipe in localStorage (`gboy-cooking:<id>`). `src/cooking.js` holds the React-free text helpers: `recipeColumns`, `findDurations` (times in directions become timer buttons; a range starts at its low end) and `scaleIngredient` (scales only the quantity at the start of a line). `src/timers.js` keeps timers in localStorage (`gboy-timers`) by end time, so they survive reloads and other pages; the `TimerTray` from `Cook.jsx` shows on every page and rings (Web Audio), vibrates, and notifies through the service worker when the app is in the background and notifications are allowed.
- `src/Admin.jsx` has email-code sign-in (a 6-digit code sent by Amazon SES), the account page (sign out, delete account) and the recipe editor; `src/supabase.js` has the client and all queries; `src/ui.jsx` has shared `Icon`, `Breadcrumbs` and the star components (`Stars`, `RatingBadge`, `StarInput`).
- `src/main.jsx` mounts React; `src/index.css` contains the Tailwind theme and shared styles.
- The app loads category and recipe summaries on start and each recipe's full text when it is opened. It needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (`.env.local` locally, repository variables in CI). Row-level security allows public reads and writes only for users with an `admin` grant in `public.roles`.
- Ratings: anyone can sign in by email (sign-ups are on, with email confirmation); a new account gets no grants, so it can rate but not edit. `public.ratings` holds one 1-5 rating per user per recipe, private to the rater (admins can see and remove any); the `rate_recipe` function sets or removes it, and a trigger keeps the public per-recipe totals in `recipe_rating_stats`. Recipe summaries and the offline download carry `ratingAverage`/`ratingCount`. `delete_my_account()` deletes the caller's account and, by cascade, their ratings.
- It is an installable PWA (`vite-plugin-pwa` in `vite.config.js`): the service worker precaches only the built app shell. Recipe data for offline reading is a separate, user-triggered download stored in IndexedDB by `src/offline.js`; `src/supabase.js` reads go network-first and fall back to that copy on network failure, and saves/deletes update it. `src/Offline.jsx` has the `#/offline` page (install and download), the offline banner and header link, and the once-a-day background refresh of an existing download. Editing, sign-in and photo import need a connection. The service worker only runs in `npm run build`/`npm run preview`, not `npm run dev`.
- `public/logo.svg` is the source for the favicon and home-screen icons; `npm run icons` regenerates the PNGs in `public/` (`pwa-assets.config.js`).
- `install/supabase/` is the Supabase CLI project (migrations, auth config, setup scripts); see its README.
- `scripts/extract_pdf_lines.swift` uses macOS PDFKit; `scripts/build_recipe_data.py` builds the JSON dataset. `README.md` has the refresh commands.

Keep Vite's relative `base: './'` and hash navigation for eventual GitHub Pages project-site hosting. `.github/workflows/deploy.yml` deploys `main` to GitHub Pages.

## Commands

- `npm ci` installs lockfile dependencies.
- `npm run dev` starts Vite locally.
- `npm run build` writes the static site to `dist/`.
- `npm run preview` serves the production build locally (use it to test install and offline behavior).
- `npm run icons` regenerates the app icons from `public/logo.svg`.

## Recipe Data and Review

Recipes are normally edited in the app. To re-extract, run `swift scripts/extract_pdf_lines.swift gboy.pdf /tmp/gboy-lines.json` followed by `python3 scripts/build_recipe_data.py /tmp/gboy-lines.json`, then `install/supabase/seed_recipes.sh` (new IDs only; `--force` overwrites database edits; `--prune` removes recipes dropped from the JSON unless they were created or saved in the app). To re-tune how lines become blocks (`recipe_blocks()` in `scripts/build_recipe_data.py`) without re-extracting, run `python3 scripts/rebuild_blocks.py`; it rebuilds blocks from each recipe's `sourceText`. The PDF has multiple columns and recipes that cross pages, so extraction is heuristic. Review titles, category assignments, and ingredient/instruction boundaries after regeneration; page 10 has brief Belgian family notes that are represented as short entries. Preserve `sourcePage` and source text. Keep existing lowercase kebab-case IDs stable when editing titles, since links use those IDs.

## Style and Validation

Use two-space indentation, PascalCase React components, and camelCase helpers. Keep recipe text in the database (not in components), queries in `src/supabase.js`, and shared colors in `src/index.css`. Schema changes go in new migrations under `install/supabase/migrations/`. There is no automated test suite. Run `npm run build` after code or data changes and visually review affected recipe/category pages when a browser is available.

No Git history or repository metadata is present here. If commits are introduced, use short imperative subjects and focused changes.
