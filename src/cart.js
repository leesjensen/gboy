// The signed-in user's shopping cart, shared by the header badge, the recipe
// page's "Add to cart" and the cart page (#/cart). The cart lives in Supabase
// (shopping_cart_items, src/supabase.js), so it follows the user between
// devices. This device keeps a copy per user in localStorage
// (gboy-cart:<userId>) so the cart opens without a connection, as it often
// must in a grocery store: checking items off works offline and is sent when
// the connection returns. Adding and removing recipes need a connection.
import { useSyncExternalStore } from 'react'
import { addToShoppingCart, fetchShoppingCart, removeCartItems, setCartItemChecked } from './supabase.js'

const listeners = new Set()
// status: 'signed-out' | 'loading' | 'ready' | 'error'
// pending: { [itemId]: checked } check-offs not yet saved to the server
// (saved quietly once the connection returns; the offline banner says enough).
let state = { userId: null, items: [], pending: {}, status: 'signed-out', error: '' }

const cacheKey = (userId) => `gboy-cart:${userId}`

function readCache(userId) {
  try {
    const saved = JSON.parse(localStorage.getItem(cacheKey(userId)) || 'null')
    return saved && Array.isArray(saved.items) ? { items: saved.items, pending: saved.pending || {} } : null
  } catch {
    return null
  }
}

function set(change) {
  state = { ...state, ...change }
  if (state.userId) {
    try {
      localStorage.setItem(cacheKey(state.userId), JSON.stringify({ items: state.items, pending: state.pending }))
    } catch {
      // Storage full or blocked: the cart still works while the page is open.
    }
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useShoppingCart() {
  return useSyncExternalStore(subscribe, () => state)
}

// Called by App whenever the signed-in user changes (null when signed out).
export async function loadCart(userId) {
  if (!userId) {
    // Signing out leaves nothing of the cart on a shared device.
    if (state.userId) localStorage.removeItem(cacheKey(state.userId))
    state = { userId: null, items: [], pending: {}, status: 'signed-out', error: '' }
    listeners.forEach((listener) => listener())
    return
  }
  const cached = state.userId === userId ? { items: state.items, pending: state.pending } : readCache(userId)
  state = { userId, items: cached?.items || [], pending: cached?.pending || {}, status: cached ? 'ready' : 'loading', error: '' }
  listeners.forEach((listener) => listener())
  await refreshCart()
}

export async function refreshCart() {
  const { userId } = state
  if (!userId) return
  try {
    const items = await fetchShoppingCart()
    if (state.userId !== userId) return
    // Check-offs made offline win over what the server last heard.
    const pending = Object.fromEntries(Object.entries(state.pending).filter(([id]) => items.some((item) => String(item.id) === id)))
    set({ items: items.map((item) => (String(item.id) in pending ? { ...item, checked: pending[item.id] } : item)), pending, status: 'ready', error: '' })
    flushPending()
  } catch {
    if (state.userId === userId) set({ status: state.items.length || state.status === 'ready' ? 'ready' : 'error' })
  }
}

let flushing = false
async function flushPending() {
  if (flushing || !state.userId) return
  flushing = true
  try {
    // Loops until nothing is left, since items can be tapped while saving.
    for (let entry = Object.entries(state.pending)[0]; entry; entry = Object.entries(state.pending)[0]) {
      const [id, checked] = entry
      try {
        await setCartItemChecked(Number(id), checked)
      } catch (error) {
        if (error.offline) return // Try again when the connection returns.
        // Anything else (say, removed on another device) won't succeed later.
      }
      if (state.pending[id] === checked) {
        const { [id]: _saved, ...rest } = state.pending
        set({ pending: rest })
      }
    }
  } finally {
    flushing = false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => refreshCart())
}

export function toggleCartItem(id) {
  const item = state.items.find((entry) => entry.id === id)
  if (!item) return
  const checked = !item.checked
  set({ items: state.items.map((entry) => (entry.id === id ? { ...entry, checked } : entry)), pending: { ...state.pending, [id]: checked } })
  flushPending()
}

export async function addRecipeToCart(recipe, scale, lines) {
  const added = await addToShoppingCart(recipe, scale, lines)
  const others = state.items.filter((item) => item.recipeId !== recipe.id)
  set({ items: [...others, ...added], status: 'ready', error: '' })
  return added
}

// Removes items (by id), or everything when ids is omitted. The cart updates
// at once and is put back if the server can't be reached.
export async function removeFromCart(ids) {
  const before = state.items
  const gone = new Set(ids || before.map((item) => item.id))
  const pending = Object.fromEntries(Object.entries(state.pending).filter(([id]) => !gone.has(Number(id))))
  set({ items: before.filter((item) => !gone.has(item.id)), pending, error: '' })
  try {
    await removeCartItems(ids)
  } catch (error) {
    set({ items: before, error: error.offline ? 'You’re offline. Removing items needs a connection.' : error.message || 'That didn’t save. Try again.' })
  }
}

// The cart in recipe groups: [{ key, recipeId, recipeTitle, scale, items }],
// in the order the recipes were added.
export function cartGroups(items) {
  const groups = new Map()
  for (const item of items) {
    const key = item.recipeId || `gone:${item.recipeTitle}`
    if (!groups.has(key)) groups.set(key, { key, recipeId: item.recipeId, recipeTitle: item.recipeTitle, scale: item.scale, items: [] })
    groups.get(key).items.push(item)
  }
  return [...groups.values()]
}
