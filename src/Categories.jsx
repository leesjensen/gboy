import { useEffect, useMemo, useState } from 'react'
import { AdminShell, inputClass, labelClass, primaryButton, quietButton, slugify } from './Admin.jsx'
import { createCategory, createSubcategory, deleteCategory, deleteSubcategory, renameSubcategory, reorderCategories, reorderSubcategories, updateCategory } from './supabase.js'
import { Icon } from './ui.jsx'

// Glyphs that render as text (not emoji) in the serif font, including the
// ones the original categories use.
const iconChoices = ['✳', '⌁', '✦', '⌂', '☀', '♡', '◌', '❋', '◉', '✿', '◒', '❄', '✧', '❀', '✶', '◆', '✺', '❖', '✹', '◈', '⁂', '※', '♧', '☼']
// Colors from src/index.css (.tint-*), in color-wheel order.
const tints = [
  { id: 'coral', label: 'Coral' },
  { id: 'peach', label: 'Peach' },
  { id: 'gold', label: 'Gold' },
  { id: 'lemon', label: 'Lemon' },
  { id: 'sage', label: 'Sage' },
  { id: 'mint', label: 'Mint' },
  { id: 'blue', label: 'Sea glass' },
  { id: 'sky', label: 'Sky' },
  { id: 'lavender', label: 'Lavender' },
  { id: 'rose', label: 'Rose' },
  { id: 'sand', label: 'Sand' },
  { id: 'slate', label: 'Slate' },
]
const descriptionLimit = 200
const validId = (id) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)

function ErrorNote({ message }) {
  if (!message) return null
  return <p role="alert" className="rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest">{message}</p>
}

// The home page tile, as it will look.
function TilePreview({ category }) {
  return (
    <div className={`category-card tint-${category.tint} relative flex min-h-40 flex-col justify-between overflow-hidden rounded-[1.65rem] p-5`}>
      <div className="absolute -right-6 -top-10 size-36 rounded-full border border-current/10 opacity-70" />
      <div className="flex items-start justify-between">
        <span className="grid size-11 place-items-center rounded-2xl bg-white/70 font-serif text-2xl text-forest shadow-sm">{category.icon || '✦'}</span>
        <span className="rounded-full bg-white/60 px-3 py-1 text-xs font-semibold text-forest/65">
          {category.count ?? 0} {category.count === 1 ? 'recipe' : 'recipes'}
        </span>
      </div>
      <div className="relative z-10 mt-6">
        <h3 className="font-serif text-xl font-semibold text-forest">{category.name || 'Category name'}</h3>
        <p className="mt-1 max-w-[16rem] text-xs leading-5 text-forest/65">{category.description || 'A short description for the home page.'}</p>
      </div>
    </div>
  )
}

