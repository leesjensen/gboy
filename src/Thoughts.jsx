// "Thoughts": a signed-in person's stars, tags and dated notes about a recipe,
// shown with the days they finished it in cooking mode
// (src/supabase.js thoughtTags, saveMyThoughts, addRecipeNote). ThoughtsFields
// is the one form used on the recipe page and when finishing in cooking mode;
// ThoughtsPage (#/thoughts) lists them all to review, edit or delete.
import { useEffect, useMemo, useState } from 'react'
import { AdminShell } from './Admin.jsx'
import { formatDate } from './cooked.js'
import { useOnlineStatus } from './offline.js'
import { addRecipeNote, deleteMyThoughts, deleteRecipeNote, fetchAllMyThoughts, fetchMyThoughts, noThoughts, saveMyThoughts, thoughtTags, updateRecipeNote } from './supabase.js'
import { Icon, StarInput, Stars } from './ui.jsx'

const tagLabel = Object.fromEntries(thoughtTags.map((tag) => [tag.id, tag.label]))
const positive = ['want-to-make', 'favorite', 'good-for-guests']
const fieldLabel = 'text-xs font-bold uppercase tracking-[0.14em] text-forest/50'
const textareaClass = 'w-full resize-y rounded-xl border border-forest/12 bg-white px-3.5 py-2.5 text-base text-forest outline-none placeholder:text-forest/35 focus:border-forest/40 disabled:opacity-60'
const smallButton = 'rounded-full px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50'

// "Never again" and the hopeful tags rule each other out.
export function toggleTag(tags, id) {
  if (tags.includes(id)) return tags.filter((tag) => tag !== id)
  const others = id === 'never-again' ? tags.filter((tag) => !positive.includes(tag)) : positive.includes(id) ? tags.filter((tag) => tag !== 'never-again') : tags
  return thoughtTags.map((tag) => tag.id).filter((tag) => tag === id || others.includes(tag))
}

export const sameThoughts = (a, b) => (a.stars ?? null) === (b.stars ?? null) && a.tags.join() === b.tags.join()

const saveError = (err) => (navigator.onLine === false ? 'You’re offline. Saving needs a connection.' : err.message || 'That couldn’t be saved. Try again in a moment.')

