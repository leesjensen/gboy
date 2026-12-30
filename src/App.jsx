import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { RecipeEditor, SignInPage } from './Admin.jsx';
import { CategoriesPage, CategoryEditPage } from './Categories.jsx';
import { AddToCartButton, CartHeaderLink, CartPage } from './Cart.jsx';
import { loadCart } from './cart.js';
import { CookPage, TimerTray } from './Cook.jsx';
import { infoType, isInfoBlock, recipeColumns } from './cooking.js';
import { recallBrowse, rememberBrowse } from './browse.js';
import { ImportPage } from './Import.jsx';
import { OfflineBanner, OfflineHeaderLink, OfflinePage, useOfflineAutoRefresh } from './Offline.jsx';
import { useOfflineMeta, useOnlineStatus } from './offline.js';
import { SearchPage, searchHref } from './Search.jsx';
import { canEditRecipes, canManageCategories, fetchCategories, fetchMyRating, fetchRecipe, fetchRecipeSummaries, isConfigured, rateRecipe, recipeImageUrl, rememberSignInReturn, supabase, takeSignInReturn } from './supabase.js';
import { Breadcrumbs, CookedBadge, Icon, RatingBadge, StarInput, Stars, formatRating } from './ui.jsx';
import { formatAgo, formatDate, useMyCooking } from './cooked.js';
import { build, checkForUpdate, formatBuild } from './appUpdate.js';

// Used when a category has no styling yet (or an offline copy predates it).
const defaultCategoryDetails = { icon: '✦', tint: 'sage', description: '' };

function withCategoryDefaults(category) {
  return {
    ...category,
    icon: category.icon || defaultCategoryDetails.icon,
    tint: category.tint || defaultCategoryDetails.tint,
    description: category.description ?? defaultCategoryDetails.description,
  };
}

function parseRoute() {
  const segments = window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (segments[0] === 'category' && segments[1] && segments[2] === 'edit') return { page: 'category-edit', id: segments[1] };
  if (segments[0] === 'category' && segments[1]) return { page: 'category', id: segments[1], sort: segments[2] };
  if (segments[0] === 'recipe' && segments[1] && segments[2] === 'edit') return { page: 'edit', id: segments[1] };
  if (segments[0] === 'recipe' && segments[1] && segments[2] === 'cook') return { page: 'cook', id: segments[1] };
  if (segments[0] === 'recipe' && segments[1]) return { page: 'recipe', id: segments[1] };
  if (segments[0] === 'new') return { page: 'new', category: segments[1] };
  if (segments[0] === 'import') return { page: 'import', category: segments[1] };
  if (segments[0] === 'account' || segments[0] === 'admin') return { page: 'account' };
  if (segments[0] === 'offline') return { page: 'offline' };
  if (segments[0] === 'cart') return { page: 'cart' };
  if (segments[0] === 'categories') return { page: 'categories', editing: segments[1] === 'edit' };
  if (segments[0] === 'search') {
    try {
      return { page: 'search', query: decodeURIComponent(segments.slice(1).join('/')) };
    } catch {
      return { page: 'search', query: '' };
    }
  }
  return { page: 'home' };
}

function Brand({ onClick }) {
  return (
    <a href="#/" onClick={onClick} className="flex items-center gap-3 text-forest" aria-label="Lisa's Giant Book of Yum: home">
      <span className="grid size-10 place-items-center rounded-2xl bg-forest text-cream shadow-sm">
        <Icon name="leaf" className="size-5" />
      </span>
      <span className="leading-tight">
        <span className="block font-serif text-[1.05rem] font-semibold tracking-tight">Lisa's</span>
        <span className="block text-[0.62rem] font-semibold uppercase tracking-[0.19em] text-forest/60">Giant Book of Yum</span>
      </span>
    </a>
  );
}

function HeaderSearch() {
  const [query, setQuery] = useState('');
  function submit(event) {
    event.preventDefault();
    window.location.hash = searchHref(query);
    setQuery('');
  }
  return (
    <form role="search" onSubmit={submit} className="relative hidden md:block">
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-forest/40" />
      <input type="search" aria-label="Search recipes" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search recipes" className="w-44 rounded-full border border-forest/10 bg-white/80 py-2 pl-9 pr-3 text-sm text-forest outline-none transition placeholder:text-forest/40 focus:w-60 focus:border-forest/30 focus:bg-white lg:w-52" />
    </form>
  );
}

function Header({ canEdit, signedIn, page }) {
  return (
    <header className="sticky top-0 z-30 border-b border-forest/8 bg-cream/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-3.5 sm:px-8 lg:px-12">
        <Brand />
        <nav className="flex items-center gap-3 sm:gap-7" aria-label="Main navigation">
          {page !== 'search' && <HeaderSearch />}
          <a href="#/search" aria-label="Search recipes" className="grid size-9 place-items-center rounded-full text-forest/70 transition hover:bg-white hover:text-forest md:hidden">
            <Icon name="search" className="size-5" />
          </a>
          <OfflineHeaderLink />
          <CartHeaderLink />
          <a href="#/category/all" className="text-sm font-medium text-forest/70 transition hover:text-forest">
            Browse recipes
          </a>
          {canEdit && (
            <a href="#/new" className="inline-flex items-center gap-1.5 rounded-full bg-forest px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light">
              <Icon name="plus" className="size-4" /> <span className="hidden sm:inline">Add recipe</span>
            </a>
          )}
          <a href="#/account" onClick={() => rememberSignInReturn()} aria-label={signedIn ? 'Your account' : 'Sign in'} title={signedIn ? 'Your account' : 'Sign in'} className="grid size-9 place-items-center rounded-full text-forest/70 transition hover:bg-white hover:text-forest sm:hidden">
            <Icon name="user" className="size-5" />
          </a>
          <a href="#/account" onClick={() => rememberSignInReturn()} className="hidden text-sm font-medium text-forest/70 transition hover:text-forest sm:inline">
            {signedIn ? (canEdit ? 'Admin' : 'Account') : 'Sign in'}
          </a>
        </nav>
      </div>
    </header>
  );
}