// `onDelete`, when given, adds a delete option (only for empty categories).
function CategoryForm({ initial, isNew, takenIds, onSave, onCancel, onDelete, showHeading = true }) {
  const [form, setForm] = useState(initial)
  const [idEdited, setIdEdited] = useState(false)
  const [customIcon, setCustomIcon] = useState(!iconChoices.includes(initial.icon))
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }))

  function changeName(name) {
    setForm((current) => ({ ...current, name, id: isNew && !idEdited ? slugify(name) : current.id }))
  }

  const idProblem = isNew && (!validId(form.id)
    ? 'Use lowercase letters, numbers and single hyphens, like slow-cooker.'
    : takenIds.includes(form.id) ? 'Another category already uses this ID.' : '')

  async function remove() {
    setStatus('deleting')
    setError('')
    try {
      await onDelete()
    } catch (err) {
      setStatus('idle')
      setError(err.message || 'The category could not be deleted.')
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (idProblem) return
    setStatus('saving')
    setError('')
    try {
      await onSave(form)
    } catch (err) {
      setStatus('idle')
      setError(err.message || 'The category could not be saved.')
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-6 rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-7 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-5">
        {showHeading && <h2 className="font-serif text-2xl font-semibold text-forest">{isNew ? 'Add a category' : `Edit ${initial.name}`}</h2>}
        <div>
          <label htmlFor="category-name" className={labelClass}>Name</label>
          <input id="category-name" required maxLength={60} value={form.name} onChange={(event) => changeName(event.target.value)} className={inputClass} placeholder="Slow cooker" />
        </div>
        <div>
          <label htmlFor="category-id" className={labelClass}>ID</label>
          {isNew ? (
            <>
              <input id="category-id" required value={form.id} onChange={(event) => { setIdEdited(true); set('id', event.target.value.toLowerCase()) }} className={`${inputClass} font-mono`} placeholder="slow-cooker" aria-describedby="category-id-help" />
              <p id="category-id-help" className={`mt-1.5 text-xs ${idProblem && form.id ? 'text-coral' : 'text-forest/45'}`}>
                {idProblem && form.id ? idProblem : `Used in links (#/category/${form.id || 'slow-cooker'}). It can't be changed later.`}
              </p>
            </>
          ) : (
            <p className="font-mono text-sm text-forest/60">{form.id} <span className="font-sans text-xs text-forest/40">· used in links, so it stays the same</span></p>
          )}
        </div>
        <fieldset>
          <legend className={labelClass}>Icon</legend>
          <div className="flex flex-wrap gap-1.5">
            {iconChoices.map((glyph) => (
              <button
                key={glyph}
                type="button"
                aria-label={`Icon ${glyph}`}
                aria-pressed={!customIcon && form.icon === glyph}
                onClick={() => { setCustomIcon(false); set('icon', glyph) }}
                className={`grid size-10 place-items-center rounded-xl font-serif text-xl text-forest transition ${!customIcon && form.icon === glyph ? 'bg-forest text-white' : 'bg-cream hover:bg-sage-pale'}`}
              >
                {glyph}
              </button>
            ))}
            <button type="button" aria-pressed={customIcon} onClick={() => setCustomIcon(true)} className={`rounded-xl px-3 text-xs font-semibold transition ${customIcon ? 'bg-forest text-white' : 'bg-cream text-forest/70 hover:bg-sage-pale'}`}>
              Other…
            </button>
          </div>
          {customIcon && (
            <input aria-label="Custom icon" required maxLength={4} value={form.icon} onChange={(event) => set('icon', event.target.value)} className={`${inputClass} mt-2 w-24 text-center font-serif text-xl`} placeholder="✦" />
          )}
        </fieldset>
        <fieldset>
          <legend className={labelClass}>Color</legend>
          <div className="flex flex-wrap gap-2">
            {tints.map((tint) => (
              <button
                key={tint.id}
                type="button"
                aria-pressed={form.tint === tint.id}
                onClick={() => set('tint', tint.id)}
                className={`category-pill tint-${tint.id} flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-semibold text-forest ring-2 transition ${form.tint === tint.id ? 'ring-forest' : 'ring-transparent hover:ring-forest/20'}`}
              >
                {tint.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="category-description" className={labelClass}>Description</label>
          <textarea id="category-description" rows={2} maxLength={descriptionLimit} value={form.description} onChange={(event) => set('description', event.target.value)} className={inputClass} placeholder="A short line for the home page tile." />
          <p className="mt-1 text-right text-xs text-forest/40">{form.description.length}/{descriptionLimit}</p>
        </div>
        <ErrorNote message={error} />
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={status === 'saving' || Boolean(idProblem)} className={primaryButton}>
            {status === 'saving' ? 'Saving…' : isNew ? 'Add category' : 'Save changes'}
          </button>
          <button type="button" onClick={onCancel} disabled={status === 'saving' || status === 'deleting'} className={quietButton}>Cancel</button>
        </div>
        {onDelete && (
          <div className="border-t border-forest/10 pt-5">
            {initial.count > 0 ? (
              <p className="text-xs leading-5 text-forest/50">To delete this category, first move or delete its {initial.count} {initial.count === 1 ? 'recipe' : 'recipes'}.</p>
            ) : confirmDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-forest/70">Delete {initial.name} for good?</span>
                <button type="button" onClick={remove} disabled={status === 'deleting'} className={`${quietButton} text-coral`}>{status === 'deleting' ? 'Deleting…' : 'Delete category'}</button>
                <button type="button" onClick={() => setConfirmDelete(false)} disabled={status === 'deleting'} className={quietButton}>Keep it</button>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmDelete(true)} disabled={status === 'saving'} className={`${quietButton} text-coral`}>
                <Icon name="trash" className="size-4" /> Delete category
              </button>
            )}
          </div>
        )}
      </div>
      <div>
        <p className={labelClass}>Preview</p>
        <TilePreview category={form} />
      </div>
    </form>
  )
}

function CategoryRow({ category, index, total, busy, onMove, onEdit, onDelete }) {
  const [confirming, setConfirming] = useState(false)
  const inUse = category.count > 0
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-forest/8 sm:flex-nowrap">
      <div className="flex flex-col gap-1">
        <button type="button" aria-label={`Move ${category.name} up`} onClick={() => onMove(index, -1)} disabled={busy || index === 0} className="grid size-7 place-items-center rounded-full text-forest/60 transition hover:bg-cream hover:text-forest disabled:opacity-25">
          <Icon name="up" className="size-4" />
        </button>
        <button type="button" aria-label={`Move ${category.name} down`} onClick={() => onMove(index, 1)} disabled={busy || index === total - 1} className="grid size-7 place-items-center rounded-full text-forest/60 transition hover:bg-cream hover:text-forest disabled:opacity-25">
          <Icon name="down" className="size-4" />
        </button>
      </div>
      <span className={`category-pill tint-${category.tint} grid size-12 shrink-0 place-items-center rounded-2xl font-serif text-2xl text-forest`}>{category.icon}</span>
      <div className="min-w-0 flex-1">
        <p className="font-serif text-lg font-semibold text-forest">
          <a href={`#/category/${category.id}`} className="hover:text-coral">{category.name}</a>
          <span className="ml-2 font-sans text-xs font-normal text-forest/45">{category.count} {category.count === 1 ? 'recipe' : 'recipes'}</span>
        </p>
        <p className="truncate text-xs text-forest/55">{category.description || 'No description yet.'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-xs text-forest/65">Delete {category.name}?</span>
            <button type="button" onClick={() => onDelete(category)} disabled={busy} className={`${quietButton} text-coral`}>Delete</button>
            <button type="button" onClick={() => setConfirming(false)} className={quietButton}>Keep</button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => onEdit(category.id)} disabled={busy} className={quietButton}><Icon name="edit" className="size-4" /> Edit</button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={busy || inUse}
              title={inUse ? 'Move or delete its recipes first.' : undefined}
              aria-label={`Delete ${category.name}`}
              className="grid size-10 place-items-center rounded-full text-forest/55 ring-1 ring-forest/12 transition hover:bg-coral-pale hover:text-forest disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Icon name="trash" className="size-4" />
            </button>
          </>
        )}
      </div>
    </li>
  )
}