export function TagChips({ tags, className = '' }) {
  if (!tags.length) return null
  return (
    <span className={`flex flex-wrap gap-1.5 ${className}`}>
      {tags.map((tag) => (
        <span key={tag} className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tag === 'never-again' ? 'bg-coral-pale text-coral' : 'bg-sage-pale text-forest/75'}`}>{tagLabel[tag] || tag}</span>
      ))}
    </span>
  )
}

// One dated note, with Edit and Delete that save right away.
// onChanged(updatedNote) after an edit, onChanged(null) after a delete.
export function NoteItem({ note, onChanged }) {
  const [mode, setMode] = useState('view') // view | edit | confirm
  const [text, setText] = useState(note.note)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const edited = new Date(note.updatedAt) - new Date(note.createdAt) > 60_000

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(saveError(err))
    } finally {
      setBusy(false)
    }
  }
  const save = () => run(async () => {
    onChanged(await updateRecipeNote(note.id, text))
    setMode('view')
  })
  const remove = () => run(async () => {
    await deleteRecipeNote(note.id)
    onChanged(null)
  })

  return (
    <li className="rounded-xl bg-white/80 px-3.5 py-2.5 ring-1 ring-forest/8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-forest/50" title={edited ? `Edited ${formatDate(note.updatedAt)}` : undefined}>
          {formatDate(note.createdAt)}{edited && <span className="font-normal"> · edited</span>}
        </span>
        {mode === 'view' && (
          <span className="flex items-center gap-1">
            <button type="button" onClick={() => { setText(note.note); setMode('edit') }} className={`${smallButton} text-forest/55 hover:bg-cream hover:text-forest`}>Edit</button>
            <button type="button" onClick={() => setMode('confirm')} aria-label={`Delete the note from ${formatDate(note.createdAt)}`} className={`${smallButton} text-forest/55 hover:bg-coral-pale hover:text-coral`}>Delete</button>
          </span>
        )}
        {mode === 'confirm' && (
          <span className="flex items-center gap-1">
            <span className="text-xs text-forest/60">Delete this note?</span>
            <button type="button" onClick={remove} disabled={busy} className={`${smallButton} bg-coral text-white hover:bg-coral/90`}>{busy ? 'Deleting…' : 'Delete'}</button>
            <button type="button" onClick={() => setMode('view')} disabled={busy} className={`${smallButton} text-forest/55 hover:text-forest`}>Keep</button>
          </span>
        )}
      </div>
      {mode === 'edit' ? (
        <div className="mt-2">
          <textarea value={text} onChange={(event) => setText(event.target.value.slice(0, 2000))} rows={3} disabled={busy} aria-label="Edit note" className={textareaClass} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" onClick={() => setMode('view')} disabled={busy} className={`${smallButton} text-forest/55 hover:text-forest`}>Cancel</button>
            <button type="button" onClick={save} disabled={busy || !text.trim() || text.trim() === note.note} className={`${smallButton} bg-forest px-3.5 text-white hover:bg-forest-light`}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      ) : (
        <p className="mt-1 whitespace-pre-line text-sm leading-6 text-forest/75">{note.note}</p>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-coral">{error}</p>}
    </li>
  )
}

// A list of notes, newest first; the latest three until "Show all".
export function NoteList({ notes, onNotesChange }) {
  const [all, setAll] = useState(false)
  if (!notes.length) return null
  const shown = all ? notes : notes.slice(0, 3)
  const changed = (id, updated) => onNotesChange(updated ? notes.map((note) => (note.id === id ? updated : note)) : notes.filter((note) => note.id !== id))
  return (
    <div>
      <ul className="space-y-2">
        {shown.map((note) => <NoteItem key={note.id} note={note} onChanged={(updated) => changed(note.id, updated)} />)}
      </ul>
      {notes.length > 3 && (
        <button type="button" onClick={() => setAll((value) => !value)} className="mt-2 text-xs font-semibold text-forest/60 underline-offset-2 hover:text-forest hover:underline">
          {all ? 'Show fewer' : `Show all ${notes.length} notes`}
        </button>
      )}
    </div>
  )
}

// The days you finished a recipe in cooking mode: [{ day, count }], newest first.
export function cookingDays(cookings) {
  const days = []
  for (const at of cookings) {
    const day = new Date(at).toDateString()
    if (days.length && days[days.length - 1].day === day) days[days.length - 1].count += 1
    else days.push({ day, at, count: 1 })
  }
  return days
}

const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const times = (count) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`)

// "Made it 5 times" and the days, from the cooking history. `finishing`
// counts the cooking being saved now.
export function MadeIt({ cookings, finishing = false }) {
  const [all, setAll] = useState(false)
  const days = cookingDays(cookings)
  let summary
  if (finishing) summary = cookings.length ? <>This makes <strong className="font-semibold text-forest">{cookings.length + 1} times</strong>. Before today:</> : <>This is your <strong className="font-semibold text-forest">first time</strong> making it.</>
  else summary = cookings.length ? <>You’ve made it <strong className="font-semibold text-forest">{times(cookings.length)}</strong>{days.length > 1 ? ', on these days:' : ':'}</> : 'You haven’t finished it in cooking mode yet.'
  const shown = all ? days : days.slice(0, 6)
  return (
    <div>
      <p className={fieldLabel}>Made it</p>
      <p className="mt-1 text-sm text-forest/65">{summary}</p>
      {days.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {shown.map(({ day, at, count }) => (
            <li key={day} className="inline-flex items-center gap-1.5 rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold text-forest/70 ring-1 ring-forest/8">
              <Icon name="pot" className="size-3.5 text-coral" />
              {shortDate(at)}
              {count > 1 && <span className="font-normal text-forest/45">×{count}</span>}
            </li>
          ))}
          {days.length > 6 && (
            <li>
              <button type="button" onClick={() => setAll((value) => !value)} className="rounded-full px-2.5 py-1 text-xs font-semibold text-forest/55 underline-offset-2 hover:text-forest hover:underline">
                {all ? 'Fewer' : `+${days.length - 6} more`}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

// Stars, tags and notes: the same form on the recipe page and when finishing
// a cooking. `value` is { stars, tags }. Earlier notes edit and delete on
// their own; the new note is the parent's to save (`addAction` sits beside it).
export function ThoughtsFields({ value, onChange, disabled = false, cookings = [], finishing = false, notes, onNotesChange, newNote, onNewNote, addAction = null, autoFocusNote = false }) {
  return (
    <div className="space-y-4">
      <MadeIt cookings={cookings} finishing={finishing} />
      <div>
        <p className={fieldLabel}>Your rating</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <StarInput value={value.stars} onChange={(stars) => onChange({ ...value, stars: stars === value.stars ? null : stars })} disabled={disabled} />
          {value.stars != null && (
            <button type="button" onClick={() => onChange({ ...value, stars: null })} disabled={disabled} className="text-xs font-semibold text-forest/50 underline-offset-2 hover:text-coral hover:underline disabled:opacity-40">
              Clear rating
            </button>
          )}
        </div>
      </div>
      <div>
        <p className={fieldLabel} id="thought-tags-label">Tags</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-labelledby="thought-tags-label">
          {thoughtTags.map((tag) => {
            const on = value.tags.includes(tag.id)
            const tone = on ? (tag.id === 'never-again' ? 'bg-coral text-white ring-coral' : 'bg-forest text-white ring-forest') : 'bg-white text-forest/70 ring-forest/12 hover:ring-forest/30'
            return (
              <button key={tag.id} type="button" aria-pressed={on} disabled={disabled} onClick={() => onChange({ ...value, tags: toggleTag(value.tags, tag.id) })} className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1 transition disabled:opacity-50 ${tone}`}>
                {on && <Icon name="check" className="size-3.5" />}
                {tag.label}
              </button>
            )
          })}
        </div>
      </div>
      <div>
        <p className={fieldLabel}>Notes</p>
        <div className="mt-2 space-y-3">
          <label className="block">
            <span className="sr-only">Add a note</span>
            <textarea
              data-autofocus={autoFocusNote || undefined}
              value={newNote}
              onChange={(event) => onNewNote(event.target.value.slice(0, 2000))}
              disabled={disabled}
              rows={2}
              placeholder={notes.length ? 'Add another note…' : 'Add a note: doubled the garlic, baked 5 minutes longer…'}
              className={textareaClass}
            />
          </label>
          {addAction}
          <NoteList notes={notes} onNotesChange={onNotesChange} />
        </div>
      </div>
    </div>
  )
}

// Loads one recipe's { stars, tags, notes }: value undefined while loading.
export function useMyThoughts(recipeId, userId) {
  const online = useOnlineStatus()
  const [state, setState] = useState({ key: null, value: undefined, failed: false })
  const key = `${recipeId}:${userId || ''}`
  useEffect(() => {
    if (!userId || !online) return undefined
    let cancelled = false
    fetchMyThoughts(recipeId, userId)
      .then((value) => !cancelled && setState({ key, value, failed: false }))
      .catch(() => !cancelled && setState({ key, value: undefined, failed: true }))
    return () => {
      cancelled = true
    }
  }, [key, recipeId, userId, online])
  return state.key === key ? state : { value: undefined, failed: false }
}

// The recipe page's Thoughts card: stars and tags save as they're tapped, a
// new note with Add note.
export function RecipeThoughts({ recipe, userId, onRated, signInLink }) {
  const online = useOnlineStatus()
  const loaded = useMyThoughts(recipe.id, userId)
  const [loadedFor, setLoadedFor] = useState(null)
  const [value, setValue] = useState(noThoughts)
  const [notes, setNotes] = useState([])
  const [cookings, setCookings] = useState([])
  const [newNote, setNewNote] = useState('')
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')

  // Take the loaded thoughts once per recipe.
  if (loaded.value && loadedFor !== recipe.id) {
    setLoadedFor(recipe.id)
    setValue({ stars: loaded.value.stars, tags: loaded.value.tags })
    setNotes(loaded.value.notes)
    setCookings(loaded.value.cookings)
    setNewNote('')
    setStatus('idle')
    setError('')
  }
  const ready = loadedFor === recipe.id

  async function change(next) {
    const previous = value
    setValue(next)
    setStatus('saving')
    setError('')
    try {
      onRated(recipe.id, await saveMyThoughts(recipe.id, next))
      setStatus('saved')
    } catch (err) {
      setValue(previous)
      setStatus('idle')
      setError(saveError(err))
    }
  }

  async function addNote() {
    setStatus('adding')
    setError('')
    try {
      const note = await addRecipeNote(recipe.id, newNote)
      setNotes((current) => [note, ...current])
      setNewNote('')
      setStatus('added')
    } catch (err) {
      setStatus('idle')
      setError(saveError(err))
    }
  }

  let body
  if (!userId) body = signInLink
  else if (!online) body = <p className="text-sm text-forest/60">You’re offline. Your thoughts need a connection.</p>
  else if (loaded.failed && !ready) body = <p className="text-sm text-forest/60">Your thoughts couldn’t load. Try again in a moment.</p>
  else {
    const busy = !ready || status === 'saving' || status === 'adding'
    body = (
      <ThoughtsFields
        value={value}
        onChange={change}
        disabled={busy}
        cookings={cookings}
        notes={notes}
        onNotesChange={setNotes}
        newNote={newNote}
        onNewNote={(text) => {
          setNewNote(text)
          if (status === 'added' || status === 'saved') setStatus('idle')
        }}
        addAction={(
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-forest/55" role="status" aria-live="polite">
              {!ready && 'Loading your thoughts…'}
              {status === 'saving' && 'Saving…'}
              {status === 'saved' && 'Saved.'}
              {status === 'added' && 'Note added.'}
            </p>
            <button type="button" onClick={addNote} disabled={busy || !newNote.trim()} className="inline-flex items-center gap-2 rounded-full bg-forest px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:bg-forest">
              <Icon name="plus" className="size-4" /> {status === 'adding' ? 'Adding…' : 'Add note'}
            </button>
          </div>
        )}
      />
    )
  }

  return (
    <>
      {body}
      {error && <p role="alert" className="mt-3 rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest">{error}</p>}
    </>
  )
}

// #/thoughts: everything you've rated, tagged or noted, with filters.
export function ThoughtsPage({ userId, recipesById, onRated }) {
  const online = useOnlineStatus()
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [confirming, setConfirming] = useState(null)
  const [deleting, setDeleting] = useState(null)

  useEffect(() => {
    if (!online) return undefined
    let cancelled = false
    fetchAllMyThoughts(userId)
      .then((rows) => !cancelled && setItems(rows))
      .catch(() => !cancelled && setError('Your thoughts couldn’t load. Try again in a moment.'))
    return () => {
      cancelled = true
    }
  }, [userId, online])

  const filters = useMemo(() => {
    const list = items || []
    const option = (id, label, test) => ({ id, label, test, count: list.filter(test).length })
    return [
      option('all', 'All', () => true),
      option('rated', 'Rated', (item) => item.stars != null),
      ...thoughtTags.map((tag) => option(tag.id, tag.label, (item) => item.tags.includes(tag.id))),
      option('notes', 'With notes', (item) => item.notes.length > 0),
      option('made', 'Made it', (item) => item.cookings.length > 0),
    ].filter((entry) => entry.id === 'all' || entry.count > 0)
  }, [items])

  // A recipe drops off the list when its last note goes and nothing else is left.
  function notesChanged(recipeId, notes) {
    setItems((current) => current
      .map((item) => (item.recipeId === recipeId ? { ...item, notes } : item))
      .filter((item) => item.stars != null || item.tags.length || item.notes.length || item.cookings.length))
  }

  async function remove(item) {
    setDeleting(item.recipeId)
    setError('')
    try {
      onRated(item.recipeId, await deleteMyThoughts(item.recipeId, userId))
      // Its cooking history isn't part of it, so a cooked recipe stays listed.
      setItems((current) => current
        .map((other) => (other.recipeId === item.recipeId ? { ...other, stars: null, tags: [], notes: [] } : other))
        .filter((other) => other.recipeId !== item.recipeId || other.cookings.length))
    } catch (err) {
      setError(saveError(err))
    } finally {
      setDeleting(null)
      setConfirming(null)
    }
  }

  const active = filters.find((entry) => entry.id === filter) || filters[0]
  const shown = (items || []).filter(active.test)
  let content
  if (!online) content = <p className="text-sm text-forest/60">You’re offline. Your thoughts need a connection.</p>
  else if (!items && !error) content = <p className="text-sm text-forest/60">Loading your thoughts…</p>
  else if (items && !items.length) {
    content = <p className="rounded-[1.65rem] bg-white p-6 text-sm leading-6 text-forest/65 shadow-sm ring-1 ring-forest/8">Nothing here yet. Rate a recipe, tag it (like “Want to make”), or add a note in the Thoughts section of any recipe page.</p>
  } else if (items) {
    content = (
      <>
        <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Show">
          {filters.map((entry) => (
            <button key={entry.id} type="button" aria-pressed={active.id === entry.id} onClick={() => setFilter(entry.id)} className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ring-1 transition ${active.id === entry.id ? 'bg-forest text-white ring-forest' : 'bg-white text-forest/70 ring-forest/12 hover:ring-forest/30'}`}>
              {entry.label} <span className={active.id === entry.id ? 'text-white/65' : 'text-forest/40'}>{entry.count}</span>
            </button>
          ))}
        </div>
        <ul className="space-y-3">
          {shown.map((item) => {
            const title = recipesById[item.recipeId]?.title || item.recipeId
            return (
              <li key={item.recipeId} className="rounded-[1.35rem] bg-white p-5 shadow-sm ring-1 ring-forest/8">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`#/recipe/${item.recipeId}`} className="font-serif text-xl font-semibold text-forest underline-offset-4 hover:underline">{title}</a>
                    {(item.stars != null || item.tags.length > 0 || item.cookings.length > 0) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                        {item.stars != null && <Stars value={item.stars} className="size-4" />}
                        <TagChips tags={item.tags} />
                        {item.cookings.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs text-forest/55" title={cookingDays(item.cookings).map((entry) => shortDate(entry.at) + (entry.count > 1 ? ` ×${entry.count}` : '')).join(', ')}>
                            <Icon name="pot" className="size-3.5 text-coral" />
                            Made {times(item.cookings.length)} · last {shortDate(item.cookings[0])}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {confirming === item.recipeId ? (
                      <>
                        <button type="button" onClick={() => remove(item)} disabled={deleting === item.recipeId} className="rounded-full bg-coral px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-coral/90 disabled:opacity-60">
                          {deleting === item.recipeId ? 'Deleting…' : 'Delete all'}
                        </button>
                        <button type="button" onClick={() => setConfirming(null)} disabled={deleting === item.recipeId} className="rounded-full px-2 py-1.5 text-sm font-semibold text-forest/55 hover:text-forest">Keep</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setConfirming(item.recipeId)} aria-label={`Delete all your thoughts on ${title}`} title="Delete all" className="grid size-9 place-items-center rounded-full text-forest/45 ring-1 ring-forest/12 transition hover:text-coral hover:ring-coral/40">
                        <Icon name="trash" className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
                {confirming === item.recipeId && <p className="mt-3 text-xs text-forest/55">Deletes your rating, tags and every note for this recipe. It can’t be undone. Your cooking history stays.</p>}
                {item.notes.length > 0 && (
                  <div className="mt-3">
                    <NoteList notes={item.notes} onNotesChange={(notes) => notesChanged(item.recipeId, notes)} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </>
    )
  }

  return (
    <AdminShell crumb={<span className="text-forest">Your thoughts</span>} eyebrow="Your account" title="Your thoughts">
      <p className="-mt-4 mb-6 max-w-2xl text-sm leading-6 text-forest/65">Your ratings, tags and notes, private to you. Recipe totals only count the stars.</p>
      {error && <p role="alert" className="mb-4 rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest">{error}</p>}
      {content}
    </AdminShell>
  )
}
