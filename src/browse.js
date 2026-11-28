// Remembers the list of recipes the person was last browsing (a category page
// with its sort and filter, or search results), so a recipe page can offer
// previous/next within it. Kept for this tab only.
const browseKey = 'gboy-browse'

export function rememberBrowse(ids, label) {
  try {
    sessionStorage.setItem(browseKey, JSON.stringify({ ids, label }))
  } catch {
    // Storage can be full or blocked; previous/next falls back to the category.
  }
}

export function recallBrowse() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(browseKey) || 'null')
    return Array.isArray(saved?.ids) ? saved : null
  } catch {
    return null
  }
}