function HeroArt() {
  return (
    <div className="relative mx-auto aspect-[1.06/1] w-full max-w-[540px] overflow-hidden rounded-[2.2rem] bg-sage-pale shadow-[0_24px_70px_-32px_rgba(31,59,44,.35)] sm:rounded-[2.7rem]">
      <div className="absolute -right-12 -top-16 size-56 rounded-full bg-gold/40 blur-2xl" />
      <div className="absolute -bottom-24 -left-16 size-64 rounded-full bg-coral/20 blur-3xl" />
      <div className="absolute left-[8%] top-[10%] font-serif text-[0.68rem] font-semibold uppercase tracking-[0.25em] text-forest/55">A collection made to be shared</div>
      <div className="plate-shadow absolute left-1/2 top-[48%] grid aspect-square w-[63%] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#fbfaf5] p-[6%]">
        <div className="relative grid size-full place-items-center overflow-hidden rounded-full border border-forest/10 bg-[#e7ebdc]">
          <div className="absolute inset-[8%] rounded-full border-[10px] border-[#faf8ee] shadow-inner sm:border-[14px]" />
          <svg className="relative z-10 size-[72%] -rotate-6" viewBox="0 0 240 240" aria-label="Illustration of a fresh bowl of pasta" role="img">
            <ellipse cx="120" cy="124" rx="94" ry="73" fill="#f5e7bd" />
            <path d="M49 119c8-38 42-62 74-54 36-11 70 14 72 49 5 35-29 63-71 65-42 6-82-19-75-60Z" fill="#e9b85c" />
            <path d="M63 115c14-30 43-46 70-37 30-10 53 11 61 34-7 31-36 48-69 47-29 3-51-14-62-44Z" fill="#f7d981" />
            <path d="M81 101c17 10 37 16 58 10m-64 17c18 12 48 20 75 14m-65 13c19 10 43 12 61 7m-22-65c-9 14-14 25-15 38m45-31c-8 15-12 29-11 45" fill="none" stroke="#d69437" strokeWidth="5" strokeLinecap="round" />
            <circle cx="101" cy="99" r="10" fill="#c84f35" />
            <circle cx="151" cy="124" r="11" fill="#c84f35" />
            <circle cx="121" cy="150" r="9" fill="#c84f35" />
            <path d="M78 125c9-11 21-11 30-1-8 13-20 16-30 1Zm65-33c9-12 22-12 30-2-7 14-19 18-30 2Zm4 55c9-12 21-13 31-3-7 15-20 19-31 3Z" fill="#49795a" />
            <path d="m108 83 8-15m7 18 8-13m11 49 10-13" stroke="#fff9e6" strokeWidth="3" strokeLinecap="round" />
          </svg>
        </div>
      </div>
      <div className="absolute bottom-[8%] left-[7%] rounded-2xl bg-white/95 px-4 py-3 shadow-lg shadow-forest/10 sm:px-5 sm:py-4">
        <div className="mb-1 flex items-center gap-1 text-gold" aria-label="Family favorite">
          <span>✦</span>
          <span>✦</span>
          <span>✦</span>
        </div>
        <p className="font-serif text-base font-semibold text-forest sm:text-lg">Made for the middle of the table</p>
        <p className="mt-1 text-xs text-forest/55">Family favorites, gathered over time</p>
      </div>
      <div className="absolute right-[7%] top-[20%] grid size-12 place-items-center rounded-full bg-coral text-white shadow-md sm:size-14">
        <Icon name="spark" className="size-6" />
      </div>
    </div>
  );
}

// Highest average first; more ratings break ties, then title.
function byRating(a, b) {
  return (b.ratingAverage ?? -1) - (a.ratingAverage ?? -1) || (b.ratingCount || 0) - (a.ratingCount || 0) || a.title.localeCompare(b.title);
}

const sortOptions = [
  { id: 'title', label: 'A–Z', compare: (a, b) => a.title.localeCompare(b.title) },
  { id: 'top-rated', label: 'Highest rated', compare: byRating },
  { id: 'most-rated', label: 'Most rated', compare: (a, b) => (b.ratingCount || 0) - (a.ratingCount || 0) || byRating(a, b) },
];

function categoryRecipes(categories, recipes) {
  return categories.map((category) => {
    const matching = recipes.filter((recipe) => recipe.category === category.id);
    return { ...withCategoryDefaults(category), count: matching.length, recipes: matching };
  });
}

function SectionHeading({ eyebrow, title, description, action }) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:mb-9 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="mb-2 text-[0.68rem] font-bold uppercase tracking-[0.22em] text-coral">{eyebrow}</p>}
        <h2 className="font-serif text-3xl font-semibold tracking-tight text-forest sm:text-4xl">{title}</h2>
        {description && <p className="mt-2 max-w-xl text-sm leading-6 text-forest/60 sm:text-base">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function CategoryCard({ category }) {
  return (
    <a href={`#/category/${category.id}`} className={`category-card tint-${category.tint} group relative flex min-h-48 flex-col justify-between overflow-hidden rounded-[1.65rem] p-5 transition duration-300 hover:-translate-y-1 hover:shadow-lg sm:min-h-52 sm:p-6`}>
      <div className="absolute -right-6 -top-10 size-36 rounded-full border border-current/10 opacity-70 transition duration-500 group-hover:scale-110" />
      <div className="flex items-start justify-between">
        <span className="grid size-11 place-items-center rounded-2xl bg-white/70 font-serif text-2xl text-forest shadow-sm">{category.icon}</span>
        <span className="rounded-full bg-white/60 px-3 py-1 text-xs font-semibold text-forest/65">
          {category.count} {category.count === 1 ? 'recipe' : 'recipes'}
        </span>
      </div>
      <div className="relative z-10 mt-7 flex items-end justify-between gap-3">
        <div>
          <h3 className="font-serif text-xl font-semibold text-forest sm:text-2xl">{category.name}</h3>
          <p className="mt-1 max-w-[14rem] text-xs leading-5 text-forest/65">{category.description}</p>
        </div>
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-forest text-white transition group-hover:translate-x-1">
          <Icon name="arrow" className="size-4" />
        </span>
      </div>
    </a>
  );
}

function hashString(text) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash;
}

// Lighter or deeper versions of the category color, one per subcategory (in
// its category's order), so a page of desserts mixes cakes,
// cookies, and pies at a glance. Six covers the largest category.
const subcategoryShades = ['bg-white/50', 'bg-forest/[0.06]', 'bg-white/25', 'bg-forest/[0.1]', 'bg-white/10', 'bg-forest/[0.03]'];
// Card details shared from App: subcategory shade positions and each
// category's name, icon and tint.
const CardContext = createContext({ shades: {}, categories: {} });

function subcategoryShadeIndex(categories) {
  const index = {};
  for (const category of categories) {
    (category.subcategories || []).forEach(({ name }, position) => (index[`${category.id}/${name}`] = position));
  }
  return index;
}

// A slim accent band in the category's color and icon (as on the category
// cards), shaded by subcategory. The rings shift with the recipe ID so
// neighboring cards don't look identical.
function RecipeBand({ recipe }) {
  const { tint, icon } = useContext(CardContext).categories[recipe.category] || defaultCategoryDetails;
  const hash = hashString(recipe.id);
  const position = useContext(CardContext).shades[`${recipe.category}/${recipe.subcategory}`];
  const shade = position === undefined ? '' : subcategoryShades[position % subcategoryShades.length];
  return (
    <div className={`recipe-art tint-${tint} relative grid h-12 place-items-center overflow-hidden rounded-[1.1rem]`} aria-hidden="true">
      {shade && <span className={`absolute inset-0 ${shade}`} />}
      <span className="absolute -top-10 size-20 rounded-full border border-forest/10" style={{ left: `${4 + (hash % 34)}%` }} />
      <span className="absolute -bottom-12 size-20 rounded-full border border-forest/10" style={{ left: `${50 + ((hash >>> 8) % 36)}%` }} />
      <span className="relative grid size-8 place-items-center rounded-xl bg-white/70 font-serif text-lg text-forest shadow-sm">{icon}</span>
    </div>
  );
}

