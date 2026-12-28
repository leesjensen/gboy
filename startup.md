# GBoy: the Giant Book of Yum

GBoy is a family recipe browser for the Giant Book of Yum, a collection compiled from many sources and shared with her children. Browse about 822 recipes across 12 categories, search recipe text, save ratings, and use a focused cooking mode with timers and read-aloud. Recipe records live in Supabase; the site is a static React app that can be installed and downloaded for offline reading.

### Elevator pitch

Bring a much-loved family cookbook into an easy-to-search, kitchen-friendly app. GBoy helps you find a recipe, follow it hands-free or one step at a time, and keep the collection available even when the kitchen has no connection.

### Design

The visual direction is warm and editorial: a cream background, forest-green text, sage and coral accents, serif headings, rounded recipe cards, and food illustrations. The home page leads with the collection identity and featured recipes; category and search pages prioritize scanning; recipe detail pages distinguish ingredients, directions, source, ratings, and cooking history. Cooking mode removes the site header and gives the recipe steps and controls the full screen.

```mermaid
flowchart TD
    Home[Home and family favorites] --> Browse[Categories and filters]
    Home --> Search[Search recipes]
    Browse --> Detail[Recipe detail]
    Search --> Detail
    Detail --> Cook[Cooking mode]
    Cook --> Timer[Timers, checklists and read-aloud]
    Detail --> Rate[Sign in and rate]
    Admin[Admin sign-in] --> Edit[Manage recipes and categories]
    Browser[Browser] <--> Supabase[Supabase Postgres and Auth]
    Browser --> Local[IndexedDB offline collection]
```

### Key features

- Browse 12 categories, filter and sort recipes, and search titles, subcategories, ingredients, and directions.
- View recipe source credits, formatted ingredients and steps, ratings, and cooking history; signed-in users can rate recipes.
- Use cooking mode with ingredient and step checklists, one-step view, servings scaling, read-aloud, voice commands where supported, and persistent kitchen timers.
- Install the PWA and explicitly download recipes for offline reading and searching; the saved collection refreshes periodically while online.
- Admins can add, edit, and delete recipes and manage categories. A photo import can produce an editable recipe draft using Gemini.

### Technologies

- **HTML** - React renders semantic pages, forms, navigation, recipe lists, and accessible controls.
- **CSS** - Tailwind CSS 4 with a shared theme in `src/index.css` provides responsive layouts, color, and typography.
- **React** - Components and hooks implement pages, data loading, routing, cooking state, and shared UI.
- **Service** - Vite builds and serves the static application; Supabase Edge Functions handle photo-to-recipe extraction. There is no custom Node/Express app server.
- **DB/Login** - Supabase Postgres stores recipes, categories, ratings, roles, and cooking history. Supabase Auth provides email-code sign-in; row-level security limits writes to admins and protects personal ratings and notes.
- **WebSocket** - The app does not use a WebSocket feature. Timers and cooking controls run in the browser; database access uses Supabase's HTTP APIs.

## 🚀 Specification Deliverable

This repository contains the implemented GBoy application. The project description, feature list, architecture diagram, and technology choices above document the application as it exists now. The initial concept sketch is represented by the flow diagram; no separate hand-drawn sketch asset is included.

- [x] Application purpose and elevator pitch documented.
- [x] Key features and technology choices documented, including the actual external services and the absence of WebSocket use.
- [ ] Historical course prerequisites and commit requirements are not verified by this application source.
- [ ] A separate rough-sketch image is not included.

## 🚀 AWS deliverable

The current deployment is a static site on GitHub Pages, not an EC2 server or custom domain deployment.

- [ ] EC2 server: not used.
- [ ] Leased domain: not documented.
- [ ] Application served from a leased domain: not documented. GitHub Pages deployment is configured in `.github/workflows/deploy.yml`.

## 🚀 HTML deliverable

The app is rendered by React into a single-page application and uses hash routes for its pages. Recipe, category, account, and offline views are implemented in the current app.

- [x] HTML page content and semantic interface are implemented through React components.
- [x] Links connect home, category, recipe, search, account, cooking, import, and offline views.
- [x] Recipe text, images/illustrations, sign-in, and database-backed content are present.
- [x] Photo import uses a third-party Gemini API through a Supabase Edge Function.
- [ ] A WebSocket placeholder or live WebSocket feature is not used.

## 🚀 CSS deliverable

The app uses Tailwind CSS 4 and a custom warm palette, responsive utility layouts, and shared application styles.

- [x] Responsive visual styling and layouts.
- [x] CSS framework: Tailwind CSS 4 through the Vite plugin.
- [x] Shared visual elements and application theme are styled.
- [x] Responsive layouts use flexbox and grid utilities.
- [x] Typography uses system serif and sans-serif font stacks; no imported web font is configured.
- [x] Element, class, attribute, and pseudo selectors are used in the shared stylesheet and component styles.

## 🚀 React part 1: Routing deliverable

- [x] Vite bundles the application.
- [x] The interface is divided into React components and page modules.
- [x] Lightweight hash routing in `src/App.jsx` supports home, categories, recipes, cooking, search, account/admin, import, and offline views.

## 🚀 React part 2: Reactivity deliverable

- [x] Application interactions are implemented, including search, filters, editors, ratings, cooking checklists, timers, and offline download.
- [x] React hooks manage route changes, data loading, user state, forms, timers, and cooking progress.

## 🚀 Service deliverable

The application has no custom Node.js/Express HTTP service. It is deployed as static files and connects directly to Supabase; the photo import endpoint is a Supabase Edge Function.

- [ ] Node.js/Express server and static middleware: not used.
- [x] Third-party endpoint: Gemini is called by the `import-recipe` Supabase Edge Function for recipe photo extraction.
- [x] Backend endpoint: Supabase Edge Function `import-recipe` returns a draft and does not save it to the recipe database.
- [x] Frontend invokes Supabase APIs and the import function.
- [x] Email-code registration/sign-in and sign-out are provided by Supabase Auth; admin-only operations are restricted by grants and row-level security.
- [ ] BCrypt password storage: not applicable; authentication is managed by Supabase and uses email codes.

## 🚀 DB deliverable

- [x] Recipe, category, rating, role, and cooking-history data are stored in Supabase Postgres.
- [x] Authentication identities are managed by Supabase Auth, not MongoDB.
- [ ] MongoDB is not used.

## 🚀 WebSocket deliverable

The app has no WebSocket server or client connection. It does not implement a live shared-data feature over WebSockets.

- [ ] Backend WebSocket listener: not used.
- [ ] Frontend WebSocket connection: not used.
- [ ] WebSocket data display: not used.
- [x] The application is functional using HTTP database/API calls, browser storage, and service-worker notifications; WebSocket functionality is outside the app's design.