const recipeCount = (count) => `${count} ${count === 1 ? 'recipe' : 'recipes'}`
const roundButton = 'grid size-7 place-items-center rounded-full text-forest/60 transition hover:bg-cream hover:text-forest disabled:opacity-25'

// One subcategory: rename in place, move up or down, or delete (moving its
// recipes to another subcategory first, which merges the two).
function SubcategoryRow({ item, index, others, busy, run, onMove }) {
  const [mode, setMode] = useState('view')
  const [name, setName] = useState(item.name)
  const [moveTo, setMoveTo] = useState('')
  useEffect(() => setName(item.name), [item.name])

  async function rename(event) {
    event.preventDefault()
    if (name.trim() === item.name) return setMode('view')
    if (await run(() => renameSubcategory(item.id, name), `Renamed ${item.name} to ${name.trim()}${item.count ? ` on ${recipeCount(item.count)}` : ''}.`)) setMode('view')
  }

  async function remove() {
    const target = others.find((other) => String(other.id) === moveTo)
    const message = !item.count ? `Deleted ${item.name}.`
      : target ? `Moved ${recipeCount(item.count)} to ${target.name} and deleted ${item.name}.`
        : `Deleted ${item.name}; its ${recipeCount(item.count)} now have no subcategory.`
    await run(() => deleteSubcategory(item.id, target ? target.id : null), message)
  }

  return (
    <li className="rounded-2xl bg-cream/60 p-3 ring-1 ring-forest/8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-0.5">
          <button type="button" aria-label={`Move ${item.name} up`} onClick={() => onMove(index, -1)} disabled={busy || index === 0} className={roundButton}><Icon name="up" className="size-4" /></button>
          <button type="button" aria-label={`Move ${item.name} down`} onClick={() => onMove(index, 1)} disabled={busy || index === others.length} className={roundButton}><Icon name="down" className="size-4" /></button>
        </div>
        {mode === 'rename' ? (
          <form onSubmit={rename} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <input aria-label={`New name for ${item.name}`} autoFocus required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} className={`${inputClass} min-w-40 flex-1 py-2`} />
            <button type="submit" disabled={busy || !name.trim()} className={quietButton}>Save</button>
            <button type="button" onClick={() => { setName(item.name); setMode('view') }} disabled={busy} className={quietButton}>Cancel</button>
          </form>
        ) : (
          <>
            <p className="min-w-0 flex-1 font-semibold text-forest">
              {item.name} <span className="ml-1 text-xs font-normal text-forest/45">{recipeCount(item.count)}</span>
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setMode('rename')} disabled={busy} className={quietButton}><Icon name="edit" className="size-4" /> Rename</button>
              <button type="button" aria-label={`Delete ${item.name}`} onClick={() => setMode(mode === 'delete' ? 'view' : 'delete')} disabled={busy} className="grid size-10 place-items-center rounded-full text-forest/55 ring-1 ring-forest/12 transition hover:bg-coral-pale hover:text-forest disabled:opacity-35">
                <Icon name="trash" className="size-4" />
              </button>
            </div>
          </>
        )}
      </div>
      {mode === 'delete' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-forest/10 pt-3 text-sm text-forest/70">
          {item.count > 0 ? (
            <label className="flex flex-wrap items-center gap-2">
              Move its {recipeCount(item.count)} to
              <select value={moveTo} onChange={(event) => setMoveTo(event.target.value)} className={`${inputClass} w-auto py-2`}>
                <option value="">No subcategory</option>
                {others.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
              </select>
            </label>
          ) : <span>Delete {item.name}?</span>}
          <button type="button" onClick={remove} disabled={busy} className={`${quietButton} text-coral`}>Delete {item.name}</button>
          <button type="button" onClick={() => setMode('view')} disabled={busy} className={quietButton}>Keep it</button>
        </div>
      )}
    </li>
  )
}