function RecipeCard({ recipe }) {
  const categoryName = useContext(CardContext).categories[recipe.category]?.name || recipe.category;
  return (
    <a href={`#/recipe/${recipe.id}`} className="group flex h-full flex-col rounded-[1.55rem] border border-forest/8 bg-white p-3.5 shadow-sm shadow-forest/[0.025] transition duration-300 hover:-translate-y-1 hover:border-forest/15 hover:shadow-xl hover:shadow-forest/10 sm:p-4">
      <RecipeBand recipe={recipe} />
      <div className="flex flex-1 flex-col px-1 pb-1 pt-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[0.62rem] font-bold uppercase tracking-[0.16em] text-coral">{recipe.subcategory || categoryName}</span>
          {recipe.sourcePage && <span className="text-[0.68rem] text-forest/40">p. {recipe.sourcePage}</span>}
        </div>
        <h3 className="font-serif text-[1.16rem] font-semibold leading-snug text-forest transition group-hover:text-coral">{recipe.title}</h3>
        <div className="mt-auto flex items-center justify-between pt-4 text-xs text-forest/50">
          {recipe.ratingCount || recipe.cookCount ? (
            <span className="flex items-center gap-3">
              <RatingBadge average={recipe.ratingAverage} count={recipe.ratingCount} />
              <CookedBadge people={recipe.cookCount} times={recipe.cookedCount} />
            </span>
          ) : recipe.source ? (
            <span className="flex min-w-0 items-center gap-1.5" title={`From ${recipe.source}`}>
              <Icon name="book" className="size-3.5 shrink-0" /> <span className="truncate">{recipe.source}</span>
            </span>
          ) : <span />}
          <span className="grid size-8 place-items-center rounded-full bg-cream text-forest transition group-hover:bg-forest group-hover:text-white">
            <Icon name="arrow" className="size-3.5" />
          </span>
        </div>
      </div>
    </a>
  );
}

function HomePage({ recipes, allCategories }) {
  const favorites = useMemo(
    () =>
      recipes
        .filter((recipe) => recipe.ratingCount)
        .sort(byRating)
        .slice(0, 4),
    [recipes],
  );

  return (
    <main>
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-5 pb-14 pt-9 sm:px-8 sm:pb-20 sm:pt-14 lg:grid-cols-[1.02fr_.98fr] lg:gap-14 lg:px-12 lg:pb-24">
        <div className="relative z-10 max-w-2xl">
          <h1 className="font-serif text-[3.15rem] font-medium leading-[1.02] tracking-[-0.045em] text-forest sm:text-6xl lg:text-[4.45rem]">
            Good food brings <span className="italic text-coral">Jensens</span> together.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-forest/65 sm:text-lg sm:leading-8">Recipes collected by Lisa Jensen from many sources over the years to share with her children, with love. Find an old favorite, choose something new, and make room for one more at the table.</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <a href="#/category/all" className="inline-flex items-center justify-center gap-3 rounded-full bg-forest px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-forest/15 transition hover:bg-forest-light">
              Browse all recipes <Icon name="arrow" className="size-4" />
            </a>
            <a href="#categories" className="rounded-full px-5 py-3.5 text-sm font-semibold text-forest/70 transition hover:bg-white">
              Explore categories
            </a>
          </div>
          <div className="mt-10 flex items-center gap-4 border-t border-forest/10 pt-6 sm:mt-12">
            <div className="flex -space-x-2" aria-hidden="true">
              <span className="grid size-9 place-items-center rounded-full border-2 border-cream bg-coral-pale text-sm">♡</span>
              <span className="grid size-9 place-items-center rounded-full border-2 border-cream bg-gold-pale text-sm">✿</span>
              <span className="grid size-9 place-items-center rounded-full border-2 border-cream bg-sage-pale text-sm">✦</span>
            </div>
            <p className="text-sm text-forest/55">
              <strong className="font-semibold text-forest">{recipes.length} recipes</strong> across {allCategories.filter((category) => category.count).length} cozy corners
            </p>
          </div>
        </div>
        <HeroArt />
      </section>

      <section id="categories" className="border-y border-forest/8 bg-white/50">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
          <SectionHeading eyebrow="Find your kind of good" title="What sounds good today?" description="Browse by craving, course, or the kind of day you're having." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {allCategories
              .filter((category) => category.count)
              .map((category) => (
                <CategoryCard key={category.id} category={category} />
              ))}
          </div>
        </div>
      </section>

      {favorites.length > 0 && (
        <section className="mx-auto max-w-7xl px-5 pt-14 sm:px-8 sm:pt-20 lg:px-12">
          <SectionHeading
            eyebrow="Rated by the family"
            title="Family favorites"
            description="The recipes everyone keeps coming back to, by their star ratings."
            action={
              <a href="#/category/all/top-rated" className="inline-flex items-center gap-2 text-sm font-semibold text-forest transition hover:text-coral">
                See all by rating <Icon name="arrow" className="size-4" />
              </a>
            }
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {favorites.map((recipe) => (
              <RecipeCard key={recipe.id} recipe={recipe} />
            ))}
          </div>
        </section>
      )}

      <section className="mx-auto max-w-7xl px-5 pb-16 pt-14 sm:px-8 sm:pb-24 sm:pt-20 lg:px-12">
        <div className="relative overflow-hidden rounded-[2rem] bg-forest px-6 py-9 text-white sm:px-10 sm:py-12">
          <div className="absolute -right-12 -top-20 size-64 rounded-full border border-white/10" />
          <div className="absolute -right-2 -top-10 size-44 rounded-full border border-white/10" />
          <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div>
              <p className="mb-2 text-[0.66rem] font-bold uppercase tracking-[0.2em] text-gold">From Lisa, with love</p>
              <h2 className="max-w-xl font-serif text-3xl leading-tight sm:text-4xl">Every recipe has a place in the story.</h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-white/65">Lisa gathered these recipes from many sources and compiled them into the Giant Book of Yum for her children. Every recipe keeps its page number from the original book, along with the text as it was first written.</p>
            </div>
            <span className="inline-flex w-fit shrink-0 items-center gap-3 rounded-full bg-white/10 px-5 py-3 text-sm font-semibold text-white/85 ring-1 ring-white/15">
              <Icon name="book" className="size-4" /> 273 pages, gathered over time
            </span>
          </div>
        </div>
      </section>
    </main>
  );
}

