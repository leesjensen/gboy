import { createClient } from '@supabase/supabase-js'
import {
  deleteOfflineRecipe, getOfflineCategories, getOfflineMeta, getOfflineRecipe, getOfflineRecipes, isNetworkError,
  putOfflineRecipe, saveOfflineCollection, searchOffline, setOfflineTotals,
} from './offline.js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isConfigured = Boolean(url && anonKey)

// PKCE returns the sign-in code in ?code=..., which leaves the #/ routes alone.
export const supabase = isConfigured
  ? createClient(url, anonKey, { auth: { flowType: 'pkce' } })
  : null

// PostgREST aliases map the table columns onto the app's camelCase shape.
const summaryColumns = 'id, title, category:category_id, subcategory, source, sourcePage:source_page'
const detailColumns = `${summaryColumns}, sourceEndPage:source_end_page, blocks, sourceText:source_text, sourceImage:source_image`
const categoryColumns = 'id, name, sortOrder:sort_order, icon, tint, description, subcategories(id, name, position)'
const subcategoryColumns = 'id, name, position'
const pageSize = 1000

// Each category's subcategories in their set order (a download made before
// subcategories had rows has none).
const withSubcategories = (categories) => categories?.map((category) => ({
  ...category,
  subcategories: [...(category.subcategories || [])].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
})) ?? null

// Recipes with no subcategory have null; the app uses ''.
const withSubcategoryText = (recipe) => (recipe && recipe.subcategory == null ? { ...recipe, subcategory: '' } : recipe)

function check({ data, error }) {
  if (error) throw error
  return data
}

// How long a read may take before falling back to the downloaded copy.
const offlineFallbackMs = 8000
const asIs = (builder) => builder

// Reads go to the downloaded copy (src/offline.js) right away when the browser
// reports it is offline; otherwise they try the network first and fall back
// to the copy if the request fails. With a copy to fall back on, requests
// skip supabase-js's automatic retries (about 7 seconds of backoff on a
// network failure) and give up after offlineFallbackMs. `online(tune)` must
// pass each query builder through `tune`.
async function withOfflineFallback(online, offline) {
  const hasCopy = Boolean(await getOfflineMeta().catch(() => null))
  if (hasCopy && navigator.onLine === false) {
    const local = await offline().catch(() => null)
    if (local != null) return local
  }
  const tune = hasCopy ? (builder) => builder.retry(false).abortSignal(AbortSignal.timeout(offlineFallbackMs)) : asIs
  try {
    return await online(tune)
  } catch (error) {
    if (!isNetworkError(error)) throw error
    const local = await offline().catch(() => null)
    if (local == null) throw error
    return local
  }
}

function toSummary({ id, title, category, subcategory, source, sourcePage, ratingAverage, ratingCount, cookedCount, cookCount }) {
  return { id, title, category, subcategory, source, sourcePage, ratingAverage, ratingCount, cookedCount: cookedCount || 0, cookCount: cookCount || 0 }
}

async function fetchStatsTable(table, columns, toTotals, tune) {
  const rows = []
  for (let from = 0; ; from += pageSize) {
    const page = check(await tune(supabase.from(table).select(columns).order('recipe_id').range(from, from + pageSize - 1)))
    rows.push(...page)
    if (page.length < pageSize) break
  }
  return Object.fromEntries(rows.map((row) => [row.recipe_id, toTotals(row)]))
}

const ratingTotals = (row) => ({ ratingAverage: Number(row.rating_average), ratingCount: row.rating_count })
const cookingTotals = (row) => ({ cookedCount: row.cooked_count, cookCount: row.cook_count })

// Per-recipe totals as { [recipeId]: { ratingAverage, ratingCount, cookedCount,
// cookCount } }: ratings (*_recipe_ratings.sql) and cooking history
// (*_cooking_history.sql). They're extra: if either can't load, recipes still
// do, as unrated or never cooked.
async function optionalTotals(tune = asIs) {
  const optional = (promise, what) => promise.catch((error) => {
    console.warn(`${what} totals unavailable`, error)
    return {}
  })
  const [ratings, cooking] = await Promise.all([
    optional(fetchStatsTable('recipe_rating_stats', 'recipe_id, rating_count, rating_average', ratingTotals, tune), 'Rating'),
    optional(fetchStatsTable('recipe_cooking_stats', 'recipe_id, cooked_count, cook_count', cookingTotals, tune), 'Cooking'),
  ])
  return { ratings, cooking }
}