// The category's subcategories, in the order its page shows them. Each change
// saves right away.
function SubcategoryManager({ category, onChanged }) {
  const [order, setOrder] = useState(category.subcategories || [])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => setOrder(category.subcategories || []), [category.subcategories])

  const counts = useMemo(() => {
    const result = {}
    for (const recipe of category.recipes || []) result[recipe.subcategory || ''] = (result[recipe.subcategory || ''] || 0) + 1
    return result
  }, [category.recipes])
  const items = order.map((item) => ({ ...item, count: counts[item.name] || 0 }))

  async function run(work, message) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
      await onChanged()
      setNotice(message)
      return true
    } catch (err) {
      setError(err.message || 'That change could not be saved.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function move(index, step) {
    const next = [...order]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    setOrder(next)
    if (!(await run(() => reorderSubcategories(category.id, next.map((item) => item.id)), 'Order saved.'))) setOrder(category.subcategories || [])
  }

  async function add(event) {
    event.preventDefault()
    const position = order.length ? Math.max(...order.map((item) => item.position)) + 1 : 0
    if (await run(() => createSubcategory(category.id, name, position), `Added ${name.trim()}.`)) setName('')
  }

  return (
    <section className="mt-6 rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-7">
      <h2 className="font-serif text-2xl font-semibold text-forest">Subcategories</h2>
      <p className="mt-1 max-w-2xl text-sm leading-6 text-forest/60">
        They divide {category.name} on its page, in this order, and each recipe can be in one. Renaming one renames it on its recipes; to combine two, delete one and move its recipes to the other.
      </p>
      <div className="mt-5 space-y-3">
        <ErrorNote message={error} />
        {notice && <p role="status" className="rounded-2xl bg-sage-pale px-4 py-3 text-sm text-forest">{notice}</p>}
        {items.length ? (
          <ul className="space-y-2">
            {items.map((item, index) => (
              <SubcategoryRow key={item.id} item={item} index={index} others={items.filter((other) => other.id !== item.id)} busy={busy} run={run} onMove={move} />
            ))}
          </ul>
        ) : <p className="text-sm text-forest/50">{category.name} has no subcategories yet.</p>}
        {counts[''] > 0 && items.length > 0 && <p className="text-xs text-forest/45">{recipeCount(counts[''])} {counts[''] === 1 ? 'has' : 'have'} no subcategory.</p>}
        <form onSubmit={add} className="flex flex-wrap gap-2 pt-1">
          <label htmlFor="new-subcategory" className="sr-only">New subcategory</label>
          <input id="new-subcategory" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="New subcategory, like Cookies" className={`${inputClass} min-w-48 flex-1`} />
          <button type="submit" disabled={busy || !name.trim()} className={primaryButton}><Icon name="plus" className="size-4" /> Add</button>
        </form>
      </div>
    </section>
  )
}

