# GBoy: the Giant Book of Yum

GBoy, the Giant Book of Yum, is a recipe collection compiled by Lisa Jensen from many sources and shared with her children, with love.

This is a recipe browser built with Vite, React, and Tailwind CSS. Recipes live in a hosted [Supabase](https://supabase.com) Postgres database that the browser reads directly, so the site still deploys as static files. Anyone can browse and search titles, ingredients, and directions. Anyone can also sign in with a 6-digit code sent by email to rate recipes from one to five stars; averages show on recipe cards, the home page's **Family favorites**, and the **Highest rated** and **Most rated** sorts. Admins use the same sign-in to add, edit, and delete recipes. Hash-based navigation keeps pages compatible with GitHub Pages hosting.

On a recipe, **Start cooking** opens cooking mode: the screen stays on, ingredients and steps can be checked off, directions show all at once or one step at a time, times in the directions start kitchen timers with a tap, steps can be read aloud, and amounts scale from ½× to 3×.

GBoy is also an installable web app. Open **Use offline** (the download icon in the header, or the footer link) to add it to your home screen and to download every recipe to the device for reading and searching without a connection. A downloaded copy refreshes itself about once a day when you're online.

## Run locally

```sh
npm ci
install/supabase/write_env_local.sh   # writes VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local
npm run dev
```

See `install/supabase/README.md` to create the database and add admins. Vite prints the local address. Create a production build with `npm run build`; preview that build with `npm run preview`. The service worker (install and offline app shell) only runs in the built site, so test PWA behavior with `npm run preview`, using DevTools > Application and the Network panel's Offline setting.

## Browse and update recipes

Admins edit recipes in the app: tap **Sign in** in the header (or **Account** in the footer), enter the 6-digit code from your email, then use **Add recipe** or a recipe's **Edit** button. Admins with full access also add, edit, reorder and delete categories with **Edit categories** on the Categories page (**Categories** on the account page), or **Edit category** on a category page. Recipe IDs never change after creation, so links keep working.

The original extraction is in `data/recipes.json`, which seeds the database (`install/supabase/seed_recipes.sh`). Edits made in the app live only in the database. Records include a stable ID, title, source ("from …" credit), category and subcategory, source page, formatted recipe blocks, and the source transcription. The PDF is the source of truth. To rebuild the extracted collection on macOS:

```sh
swift scripts/extract_pdf_lines.swift gboy.pdf /tmp/gboy-lines.json
python3 scripts/build_recipe_data.py /tmp/gboy-lines.json
```

Review the affected recipe titles and text after regeneration, especially entries that span pages or appear in multiple columns. Keep source page numbers with recipe records so readers can trace a transcription back to the collection.

## Structure

- `src/App.jsx` contains the home page, category browser, recipe detail view, data loading, and hash routing.
- `src/Admin.jsx` contains sign-in and the account page (sign out, delete account) and the recipe editor.
- `src/Search.jsx` contains the search page.
- `src/Import.jsx` contains "Add from a photo", which sends a photo to the `import-recipe` Edge Function (Gemini) and opens the result as a draft.
- `src/supabase.js` creates the Supabase client and holds every query; reads fall back to the downloaded copy when offline.
- `src/offline.js` stores the downloaded recipes in IndexedDB and provides offline search, online status, and the install prompt; `src/Offline.jsx` has the "Use offline" page, offline banner, and background refresh.
- `public/` holds `logo.svg` and the generated app icons (`npm run icons`).
- `src/ui.jsx` has shared icons and breadcrumbs.
- `src/index.css` defines the Tailwind theme and global styles.
- `data/recipes.json` is the extracted dataset used to seed the database. It is not shipped with the site.
- `install/supabase/` holds the database schema, auth config, and setup scripts.
- `scripts/` contains the macOS PDF text extractor, the dataset builder, and `rebuild_blocks.py`, which re-splits each recipe's `sourceText` into ingredients, steps, and notes after the block rules change.

Use clear, descriptive component names and keep visual styles consistent with the existing warm, editorial palette. Recipe content should remain data-driven rather than hard-coded into components.