const unrated = { ratingAverage: null, ratingCount: 0 }
const uncooked = { cookedCount: 0, cookCount: 0 }
const withTotals = (recipes, { ratings, cooking }) => recipes.map((recipe) => ({
  ...recipe, ...(ratings[recipe.id] || unrated), ...(cooking[recipe.id] || uncooked),
}))

async function fetchAllPages(columns, { size = pageSize, onPage, tune = asIs } = {}) {
  const rows = []
  for (let from = 0; ; from += size) {
    const { data, error, count } = await tune(supabase.from('recipes').select(columns, { count: from ? undefined : 'exact' })
      .order('title').order('id').range(from, from + size - 1))
    if (error) throw error
    rows.push(...data.map(withSubcategoryText))
    onPage?.(rows.length, count)
    if (data.length < size) return rows
  }
}

export async function fetchCategories() {
  return withOfflineFallback(
    async (tune) => withSubcategories(check(await tune(supabase.from('categories').select(categoryColumns).order('sort_order')))),
    async () => withSubcategories(await getOfflineCategories()),
  )
}

// Every recipe without its body, for the home page, category lists and counts.
export async function fetchRecipeSummaries() {
  return withOfflineFallback(
    async (tune) => {
      const [recipes, totals] = await Promise.all([fetchAllPages(summaryColumns, { tune }), optionalTotals(tune)])
      return withTotals(recipes, totals)
    },
    async () => (await getOfflineRecipes())?.map(toSummary) ?? null,
  )
}

export async function fetchRecipe(id) {
  return withOfflineFallback(
    async (tune) => withSubcategoryText(check(await tune(supabase.from('recipes').select(detailColumns).eq('id', id).maybeSingle()))),
    async () => withSubcategoryText(await getOfflineRecipe(id)),
  )
}

// Downloads every category and full recipe for offline reading.
// onProgress(done, total) reports recipes received so far.
export async function downloadForOffline(onProgress) {
  const categories = check(await supabase.from('categories').select(categoryColumns).order('sort_order'))
  const [recipes, totals] = await Promise.all([fetchAllPages(detailColumns, { size: 200, onPage: onProgress }), optionalTotals()])
  await saveOfflineCollection(categories, withTotals(recipes, totals))
  return recipes.length
}

function toRow(recipe) {
  return {
    title: recipe.title.trim(),
    category_id: recipe.category,
    subcategory: recipe.subcategory.trim() || null,
    source: recipe.source.trim(),
    source_page: recipe.sourcePage || null,
    source_end_page: recipe.sourceEndPage || null,
    blocks: recipe.blocks,
  }
}

function categoryRow(category) {
  return {
    name: category.name.trim(),
    icon: category.icon.trim(),
    tint: category.tint,
    description: category.description.trim(),
  }
}

// Category management (#/categories). Writes need an admin grant on '*'.
export async function createCategory(category) {
  const { data, error } = await supabase.from('categories')
    .insert({ id: category.id, sort_order: category.sortOrder, ...categoryRow(category) }).select(categoryColumns).single()
  if (error) throw friendlyCategoryError(error)
  return data
}

export async function updateCategory(category) {
  const { data, error } = await supabase.from('categories')
    .update(categoryRow(category)).eq('id', category.id).select(categoryColumns)
  if (error) throw friendlyCategoryError(error)
  if (!data.length) throw new Error('Your account is not allowed to edit categories.')
  return data[0]
}

export async function deleteCategory(id) {
  const { data, error } = await supabase.from('categories').delete().eq('id', id).select('id')
  if (error) throw friendlyCategoryError(error)
  if (!data.length) throw new Error('Your account is not allowed to delete categories.')
}