// #/categories: every category as on the home page; admins can switch to edit mode.
function CategoriesOverview({ allCategories, canEditCategories }) {
  return (
    <main className="mx-auto min-h-[70vh] max-w-7xl px-5 pb-20 pt-8 sm:px-8 sm:pt-12 lg:px-12">
      <Breadcrumbs>
        <span className="text-forest">Categories</span>
      </Breadcrumbs>
      <div className="mb-9 flex flex-col gap-6 border-b border-forest/10 pb-8 sm:flex-row sm:items-end sm:justify-between sm:pb-10">
        <div className="max-w-2xl">
          <p className="mb-2 text-[0.68rem] font-bold uppercase tracking-[0.21em] text-coral">The recipe collection</p>
          <h1 className="font-serif text-4xl font-semibold tracking-tight text-forest sm:text-5xl">Categories</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-forest/60 sm:text-base">Browse by craving, course, or the kind of day you're having.</p>
        </div>
        {canEditCategories && (
          <a href="#/categories/edit" className="inline-flex w-fit items-center gap-2 rounded-full bg-forest px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light">
            <Icon name="edit" className="size-4" /> Edit categories
          </a>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {allCategories
          .filter((category) => canEditCategories || category.count)
          .map((category) => (
            <CategoryCard key={category.id} category={category} />
          ))}
      </div>
    </main>
  );
}

function CategoryPage({ categoryId, initialSort, recipes, categoriesMap, canEdit, canEditCategories }) {
  const category = categoriesMap[categoryId];
  const [selectedSubcategory, setSelectedSubcategory] = useState('All');
  const [sort, setSort] = useState(() => (sortOptions.some((option) => option.id === initialSort) ? initialSort : 'title'));
  useEffect(() => setSelectedSubcategory('All'), [categoryId]);

  function chooseSort(next) {
    setSort(next);
    // Keep the address shareable without a hashchange (which scrolls to top).
    window.history.replaceState(null, '', `#/category/${categoryId}${next === 'title' ? '' : `/${next}`}`);
  }

  const source = categoryId === 'all' ? recipes : category?.recipes || [];
  // The category's subcategories in their set order, only those with recipes.
  const used = new Set(source.map((recipe) => recipe.subcategory).filter(Boolean));
  const subcategories = categoryId === 'all'
    ? [...used].sort()
    : [...(category?.subcategories || []).map((item) => item.name).filter((name) => used.delete(name)), ...used];
  const compare = sortOptions.find((option) => option.id === sort).compare;
  const visible = source.filter((recipe) => selectedSubcategory === 'All' || recipe.subcategory === selectedSubcategory).sort(compare);

  const title = categoryId === 'all' ? 'All recipes' : category?.name || 'Recipe collection';
  const visibleIds = visible.map((recipe) => recipe.id).join(' ');
  // Previous/next on a recipe page follows this list, as sorted and filtered.
  useEffect(() => {
    rememberBrowse(visibleIds ? visibleIds.split(' ') : [], selectedSubcategory === 'All' ? title : `${title} · ${selectedSubcategory}`);
  }, [visibleIds, title, selectedSubcategory]);
  const description = categoryId === 'all' ? 'Every recipe in one place. Pick a category or settle in and browse.' : category?.description;

  return (
    <main className="mx-auto min-h-[70vh] max-w-7xl px-5 pb-20 pt-8 sm:px-8 sm:pt-12 lg:px-12">
      <Breadcrumbs>
        <span className="text-forest">{title}</span>
      </Breadcrumbs>
      <div className="mb-9 flex flex-col gap-6 border-b border-forest/10 pb-8 sm:flex-row sm:items-end sm:justify-between sm:pb-10">
        <div className="max-w-2xl">
          <p className="mb-2 text-[0.68rem] font-bold uppercase tracking-[0.21em] text-coral">The recipe collection</p>
          <h1 className="font-serif text-4xl font-semibold tracking-tight text-forest sm:text-5xl">{title}</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-forest/60 sm:text-base">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canEditCategories && category && (
            <a href={`#/category/${categoryId}/edit`} className="inline-flex items-center gap-2 rounded-full bg-forest px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light">
              <Icon name="edit" className="size-4" /> Edit category
            </a>
          )}
          {canEdit && (
            <a href={categoryId === 'all' ? '#/new' : `#/new/${categoryId}`} className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-3 text-sm font-semibold text-forest shadow-sm ring-1 ring-forest/10 transition hover:bg-sage-pale">
              <Icon name="plus" className="size-4" /> Add recipe
            </a>
          )}
          <div className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-forest/8">
            <span className="grid size-10 place-items-center rounded-xl bg-sage-pale text-forest">
              <Icon name="book" className="size-5" />
            </span>
            <div>
              <p className="font-serif text-xl font-semibold text-forest">{visible.length}</p>
              <p className="text-[0.62rem] font-bold uppercase tracking-[0.14em] text-forest/45">recipes to browse</p>
            </div>
          </div>
        </div>
      </div>
      <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        {subcategories.length > 0 ? (
          <div className="flex flex-wrap gap-2" aria-label="Filter by subcategory">
            {['All', ...subcategories].map((subcategory) => (
              <button key={subcategory} onClick={() => setSelectedSubcategory(subcategory)} className={`rounded-full px-4 py-2 text-xs font-semibold transition ${selectedSubcategory === subcategory ? 'bg-forest text-white' : 'bg-white text-forest/65 ring-1 ring-forest/10 hover:ring-forest/25'}`}>
                {subcategory}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-forest/55">
          Sort
          <select value={sort} onChange={(event) => chooseSort(event.target.value)} className="rounded-full border border-forest/12 bg-white py-2 pl-3.5 pr-8 text-xs font-semibold text-forest outline-none transition focus:border-forest/40 focus:ring-2 focus:ring-sage-pale">
            {sortOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {visible.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {visible.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} />
          ))}
        </div>
      ) : (
        <p className="rounded-3xl bg-white p-8 text-center text-forest/60">No recipes in this collection yet.</p>
      )}
    </main>
  );
}

function metaLabel(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, ' · ')
    .replace(/\s+--\s+/g, ' · ');
}

function SectionLabel({ text, first, as: Tag = 'li' }) {
  return <Tag className={`list-none font-serif text-lg font-semibold text-forest ${first ? '' : 'pt-3'}`}>{text.replace(/:$/, '')}</Tag>;
}

function ratingSummary(average, count) {
  return count ? `${formatRating(average)} out of 5 · ${count} ${count === 1 ? 'rating' : 'ratings'}` : 'No ratings yet';
}

// Average, count, and the signed-in person's own stars for one recipe.
function RatingPanel({ recipe, rating, userId, onRated }) {
  const online = useOnlineStatus();
  const [mine, setMine] = useState({ id: null, stars: undefined });
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!userId || !online) return undefined;
    let cancelled = false;
    fetchMyRating(recipe.id, userId)
      .then((stars) => !cancelled && setMine({ id: recipe.id, stars }))
      .catch(() => !cancelled && setMine({ id: recipe.id, stars: null }));
    return () => {
      cancelled = true;
    };
  }, [recipe.id, userId, online]);

  const myStars = mine.id === recipe.id ? mine.stars : undefined;

  async function rate(stars) {
    const previous = myStars;
    setMine({ id: recipe.id, stars });
    setStatus('saving');
    setError('');
    try {
      onRated(recipe.id, await rateRecipe(recipe.id, stars));
      setStatus('saved');
    } catch (err) {
      setMine({ id: recipe.id, stars: previous });
      setStatus('idle');
      setError(online ? err.message || 'Your rating could not be saved. Try again in a moment.' : 'You’re offline. Rating needs a connection.');
    }
  }

  let action;
  if (!userId) {
    action = (
      <a href="#/account" onClick={() => rememberSignInReturn()} className="inline-flex items-center gap-2 rounded-full bg-forest px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light">
        Sign in to rate <Icon name="arrow" className="size-4" />
      </a>
    );
  } else if (!online) {
    action = <p className="text-sm text-forest/60">You’re offline. Rating needs a connection.</p>;
  } else {
    action = (
      <div>
        <StarInput value={myStars ?? null} onChange={(stars) => stars !== myStars && rate(stars)} disabled={myStars === undefined || status === 'saving'} />
        <p className="mt-1 min-h-5 text-xs text-forest/55" role="status" aria-live="polite">
          {myStars === undefined && 'Loading your rating…'}
          {myStars === null && status !== 'saving' && 'Tap a star to rate it.'}
          {myStars != null && status === 'saving' && 'Saving…'}
          {myStars != null && status !== 'saving' && (
            <>
              {status === 'saved' ? 'Thanks! ' : ''}You gave it {myStars} {myStars === 1 ? 'star' : 'stars'}.{' '}
              <button type="button" onClick={() => rate(null)} className="font-semibold text-coral underline-offset-2 hover:underline">
                Remove my rating
              </button>
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <section id="rate-recipe" className="mt-6 flex scroll-mt-24 flex-col gap-5 rounded-[1.65rem] bg-gold-pale/55 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div>
        <h2 className="font-serif text-2xl font-semibold text-forest">{myStars != null ? 'Your rating' : 'Made it? Rate it'}</h2>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-forest/65">
          <Stars value={rating.ratingAverage || 0} className="size-4" />
          {ratingSummary(rating.ratingAverage, rating.ratingCount)}
        </p>
      </div>
      <div className="sm:text-right">{action}</div>
      {error && (
        <p role="alert" className="rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest sm:basis-full">
          {error}
        </p>
      )}
    </section>
  );
}

// Previous and next recipe: within the list the person came from (category
// page or search) when this recipe is in it, otherwise its category, A–Z.
function neighbors(recipe, recipes, categoryName) {
  const byId = new Map(recipes.map((item) => [item.id, item]));
  const browse = recallBrowse();
  let list;
  let label;
  if (browse?.ids.includes(recipe.id)) {
    list = browse.ids.filter((id) => byId.has(id) || id === recipe.id);
    label = browse.label;
  } else {
    list = recipes
      .filter((item) => item.category === recipe.category)
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((item) => item.id);
    label = categoryName;
  }
  const at = list.indexOf(recipe.id);
  if (at === -1) return null;
  const pick = (id) => (id ? byId.get(id) || null : null);
  return { previous: pick(list[at - 1]), next: pick(list[at + 1]), position: at + 1, total: list.length, label };
}

function RecipeNav({ recipe, recipes, categoryName }) {
  const nav = useMemo(() => neighbors(recipe, recipes, categoryName), [recipe, recipes, categoryName]);
  useEffect(() => {
    if (!nav) return undefined;
    const onKey = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
      const target = event.key === 'ArrowLeft' ? nav.previous : event.key === 'ArrowRight' ? nav.next : null;
      if (target) window.location.hash = `#/recipe/${target.id}`;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav]);
  if (!nav || nav.total < 2) return null;
  const link = (target, direction) => {
    const className = 'grid size-9 place-items-center rounded-full transition';
    const icon = <Icon name="arrow" className={`size-4 ${direction === 'previous' ? 'rotate-180' : ''}`} />;
    if (!target)
      return (
        <span className={`${className} text-forest/20`} aria-hidden="true">
          {icon}
        </span>
      );
    const text = `${direction === 'previous' ? 'Previous' : 'Next'}: ${target.title}`;
    return (
      <a href={`#/recipe/${target.id}`} rel={direction === 'previous' ? 'prev' : 'next'} aria-label={text} title={text} className={`${className} text-forest/55 hover:bg-white hover:text-forest hover:shadow-sm`}>
        {icon}
      </a>
    );
  };
  return (
    <nav aria-label="Previous and next recipe" className="-mt-2 flex shrink-0 items-center gap-0.5 text-xs font-medium text-forest/45" title={`${nav.position} of ${nav.total} in ${nav.label}`}>
      {link(nav.previous, 'previous')}
      <span className="hidden px-1 tabular-nums sm:inline">
        {nav.position} / {nav.total}
      </span>
      {link(nav.next, 'next')}
    </nav>
  );
}

// Beside "Start cooking": when you last finished this recipe and how often,
// plus your latest notes about it.
function MyCooking({ recipeId, userId }) {
  const mine = useMyCooking(recipeId, userId);
  const [open, setOpen] = useState(false);
  if (!mine?.count) {
    return <span className="text-xs leading-5 text-forest/50">Keeps your screen on, with checklists, timers, and one step at a time.</span>;
  }
  return (
    <div className="min-w-0 text-sm leading-6 text-forest/65">
      <p>
        You last cooked this{' '}
        <strong className="font-semibold text-forest" title={formatDate(mine.lastCooked)}>
          {formatAgo(mine.lastCooked)}
        </strong>
        <span className="text-forest/45"> · {mine.count === 1 ? 'once' : `${mine.count} times`}</span>
        {mine.notes.length > 0 && (
          <>
            <span className="text-forest/45"> · </span>
            <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex items-center gap-1 font-semibold text-forest/65 underline-offset-2 transition hover:text-forest hover:underline">
              {open ? 'Hide notes' : `Your notes (${mine.notes.length})`}
              <Icon name="chevron" className={`size-3.5 transition ${open ? 'rotate-180' : ''}`} />
            </button>
          </>
        )}
      </p>
      {open && mine.notes.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {mine.notes.map((item) => (
            <li key={item.cookedAt} className="flex gap-2 text-forest/60">
              <Icon name="note" className="mt-1 size-4 shrink-0 text-forest/35" />
              <span>
                <span className="text-forest/40">{formatDate(item.cookedAt)}:</span> <span className="italic">{item.note}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The photo a recipe was read from (Add from a photo). It loads only once
// opened, and needs a connection: it isn't part of the offline download.
function OriginalPhoto({ recipe }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const url = recipeImageUrl(recipe.sourceImage);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="group mt-6 rounded-2xl border border-forest/10 bg-white/55 p-4 sm:p-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-forest marker:hidden">
        <span className="flex items-center gap-2">
          <Icon name="camera" className="size-4 text-forest/50" /> See the original photo
        </span>
        <Icon name="chevron" className="size-4 transition group-open:rotate-180" />
      </summary>
      {open && (
        <div className="mt-4 border-t border-forest/10 pt-4">
          {failed ? (
            <p className="text-sm text-forest/60">{navigator.onLine === false ? 'The photo needs a connection to show.' : 'The photo didn’t load. Try again in a moment.'}</p>
          ) : (
            <a href={url} target="_blank" rel="noreferrer" title="Open the photo full size" className="block">
              <img src={url} alt={`The original recipe for ${recipe.title}`} onError={() => setFailed(true)} className="mx-auto max-h-[80vh] w-auto rounded-xl bg-cream object-contain ring-1 ring-forest/8" />
            </a>
          )}
          {!failed && <p className="mt-2 text-center text-xs text-forest/45">Tap the photo to open it full size.</p>}
        </div>
      )}
    </details>
  );
}

function RecipePage({ recipe, recipes, categoriesMap, canEdit, rating, userId, onRated }) {
  const category = categoriesMap[recipe.category];
  const categoryName = category?.name || recipe.category;
  // Yields first, then times, each in recipe order.
  const meta = ['yield', 'time'].flatMap((type) => recipe.blocks.filter((block) => isInfoBlock(block) && infoType(block) === type).map((block) => ({ ...block, type })));
  const bodyBlocks = recipe.blocks.filter((block) => !isInfoBlock(block));
  const { ingredientColumn, directionColumn } = recipeColumns(bodyBlocks);
  const ingredientCount = ingredientColumn.filter((block) => block.type === 'ingredient').length;
  const stepCount = directionColumn.filter((block) => block.type === 'step').length;
  const hasStructuredParts = ingredientCount > 0 || stepCount > 0;

  return (
    <main className="mx-auto min-h-[70vh] max-w-7xl px-5 pb-20 pt-8 sm:px-8 sm:pt-12 lg:px-12">
      <div className="flex items-start justify-between gap-4">
        <Breadcrumbs>
          <a href={`#/category/${recipe.category}`} className="transition hover:text-forest">
            {categoryName}
          </a>
          <span>/</span>
          <span className="max-w-[15rem] truncate text-forest">{recipe.title}</span>
        </Breadcrumbs>
        <RecipeNav recipe={recipe} recipes={recipes} categoryName={categoryName} />
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
        <article>
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {canEdit && (
              <a href={`#/recipe/${recipe.id}/edit`} className="order-last ml-auto inline-flex items-center gap-1.5 rounded-full bg-forest px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-forest-light">
                <Icon name="edit" className="size-3.5" /> Edit
              </a>
            )}
            <a href={`#/category/${recipe.category}`} className={`category-pill tint-${category?.tint || 'sage'} inline-flex items-center gap-1.5 rounded-full py-1.5 pl-2.5 pr-3.5 text-[0.67rem] font-bold uppercase tracking-[0.15em]`}>
              <span aria-hidden="true" className="font-serif text-sm font-normal normal-case tracking-normal">
                {category?.icon || defaultCategoryDetails.icon}
              </span>
              {categoryName}
            </a>
            {recipe.subcategory && <span className="rounded-full bg-white px-3.5 py-1.5 text-[0.67rem] font-semibold text-forest/55 ring-1 ring-forest/8">{recipe.subcategory}</span>}
          </div>
          <h1 className="max-w-4xl font-serif text-4xl font-semibold leading-[1.08] tracking-tight text-forest sm:text-5xl lg:text-[3.55rem]">{recipe.title}</h1>
          {recipe.source && <p className="mt-3 max-w-3xl font-serif text-lg italic leading-snug text-forest/65 sm:text-xl">From {recipe.source}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-forest/60">
            <button type="button" onClick={() => document.getElementById('rate-recipe')?.scrollIntoView({ behavior: 'smooth' })} className="flex items-center gap-2 transition hover:text-forest">
              <Stars value={rating.ratingAverage || 0} className="size-4" />
              {ratingSummary(rating.ratingAverage, rating.ratingCount)}
            </button>
            {rating.cookCount > 0 && (
              <span className="flex items-center gap-1.5" title={rating.cookedCount > rating.cookCount ? `${rating.cookedCount} times in all` : undefined}>
                <Icon name="pot" className="size-4 text-coral" />
                Cooked by {rating.cookCount} {rating.cookCount === 1 ? 'person' : 'people'}
              </span>
            )}
          </div>
          <p className="mt-2 flex items-center gap-2 text-sm text-forest/50">
            <Icon name="book" className="size-4" /> Giant Book of Yum
            {recipe.sourcePage && (
              <>
                <span className="text-forest/25">·</span> page {recipe.sourcePage}
              </>
            )}
          </p>
          {meta.length > 0 && (
            <div className="mt-6 flex flex-wrap gap-2">
              {meta.map((item, index) => (
                <span key={index} className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-forest/70 ring-1 ring-forest/8">
                  <Icon name={item.type === 'yield' ? 'servings' : 'clock'} className="size-3.5 text-coral" />
                  <span className="sr-only">{item.type === 'yield' ? 'Yield:' : 'Time:'}</span>
                  {metaLabel(item.text)}
                </span>
              ))}
            </div>
          )}

          <div className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-2">
            <a href={`#/recipe/${recipe.id}/cook`} className="inline-flex items-center gap-2.5 rounded-full bg-forest px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-forest/15 transition hover:bg-forest-light">
              <Icon name="pot" className="size-5" /> Start cooking
            </a>
            <MyCooking recipeId={recipe.id} userId={userId} />
          </div>

          {hasStructuredParts ? (
            <div className="mt-8 grid gap-5 md:grid-cols-[minmax(0,.82fr)_minmax(0,1.18fr)]">
              <section className="rounded-[1.65rem] bg-sage-pale/65 p-5 sm:p-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <h2 className="flex items-baseline gap-2 font-serif text-2xl font-semibold text-forest">
                    Ingredients <span className="font-sans text-xs font-semibold text-forest/45">{ingredientCount} items</span>
                  </h2>
                  <AddToCartButton recipe={recipe} userId={userId} />
                </div>
                <ul className="space-y-3.5">
                  {ingredientColumn.map((block, index) =>
                    block.type === 'label' ? (
                      <SectionLabel key={index} text={block.text} first={index === 0} />
                    ) : (
                      <li key={index} className="flex gap-3 text-sm leading-6 text-forest/75">
                        <span className="mt-[0.52rem] size-1.5 shrink-0 rounded-full bg-coral" />
                        {block.text}
                      </li>
                    ),
                  )}
                </ul>
              </section>
              <section className="rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-6">
                <h2 className="mb-5 font-serif text-2xl font-semibold text-forest">Let’s make it</h2>
                <div className="space-y-4">
                  {directionColumn.map((block, index) => {
                    if (block.type === 'label') return <SectionLabel key={index} as="h3" text={block.text} first={index === 0} />;
                    if (block.type === 'note') {
                      return (
                        <p key={index} className="text-sm leading-6 text-forest/65">
                          {block.text}
                        </p>
                      );
                    }
                    const numbered = block.text.match(/^(\d+)[.)]\s*(.*)$/);
                    return (
                      <div key={index} className="flex gap-3.5 text-sm leading-6 text-forest/70">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-cream text-xs font-bold text-forest">{numbered?.[1] || block.number}</span>
                        <p>{numbered?.[2] || block.text}</p>
                      </div>
                    );
                  })}
                </div>
                {!stepCount && <p className="text-sm leading-6 text-forest/60">The source has ingredient notes but no separate numbered directions for this recipe.</p>}
              </section>
            </div>
          ) : (
            <section className="mt-8 rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-7">
              <h2 className="mb-4 font-serif text-2xl font-semibold text-forest">Recipe notes</h2>
              <div className="space-y-3 text-sm leading-7 text-forest/70">
                {bodyBlocks.map((block, index) => (
                  <p key={index}>{block.text}</p>
                ))}
              </div>
            </section>
          )}

          <RatingPanel recipe={recipe} rating={rating} userId={userId} onRated={onRated} />

          {recipe.sourceImage && <OriginalPhoto recipe={recipe} />}
          {recipe.sourceText && (
            <details className="group mt-6 rounded-2xl border border-forest/10 bg-white/55 p-4 sm:p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-forest marker:hidden">
                <span>See the source transcription</span>
                <Icon name="chevron" className="size-4 transition group-open:rotate-180" />
              </summary>
              <pre className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap border-t border-forest/10 pt-4 font-sans text-xs leading-6 text-forest/60">{recipe.sourceText}</pre>
            </details>
          )}
          {recipe.sourcePage && (
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gold-pale/65 px-4 py-4 text-xs text-forest/60 sm:px-5">
              <span>From page {recipe.sourcePage} of the original collection</span>
              <span className="font-semibold text-forest/65">Original collection, page {recipe.sourcePage}</span>
            </div>
          )}
        </article>

        <aside className="lg:pt-1">
          <div className="sticky top-24 rounded-[1.7rem] border border-forest/8 bg-white p-5 shadow-sm sm:p-6">
            <p className="mb-4 text-[0.66rem] font-bold uppercase tracking-[0.18em] text-coral">Keep browsing</p>
            <h2 className="font-serif text-2xl font-semibold text-forest">More from {categoryName}</h2>
            <div className="mt-5 space-y-2">
              {(category?.recipes || [])
                .filter((item) => item.id !== recipe.id)
                .slice(0, 4)
                .map((item) => (
                  <a key={item.id} href={`#/recipe/${item.id}`} className="group flex items-center justify-between gap-3 rounded-xl px-3 py-3 transition hover:bg-cream">
                    <span className="line-clamp-2 font-serif text-[0.98rem] font-semibold leading-snug text-forest/80 group-hover:text-coral">{item.title}</span>
                    <Icon name="arrow" className="size-4 shrink-0 text-forest/40 transition group-hover:translate-x-1 group-hover:text-coral" />
                  </a>
                ))}
            </div>
            <a href={`#/category/${recipe.category}`} className="mt-4 flex items-center justify-center gap-2 rounded-full bg-forest px-4 py-3 text-sm font-semibold text-white transition hover:bg-forest-light">
              View all in this category <Icon name="arrow" className="size-4" />
            </a>
          </div>
        </aside>
      </div>
    </main>
  );
}

function NotFound() {
  return (
    <main className="mx-auto min-h-[65vh] max-w-2xl px-5 py-20 text-center">
      <span className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl bg-gold-pale text-2xl">✦</span>
      <h1 className="font-serif text-4xl font-semibold text-forest">That recipe wandered off.</h1>
      <p className="mt-3 text-forest/60">Try the recipe collection and pick another dish.</p>
      <a href="#/category/all" className="mt-7 inline-flex items-center gap-2 rounded-full bg-forest px-5 py-3 text-sm font-semibold text-white">
        Browse recipes <Icon name="arrow" className="size-4" />
      </a>
    </main>
  );
}

// The running version, and a check for a newer one (see src/appUpdate.js).
function AppVersion() {
  const [check, setCheck] = useState({ status: 'idle' });
  const [slow, setSlow] = useState(false);

  async function run() {
    setCheck({ status: 'checking' });
    setSlow(false);
    setCheck(await checkForUpdate());
  }

  // The page normally reloads itself once the update is in; offer a reload if not.
  useEffect(() => {
    if (check.status !== 'updating') return undefined;
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [check.status]);

  const reload = (
    <button type="button" onClick={() => window.location.reload()} className="font-semibold text-coral underline-offset-2 hover:underline">
      Reload
    </button>
  );
  let result = null;
  if (check.status === 'checking') result = 'Checking…';
  else if (check.status === 'current') result = 'You have the latest version.';
  else if (check.status === 'updating') result = slow ? <>The update is ready. {reload}</> : 'Updating… GBoy will reload in a moment.';
  else if (check.status === 'newer')
    result = (
      <>
        A newer version ({formatBuild(check.latest)}) is out but hasn’t reached this device yet. Try {reload} in a few minutes.
      </>
    );
  else if (check.status === 'offline') result = 'You’re offline, so GBoy can’t check for updates.';
  else if (check.status === 'dev') result = 'Updates aren’t checked in development (npm run dev).';

  return (
    <div className="text-xs leading-5 text-forest/40">
      <p>
        Version {formatBuild(build)}
        <span className="text-forest/25"> · </span>
        <button type="button" onClick={run} disabled={check.status === 'checking'} className="font-semibold text-forest/50 underline-offset-2 transition hover:text-forest hover:underline disabled:opacity-50">
          Check for updates
        </button>
      </p>
      {result && (
        <p className="text-forest/55" role="status">
          {result}
        </p>
      )}
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-forest/10 bg-white/45">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-7 sm:flex-row sm:items-center sm:justify-between sm:px-8 lg:px-12">
        <Brand />
        <p className="text-xs leading-5 text-forest/45">The Giant Book of Yum, compiled by Lisa Jensen and shared with her children, with love.</p>
        <div className="flex items-center gap-4 text-xs font-semibold text-forest/50">
          <span>Made for the middle of the table.</span>
          <a href="#/offline" className="text-forest/40 transition hover:text-forest">
            Use offline
          </a>
          <a href="#/account" className="text-forest/40 transition hover:text-forest">
            Account
          </a>
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-5 pb-6 sm:px-8 lg:px-12">
        <AppVersion />
      </div>
    </footer>
  );
}

function StatusMessage({ title, message, loading = false }) {
  return (
    <main className="mx-auto grid min-h-[65vh] max-w-xl place-items-center px-5 py-24 text-center">
      <div>
        {loading && (
          <span className="mx-auto mb-5 grid size-12 animate-pulse place-items-center rounded-2xl bg-sage-pale text-forest">
            <Icon name="bowl" className="size-6" />
          </span>
        )}
        <h1 className="font-serif text-2xl font-semibold text-forest sm:text-3xl">{title}</h1>
        {message && <p className="mt-3 text-sm text-forest/60">{message}</p>}
      </div>
    </main>
  );
}

function OfflineEmpty() {
  return (
    <main className="mx-auto grid min-h-[65vh] max-w-xl place-items-center px-5 py-24 text-center">
      <div>
        <span className="mx-auto mb-5 grid size-12 place-items-center rounded-2xl bg-gold-pale text-forest">
          <Icon name="cloud-off" className="size-6" />
        </span>
        <h1 className="font-serif text-2xl font-semibold text-forest sm:text-3xl">You’re offline.</h1>
        <p className="mt-3 text-sm leading-6 text-forest/60">
          The recipes haven’t been downloaded to this device yet. Next time you’re connected, open{' '}
          <a href="#/offline" className="font-semibold text-coral">
            Use offline
          </a>{' '}
          and download them to read GBoy anywhere.
        </p>
      </div>
    </main>
  );
}

// Loads one full recipe; the summaries list only has titles and categories.
function useRecipe(id, version) {
  const [state, setState] = useState({ id: null, recipe: null, error: false });
  useEffect(() => {
    if (!id) return undefined;
    let cancelled = false;
    fetchRecipe(id)
      .then((recipe) => !cancelled && setState({ id, recipe, error: false }))
      .catch(() => !cancelled && setState({ id, recipe: null, error: true }));
    return () => {
      cancelled = true;
    };
  }, [id, version]);
  return state.id === id ? state : { id, recipe: undefined, error: false };
}

export default function App() {
  const [route, setRoute] = useState(parseRoute);
  const [categories, setCategories] = useState([]);
  const [recipes, setRecipes] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [session, setSession] = useState(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [canEditCategories, setCanEditCategories] = useState(false);
  const [recipeVersion, setRecipeVersion] = useState(0);
  const online = useOnlineStatus();
  const offlineCopy = useOfflineMeta();
  useOfflineAutoRefresh();

  const loadCollection = useCallback(
    () =>
      Promise.all([fetchCategories(), fetchRecipeSummaries()])
        .then(([categoryRows, recipeRows]) => {
          setCategories(categoryRows);
          setRecipes(recipeRows);
          setLoadError(false);
        })
        .catch(() => setLoadError(true)),
    [],
  );

  useEffect(() => {
    if (isConfigured) loadCollection();
  }, [loadCollection]);

  // Retry once a connection returns, or once a download lands while offline.
  const hasOfflineCopy = Boolean(offlineCopy.meta);
  useEffect(() => {
    if (isConfigured && loadError && (online || hasOfflineCopy)) loadCollection();
  }, [online, hasOfflineCopy, loadError, loadCollection]);

  useEffect(() => {
    if (!isConfigured) return undefined;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setSessionChecked(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      // Back to the page where "Sign in" was tapped.
      if (event === 'SIGNED_IN') {
        const target = takeSignInReturn();
        if (target) setTimeout(() => (window.location.hash = target), 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;
  useEffect(() => {
    if (sessionChecked) loadCart(userId || null);
  }, [userId, sessionChecked]);

  useEffect(() => {
    if (!userId) {
      setCanEdit(false);
      setCanEditCategories(false);
      return undefined;
    }
    let cancelled = false;
    canEditRecipes()
      .then((allowed) => !cancelled && setCanEdit(allowed))
      .catch(() => !cancelled && setCanEdit(false));
    canManageCategories()
      .then((allowed) => !cancelled && setCanEditCategories(allowed))
      .catch(() => !cancelled && setCanEditCategories(false));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    const update = () => {
      setRoute(parseRoute());
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  const allCategories = useMemo(() => categoryRecipes(categories, recipes || []), [categories, recipes]);
  const cardContext = useMemo(() => ({ shades: subcategoryShadeIndex(categories), categories: Object.fromEntries(categories.map((category) => [category.id, withCategoryDefaults(category)])) }), [recipes, categories]);
  const recipesById = useMemo(() => Object.fromEntries((recipes || []).map((recipe) => [recipe.id, recipe])), [recipes]);
  const categoriesMap = useMemo(() => Object.fromEntries(allCategories.map((category) => [category.id, category])), [allCategories]);
  const detailId = ['recipe', 'edit', 'cook'].includes(route.page) ? route.id : null;
  const detail = useRecipe(detailId, recipeVersion);

  function handleSaved(saved) {
    setRecipeVersion((version) => version + 1);
    loadCollection();
    window.location.hash = `#/recipe/${saved.id}`;
  }

  function handleRated(id, totals) {
    setRecipes((current) => current?.map((recipe) => (recipe.id === id ? { ...recipe, ...totals } : recipe)));
  }

  function handleDeleted(deleted) {
    loadCollection();
    window.location.hash = `#/category/${deleted.category}`;
  }

  async function signOut() {
    await supabase.auth.signOut();
    window.location.hash = '#/';
  }

  let content;
  if (!isConfigured) content = <StatusMessage title="The recipe box isn't connected yet." message="Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local (install/supabase/write_env_local.sh writes them), then restart the dev server." />;
  else if (route.page === 'offline') content = <OfflinePage totalRecipes={recipes?.length} />;
  else if (route.page === 'account' && !online && !session) content = <StatusMessage title="Signing in needs a connection." message="You can still browse any recipes you’ve downloaded." />;
  // The cart doesn't need the recipe collection, so it opens offline too.
  else if (route.page === 'cart') {
    if (!sessionChecked) content = <StatusMessage title="Opening your cart…" loading />;
    else if (!session && !online) content = <StatusMessage title="Signing in needs a connection." message="Sign in while you’re connected to use a shopping cart." />;
    else content = session ? <CartPage /> : <SignInPage session={session} canEdit={canEdit} onSignOut={signOut} />;
  } else if (loadError && !online) content = <OfflineEmpty />;
  else if (loadError) content = <StatusMessage title="The recipe box is taking a moment." message="Refresh the page to load the collection." />;
  else if (route.page === 'account') content = <SignInPage session={session} canEdit={canEdit} canEditCategories={canEditCategories} onSignOut={signOut} />;
  else if (!recipes) content = <StatusMessage title="Opening the recipe box…" loading />;
  else if (route.page === 'categories' && !route.editing) content = <CategoriesOverview allCategories={allCategories} canEditCategories={canEditCategories} />;
  else if (['categories', 'category-edit'].includes(route.page) && !online) content = <StatusMessage title="Editing needs a connection." message="Recipes you’ve downloaded are still here to read." />;
  else if (['categories', 'category-edit'].includes(route.page) && !canEditCategories) {
    content = session ? <StatusMessage title="This account can't edit categories." message="Ask the site owner for admin access to everything." /> : <SignInPage session={session} canEdit={canEdit} onSignOut={signOut} />;
  } else if (route.page === 'categories') content = <CategoriesPage categories={allCategories} onChanged={loadCollection} />;
  else if (route.page === 'category-edit') {
    content = categoriesMap[route.id] ? <CategoryEditPage key={route.id} category={categoriesMap[route.id]} onChanged={loadCollection} /> : <NotFound />;
  } else if (route.page === 'search') content = <SearchPage key={route.query} initialQuery={route.query} categoriesMap={categoriesMap} recipesById={recipesById} />;
  else if (route.page === 'home') content = <HomePage recipes={recipes} allCategories={allCategories} />;
  else if (route.page === 'category') content = <CategoryPage key={`${route.id}/${route.sort || ''}`} categoryId={route.id} initialSort={route.sort} recipes={recipes} categoriesMap={categoriesMap} canEdit={canEdit} canEditCategories={canEditCategories} />;
  else if (['new', 'edit', 'import'].includes(route.page) && !online) content = <StatusMessage title="Editing needs a connection." message="Recipes you’ve downloaded are still here to read." />;
  else if (['new', 'edit', 'import'].includes(route.page) && !canEdit) {
    content = session ? <StatusMessage title="This account can't edit recipes." message="Ask the site owner to make you an admin." /> : <SignInPage session={session} canEdit={canEdit} onSignOut={signOut} />;
  } else if (route.page === 'new') {
    content = <RecipeEditor key="new" defaultCategory={categoriesMap[route.category] ? route.category : undefined} categories={categories} summaries={recipes} onSaved={handleSaved} onDeleted={handleDeleted} />;
  } else if (route.page === 'import') {
    content = <ImportPage key={`import-${route.category || ''}`} defaultCategory={categoriesMap[route.category] ? route.category : ''} categories={categories} summaries={recipes} onSaved={handleSaved} onDeleted={handleDeleted} onChanged={loadCollection} />;
  } else if (detail.error && !online) content = <StatusMessage title="This recipe isn’t on this device." message={offlineCopy.meta ? 'It was added after your last download. Connect to see it.' : 'Download the recipes while you’re connected to read them offline.'} />;
  else if (detail.error) content = <StatusMessage title="That recipe didn't load." message="Refresh the page to try again." />;
  else if (detail.recipe === undefined) content = <StatusMessage title="Finding the recipe…" loading />;
  else if (!detail.recipe) content = <NotFound />;
  else if (route.page === 'edit') content = <RecipeEditor key={`${detail.recipe.id}-${recipeVersion}`} recipe={detail.recipe} categories={categories} summaries={recipes} onSaved={handleSaved} onDeleted={handleDeleted} />;
  else if (route.page === 'cook') content = <CookPage key={detail.recipe.id} recipe={detail.recipe} categoryName={categoriesMap[detail.recipe.category]?.name || detail.recipe.category} userId={userId} onRated={handleRated} onCooked={handleRated} />;
  else content = <RecipePage recipe={detail.recipe} recipes={recipes} categoriesMap={categoriesMap} canEdit={canEdit} rating={recipesById[detail.recipe.id] || {}} userId={userId} onRated={handleRated} />;

  // Cooking mode is full screen: its own top bar, no site header or footer.
  if (route.page === 'cook' && detail.recipe) {
    return (
      <>
        {content}
        <TimerTray />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-cream text-forest">
      <Header canEdit={canEdit} signedIn={Boolean(session)} page={route.page} />
      <OfflineBanner />
      <CardContext.Provider value={cardContext}>{content}</CardContext.Provider>
      <Footer />
      <TimerTray />
    </div>
  );
}