const blankCategory = { id: '', name: '', icon: '✦', tint: 'sage', description: '', count: 0 }

// Edit mode for #/categories: add, edit, reorder and delete categories.
// `categories` carry counts; `onChanged` reloads the collection.
export function CategoriesPage({ categories, onChanged }) {
  const [order, setOrder] = useState(categories)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => setOrder(categories), [categories])
  const takenIds = useMemo(() => categories.map((item) => item.id), [categories])

  async function run(work, message) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await work()
      await onChanged()
      setNotice(message)
      return true
    } catch (err) {
      setError(err.message || 'That change could not be saved.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function move(index, step) {
    const next = [...order]
    ;[next[index], next[index + step]] = [next[index + step], next[index]]
    setOrder(next)
    const saved = await run(() => reorderCategories(next.map((item) => item.id)), 'Order saved.')
    if (!saved) setOrder(categories)
  }

  async function save(form) {
    if (editing === 'new') {
      await createCategory({ ...form, sortOrder: categories.length ? Math.max(...categories.map((item) => item.sortOrder ?? 0)) + 1 : 0 })
      await onChanged()
      setNotice(`Added ${form.name.trim()}.`)
    } else {
      await updateCategory(form)
      await onChanged()
      setNotice(`Saved ${form.name.trim()}.`)
    }
    setEditing(null)
  }

  const editingCategory = editing === 'new' ? blankCategory : order.find((item) => item.id === editing)

  return (
    <AdminShell crumb={<><a href="#/categories" className="transition hover:text-forest">Categories</a><span>/</span><span className="text-forest">Edit</span></>} eyebrow="Admin" title="Edit categories">
      <div className="-mt-4 mb-6 flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl text-sm leading-6 text-forest/65">
          Categories organize the collection and appear on the home page in this order. A category can be deleted only when it has no recipes.
        </p>
        <a href="#/categories" className={quietButton}>Done</a>
      </div>
      {editingCategory ? (
        <CategoryForm
          key={editing}
          initial={editingCategory}
          isNew={editing === 'new'}
          takenIds={takenIds}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <button type="button" onClick={() => { setNotice(''); setEditing('new') }} className={primaryButton}>
          <Icon name="plus" className="size-4" /> Add a category
        </button>
      )}
      <div className="mt-6 space-y-3">
        <ErrorNote message={error} />
        {notice && <p role="status" className="rounded-2xl bg-sage-pale px-4 py-3 text-sm text-forest">{notice}</p>}
        <ul className="space-y-2.5">
          {order.map((category, index) => (
            <CategoryRow
              key={category.id}
              category={category}
              index={index}
              total={order.length}
              busy={busy || Boolean(editing)}
              onMove={move}
              onEdit={(id) => { setNotice(''); setEditing(id) }}
              onDelete={(item) => run(() => deleteCategory(item.id), `Deleted ${item.name}.`)}
            />
          ))}
        </ul>
      </div>
    </AdminShell>
  )
}

// #/category/:id/edit: one category's form, like the recipe editor. Saving or
// cancelling returns to the category page; deleting goes to #/categories.
export function CategoryEditPage({ category, onChanged }) {
  const back = `#/category/${category.id}`

  async function save(form) {
    await updateCategory(form)
    await onChanged()
    window.location.hash = back
  }

  async function remove() {
    await deleteCategory(category.id)
    await onChanged()
    window.location.hash = '#/categories'
  }

  return (
    <AdminShell
      crumb={<><a href={back} className="transition hover:text-forest">{category.name}</a><span>/</span><span className="text-forest">Edit</span></>}
      eyebrow="Edit category"
      title={category.name}
    >
      <CategoryForm initial={category} isNew={false} takenIds={[]} onSave={save} onCancel={() => (window.location.hash = back)} onDelete={remove} showHeading={false} />
      <SubcategoryManager category={category} onChanged={onChanged} />
    </AdminShell>
  )
}