// ids: every category id in the new order.
export async function reorderCategories(ids) {
  const { error } = await supabase.rpc('reorder_categories', { p_ids: ids })
  if (error) throw friendlyCategoryError(error)
}

// Subcategories (#/category/:id/edit). Writes need an admin grant on '*'.
export async function createSubcategory(categoryId, name, position) {
  const { data, error } = await supabase.from('subcategories')
    .insert({ category_id: categoryId, name: name.trim(), position }).select(subcategoryColumns).single()
  if (error) throw friendlySubcategoryError(error, name)
  return data
}

// Renaming also renames it on the category's recipes.
export async function renameSubcategory(id, name) {
  const { data, error } = await supabase.from('subcategories').update({ name: name.trim() }).eq('id', id).select(subcategoryColumns)
  if (error) throw friendlySubcategoryError(error, name)
  if (!data.length) throw new Error('Your account is not allowed to edit subcategories.')
  return data[0]
}

// ids: every subcategory id of the category, in the new order.
export async function reorderSubcategories(categoryId, ids) {
  const { error } = await supabase.rpc('reorder_subcategories', { p_category: categoryId, p_ids: ids })
  if (error) throw friendlySubcategoryError(error)
}

// moveTo: another subcategory's id to move its recipes to (a merge); without
// it they keep no subcategory. Returns how many recipes it had.
export async function deleteSubcategory(id, moveTo = null) {
  const { data, error } = await supabase.rpc('delete_subcategory', { p_id: id, p_move_to: moveTo })
  if (error) throw friendlySubcategoryError(error)
  return data
}

function friendlySubcategoryError(error, name = '') {
  if (error?.code === '23505') return new Error(`This category already has a subcategory called “${name.trim()}”. To combine the two, delete one and move its recipes to the other.`)
  if (error?.code === '23514') return new Error('Give the subcategory a name of 60 characters or fewer.')
  if (error?.code === '42501') return new Error(error.message?.startsWith('Your account') ? error.message : 'Your account is not allowed to edit subcategories.')
  return new Error(error?.message || 'That change could not be saved.')
}

function friendlyCategoryError(error) {
  if (error?.code === '23505') return new Error('A category with that ID already exists. Choose a different ID.')
  if (error?.code === '23503') return new Error('This category still has recipes. Move them to another category first.')
  if (error?.code === '23514') return new Error('Check the name (up to 60 characters), icon (up to 4), and description (up to 200).')
  return friendlyError(error)
}

function friendlyError(error) {
  if (isNetworkError(error)) return new Error("You're offline. Editing needs a connection.")
  if (error?.code === '23505') return new Error('A recipe with that ID already exists. Choose a different ID.')
  if (error?.code === '42501') return new Error('Your account is not allowed to make this change.')
  return error
}

// Original recipe photos (install/supabase/migrations/*_recipe_images.sql),
// in the public recipe-images bucket under <recipe-id>/.
const imageBucket = 'recipe-images'

export function recipeImageUrl(path) {
  return path ? supabase.storage.from(imageBucket).getPublicUrl(path).data.publicUrl : null
}

