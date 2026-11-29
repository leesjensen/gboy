// "When did I last cook this?" for the recipe page. Signed-in cooks' history
// comes from the cooking_history table (src/supabase.js); for everyone else
// (recorded there as anonymous) this device keeps { lastCooked, cookedCount }
// per recipe in localStorage. Finishing always updates the device copy too,
// so it can stand in when the history can't load (offline).
import { useEffect, useState } from 'react'
import { fetchMyCooking } from './supabase.js'

const localKey = (recipeId) => `gboy-cooked:${recipeId}`

export function readLocalCooked(recipeId) {
  try {
    const saved = JSON.parse(localStorage.getItem(localKey(recipeId)) || 'null')
    return saved?.cookedCount ? { count: saved.cookedCount, lastCooked: saved.lastCooked, notes: [] } : null
  } catch {
    return null
  }
}

export function noteLocalCooked(recipeId, when = new Date().toISOString()) {
  const count = (readLocalCooked(recipeId)?.count || 0) + 1
  localStorage.setItem(localKey(recipeId), JSON.stringify({ lastCooked: when, cookedCount: count }))
}

// { count, lastCooked, notes } or null while loading. count 0 = never cooked.
export function useMyCooking(recipeId, userId) {
  const [state, setState] = useState({ key: null, value: null })
  const key = `${recipeId}:${userId || ''}`
  useEffect(() => {
    const local = readLocalCooked(recipeId) || { count: 0, lastCooked: null, notes: [] }
    if (!userId) {
      setState({ key, value: local })
      return undefined
    }
    let cancelled = false
    fetchMyCooking(recipeId, userId)
      .then((value) => !cancelled && setState({ key, value }))
      .catch(() => !cancelled && setState({ key, value: local }))
    return () => {
      cancelled = true
    }
  }, [key, recipeId, userId])
  return state.key === key ? state.value : null
}

// "today", "yesterday", "3 days ago", "2 weeks ago", "5 months ago".
export function formatAgo(iso, now = Date.now()) {
  const then = new Date(iso)
  const startOfDay = (time) => new Date(new Date(time).toDateString()).getTime()
  const days = Math.round((startOfDay(now) - startOfDay(then)) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.round(days / 7)} weeks ago`
  if (days < 365) return `${Math.round(days / 30)} months ago`
  const years = Math.round(days / 365)
  return years === 1 ? 'a year ago' : `${years} years ago`
}

export function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
}