// image: the photo a recipe was read from (a JPEG Blob), kept with it.
export async function createRecipe(recipe, { image } = {}) {
  let sourceImage = null
  if (image) {
    sourceImage = `${recipe.id}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from(imageBucket).upload(sourceImage, image, { contentType: 'image/jpeg', cacheControl: '31536000' })
    if (error) throw imageError(error)
  }
  const { data, error } = await supabase.from('recipes')
    .insert({ id: recipe.id, ...toRow(recipe), source_text: recipe.sourceText || '', source_image: sourceImage }).select(detailColumns).single()
  if (error) {
    if (sourceImage) await supabase.storage.from(imageBucket).remove([sourceImage]).catch(() => {})
    throw friendlyError(error)
  }
  await putOfflineRecipe(data).catch(() => {})
  return data
}

function imageError(error) {
  if (isNetworkError(error)) return new Error("You're offline. Editing needs a connection.")
  const message = error?.message || ''
  if (/row-level security|unauthorized|403/i.test(message)) return new Error('Your account is not allowed to save recipe photos.')
  if (/size|too large|413/i.test(message)) return new Error('The photo is too large to save (10 MB at most).')
  return new Error(`The photo couldn't be saved: ${message || 'try again in a moment.'}`)
}

// RLS silently skips rows the user can't change, so an empty result means no access.
export async function updateRecipe(recipe) {
  const { data, error } = await supabase.from('recipes')
    .update(toRow(recipe)).eq('id', recipe.id).select(detailColumns)
  if (error) throw friendlyError(error)
  if (!data.length) throw new Error('Your account is not allowed to edit this recipe.')
  await putOfflineRecipe(data[0]).catch(() => {})
  return data[0]
}

export async function deleteRecipe(id) {
  const { data, error } = await supabase.from('recipes').delete().eq('id', id).select('id')
  if (error) throw friendlyError(error)
  if (!data.length) throw new Error('Your account is not allowed to delete this recipe.')
  await deleteOfflineRecipe(id).catch(() => {})
  // Its photos go too. The recipe is already gone, so a failure here only
  // leaves an unused file behind.
  try {
    const { data: files } = await supabase.storage.from(imageBucket).list(id)
    if (files?.length) await supabase.storage.from(imageBucket).remove(files.map((file) => `${id}/${file.name}`))
  } catch {
    // Ignore.
  }
}

export async function canEditRecipes() {
  return Boolean(check(await supabase.rpc('has_role', { p_predicate: 'admin', p_object: 'recipe/*' })))
}

export async function canManageCategories() {
  return Boolean(check(await supabase.rpc('has_role', { p_predicate: 'admin', p_object: 'category/*' })))
}

// Anyone can sign in (to rate recipes); new accounts confirm their email
// first. Sign-in happens on #/account, so a "Sign in" link remembers the page
// it was tapped on (rememberSignInReturn) and the app goes back there after
// sign-in (takeSignInReturn).
const returnKey = 'gboy-sign-in-return'
const returnMaxAgeMs = 60 * 60 * 1000

export function rememberSignInReturn(hash = window.location.hash) {
  if (!hash || /^#\/(account|admin)/.test(hash)) return
  localStorage.setItem(returnKey, JSON.stringify({ hash, at: Date.now() }))
}

export function takeSignInReturn() {
  const saved = localStorage.getItem(returnKey)
  localStorage.removeItem(returnKey)
  try {
    const { hash, at } = JSON.parse(saved)
    return Date.now() - at < returnMaxAgeMs ? hash : null
  } catch {
    return null
  }
}

// Emails a 6-digit sign-in code (install/supabase/templates). New addresses
// get the confirmation email, which carries a code too.
export async function sendSignInCode(email) {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })
  if (error) throw error
}

// Signs in with the emailed code; the session arrives through
// onAuthStateChange like any other sign-in.
export async function verifySignInCode(email, code) {
  const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' })
  if (error) throw error
}

export async function deleteMyAccount() {
  check(await supabase.rpc('delete_my_account'))
  await supabase.auth.signOut({ scope: 'local' })
}

// Thoughts (install/supabase/migrations/*_recipe_thoughts.sql and
// *_recipe_notes.sql): a signed-in user's stars (1-5 or null) and tags for a
// recipe, one ratings row (saving neither removes it), plus any number of
// dated notes in recipe_notes. All private to the user.
export const thoughtTags = [
  { id: 'want-to-make', label: 'Want to make' },
  { id: 'favorite', label: 'Favorite' },
  { id: 'good-for-guests', label: 'Good for guests' },
  { id: 'needs-changes', label: 'Needs changes' },
  { id: 'never-again', label: 'Never again' },
]

export const noThoughts = { stars: null, tags: [] }

const thoughtColumns = 'recipeId:recipe_id, stars, tags, updatedAt:updated_at'
const noteColumns = 'id, recipeId:recipe_id, note, createdAt:created_at, updatedAt:updated_at'

// One recipe's { stars, tags, notes, cookings } (notes and the times you
// finished it in cooking mode, newest first).
export async function fetchMyThoughts(recipeId, userId) {
  const [row, notes, cooked] = await Promise.all([
    supabase.from('ratings').select(thoughtColumns).eq('recipe_id', recipeId).eq('user_id', userId).maybeSingle().then(check),
    supabase.from('recipe_notes').select(noteColumns).eq('recipe_id', recipeId).eq('user_id', userId).order('created_at', { ascending: false }).then(check),
    supabase.from('cooking_history').select('cooked_at').eq('recipe_id', recipeId).eq('user_id', userId).order('cooked_at', { ascending: false }).then(check),
  ])
  return { stars: row?.stars ?? null, tags: row?.tags || [], notes, cookings: cooked.map((cooking) => cooking.cooked_at) }
}

// Every recipe the user has rated, tagged, noted or cooked:
// [{ recipeId, stars, tags, notes, cookings, updatedAt }], latest activity first.
export async function fetchAllMyThoughts(userId) {
  const [rows, notes, cooked] = await Promise.all([
    supabase.from('ratings').select(thoughtColumns).eq('user_id', userId).then(check),
    supabase.from('recipe_notes').select(noteColumns).eq('user_id', userId).order('created_at', { ascending: false }).then(check),
    supabase.from('cooking_history').select('recipe_id, cooked_at').eq('user_id', userId).order('cooked_at', { ascending: false }).then(check),
  ])
  const byRecipe = new Map(rows.map((row) => [row.recipeId, { ...row, tags: row.tags || [], notes: [], cookings: [] }]))
  const itemFor = (recipeId, at) => {
    if (!byRecipe.has(recipeId)) byRecipe.set(recipeId, { recipeId, stars: null, tags: [], notes: [], cookings: [], updatedAt: at })
    const item = byRecipe.get(recipeId)
    if (new Date(at) > new Date(item.updatedAt)) item.updatedAt = at
    return item
  }
  for (const note of notes) itemFor(note.recipeId, note.updatedAt).notes.push(note)
  for (const cooking of cooked) itemFor(cooking.recipe_id, cooking.cooked_at).cookings.push(cooking.cooked_at)
  return [...byRecipe.values()].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
}

async function refreshRatingTotals(recipeId) {
  const row = check(await supabase.from('recipe_rating_stats').select('rating_count, rating_average').eq('recipe_id', recipeId).maybeSingle())
  const totals = row ? ratingTotals(row) : unrated
  await setOfflineTotals(recipeId, totals).catch(() => {})
  return totals
}

// Saves { stars, tags }; returns the recipe's new rating totals.
export async function saveMyThoughts(recipeId, { stars, tags }) {
  const { error } = await supabase.rpc('save_recipe_thoughts', { p_recipe_id: recipeId, p_stars: stars ?? null, p_tags: tags || [] })
  if (error) throw friendlyError(error)
  return refreshRatingTotals(recipeId)
}

export async function addRecipeNote(recipeId, note) {
  const { data, error } = await supabase.from('recipe_notes').insert({ recipe_id: recipeId, note: note.trim() }).select(noteColumns).single()
  if (error) throw friendlyError(error)
  return data
}

export async function updateRecipeNote(id, note) {
  const { data, error } = await supabase.from('recipe_notes').update({ note: note.trim() }).eq('id', id).select(noteColumns).single()
  if (error) throw friendlyError(error)
  return data
}

export async function deleteRecipeNote(id) {
  const { error } = await supabase.from('recipe_notes').delete().eq('id', id)
  if (error) throw friendlyError(error)
}

// Removes the user's stars, tags and notes for a recipe.
export async function deleteMyThoughts(recipeId, userId) {
  check(await supabase.from('recipe_notes').delete().eq('recipe_id', recipeId).eq('user_id', userId))
  check(await supabase.from('ratings').delete().eq('recipe_id', recipeId).eq('user_id', userId))
  return refreshRatingTotals(recipeId)
}

// Records that the cook finished the recipe in cooking mode: under their
// account when signed in, as anonymous otherwise. A signed-in cook's note is
// added to their notes on the recipe. Returns the new { cookedCount, cookCount }.
export async function recordCooking(recipeId, note) {
  const { data, error } = await supabase.rpc('record_cooking', { p_recipe_id: recipeId, p_note: note?.trim() || null })
  if (error) throw friendlyError(error)
  const totals = data?.[0] ? cookingTotals(data[0]) : uncooked
  await setOfflineTotals(recipeId, totals).catch(() => {})
  return totals
}

// The signed-in cook's own history for a recipe: { count, lastCooked }.
export async function fetchMyCooking(recipeId, userId) {
  const { data, error, count } = await supabase.from('cooking_history')
    .select('cooked_at', { count: 'exact' })
    .eq('recipe_id', recipeId).eq('user_id', userId)
    .order('cooked_at', { ascending: false }).limit(1)
  if (error) throw error
  return { count: count ?? data.length, lastCooked: data[0]?.cooked_at || null }
}

// Shopping cart (install/supabase/migrations/*_shopping_cart.sql): the
// signed-in user's ingredient lines, oldest recipe first, in recipe order.
const cartColumns = 'id, recipeId:recipe_id, recipeTitle:recipe_title, scale, section, text, position, checked, addedAt:added_at'

function toCartItem(row) {
  return { ...row, scale: Number(row.scale) }
}

export async function fetchShoppingCart() {
  const rows = check(await supabase.from('shopping_cart_items').select(cartColumns).order('added_at').order('position').order('id'))
  return rows.map(toCartItem)
}

// Puts a recipe's lines ([{ text, section }], already scaled) in the cart,
// replacing that recipe's earlier lines. Returns the new items.
export async function addToShoppingCart(recipe, scale, items) {
  const { data, error } = await supabase.rpc('add_to_shopping_cart', {
    p_recipe_id: recipe.id, p_recipe_title: recipe.title, p_scale: scale, p_items: items,
  })
  if (error) throw cartError(error)
  return data.map((row) => toCartItem({
    id: row.id, recipeId: row.recipe_id, recipeTitle: row.recipe_title, scale: row.scale, section: row.section,
    text: row.text, position: row.position, checked: row.checked, addedAt: row.added_at,
  }))
}

export async function setCartItemChecked(id, checked) {
  const { error } = await supabase.from('shopping_cart_items').update({ checked }).eq('id', id)
  if (error) throw cartError(error)
}

// ids: the items to remove; omit to empty the whole cart.
export async function removeCartItems(ids) {
  let query = supabase.from('shopping_cart_items').delete()
  query = ids ? query.in('id', ids) : query.gte('id', 0)
  const { error } = await query
  if (error) throw cartError(error)
}

function cartError(error) {
  if (isNetworkError(error)) return Object.assign(new Error("You're offline. The cart will catch up when you're connected."), { offline: true })
  return error
}

// Ranked full-text search (install/supabase/migrations/*_search_recipes.sql).
export async function searchRecipes(query, limit = 50) {
  return withOfflineFallback(async (tune) => {
    const rows = check(await tune(supabase.rpc('search_recipes', { p_query: query, p_limit: limit })))
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category_id,
      subcategory: row.subcategory,
      sourcePage: row.source_page,
      match: row.match,
    }))
  }, async () => ((await getOfflineRecipes()) ? searchOffline(query, limit) : null))
}

// Sends a photo to the import-recipe Edge Function, which reads it with Gemini
// and returns { recipe, warnings }: a draft for the editor, not a saved recipe.
// choices ([{ id, name, subcategories }]): let Gemini pick each recipe's
// category from these; category is then only the fallback.
export async function readRecipePhoto({ image, mimeType, category, subcategories, choices }) {
  const { data, error } = await supabase.functions.invoke('import-recipe', {
    body: { image, mimeType, category, subcategories, ...(choices ? { choices } : {}) },
  })
  if (error) {
    const details = await error.context?.json?.().catch(() => null)
    throw new Error(details?.error || 'The photo could not be read. Try again in a moment.')
  }
  return data
}
