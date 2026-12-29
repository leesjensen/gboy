import { useEffect, useMemo, useRef, useState } from 'react'
import { AdminShell, RecipeEditor, inputClass, labelClass, primaryButton, quietButton } from './Admin.jsx'
import { readRecipePhoto } from './supabase.js'
import { Icon } from './ui.jsx'

// Phone photos are often 4000px+ and several MB. 2000px keeps small print
// legible for Gemini while keeping uploads quick and calls cheap.
const MAX_SIDE = 2000
const JPEG_QUALITY = 0.85

async function prepareImage(file) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('That file could not be opened as a photo. Try a JPEG or PNG (on iPhone, a screenshot of the photo works).')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('The photo could not be read.'))
    reader.readAsDataURL(blob)
  })
  return { blob, base64: dataUrl.slice(dataUrl.indexOf(',') + 1), previewUrl: URL.createObjectURL(blob) }
}

// Typical Gemini read time. The bar eases toward 90% around this point and
// only fills once the draft has actually arrived.
const TYPICAL_SECONDS = 12

function useElapsedSeconds(startedAt, running) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [running])
  return Math.max(0, (now - startedAt) / 1000)
}

function ProgressStep({ state, label, detail }) {
  const marker = {
    done: <span className="grid size-6 place-items-center rounded-full bg-forest text-[0.7rem] font-bold text-white">✓</span>,
    active: <span className="grid size-6 place-items-center rounded-full bg-gold-pale ring-2 ring-gold"><span className="size-2 animate-pulse rounded-full bg-coral" /></span>,
    pending: <span className="size-6 rounded-full border-2 border-forest/15" />,
  }[state]
  return (
    <li className="flex items-center gap-3">
      {marker}
      <span className={`text-sm ${state === 'pending' ? 'text-forest/40' : 'font-semibold text-forest'}`}>{label}</span>
      {detail && <span className="ml-auto font-mono text-xs tabular-nums text-forest/50">{detail}</span>}
    </li>
  )
}

function ReadingProgress({ photo, startedAt, done, onCancel }) {
  const elapsed = useElapsedSeconds(startedAt, !done)
  const progress = done ? 100 : 90 * (1 - Math.exp(-elapsed / TYPICAL_SECONDS))
  const message = done
    ? 'Got it. Opening your draft…'
    : elapsed < 30
      ? 'Gemini is reading the print and handwriting. This usually takes 10–30 seconds.'
      : elapsed < 90
        ? 'Still reading. Handwritten or busy pages can take up to a minute.'
        : 'This is taking much longer than usual. You can keep waiting, or cancel and try a clearer photo.'
  return (
    <section aria-busy={!done} className="grid gap-6 rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-7 md:grid-cols-[14rem_minmax(0,1fr)] md:items-center">
      <div className={`relative overflow-hidden rounded-2xl bg-cream ring-1 ring-forest/8 ${done ? '' : 'photo-scan'}`}>
        <img src={photo.previewUrl} alt="The recipe being read" className={`max-h-80 w-full object-contain transition duration-500 ${done ? '' : 'opacity-90'}`} />
      </div>
      <div>
        <h2 className="font-serif text-2xl font-semibold text-forest">{done ? 'Recipe read' : 'Reading your recipe'}</h2>
        <ol className="mt-5 space-y-3.5">
          <ProgressStep state="done" label="Photo prepared" />
          <ProgressStep state={done ? 'done' : 'active'} label="Reading ingredients and directions" detail={`${Math.floor(elapsed)}s`} />
          <ProgressStep state={done ? 'active' : 'pending'} label="Opening your draft to review" />
        </ol>
        <div className="mt-6 h-2 overflow-hidden rounded-full bg-sage-pale" aria-hidden="true">
          <div className="h-full rounded-full bg-forest transition-[width] duration-500 ease-out" style={{ width: `${progress}%` }} />
        </div>
        <p className="mt-3 min-h-10 text-sm leading-5 text-forest/60" role="status" aria-live="polite">{message}</p>
        {!done && <button type="button" onClick={onCancel} className={`${quietButton} mt-3`}>Cancel</button>}
      </div>
    </section>
  )
}

function PhotoReview({ previewUrl, warnings, position, categoryName, onSkip, onStartOver }) {
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-[1.65rem] bg-white p-4 shadow-sm ring-1 ring-forest/8 sm:flex-row sm:p-5">
      <a href={previewUrl} target="_blank" rel="noreferrer" className="shrink-0" title="Open the photo full size">
        <img src={previewUrl} alt="The recipe photo" className="h-40 w-full rounded-xl object-cover sm:h-36 sm:w-28" />
      </a>
      <div className="min-w-0 flex-1 text-sm leading-6 text-forest/70">
        {position && <p className="mb-1 text-[0.66rem] font-bold uppercase tracking-[0.18em] text-coral">{position}</p>}
        <p className="font-semibold text-forest">Check the draft against the photo before saving.</p>
        <p>The text was read automatically, so look closely at amounts, temperatures, and times.</p>
        {categoryName && <p>Gemini put it in <strong className="font-semibold text-forest">{categoryName}</strong>. Change the category below if it belongs somewhere else.</p>}
        {warnings.length > 0 && (
          <ul className="mt-2 space-y-1 rounded-xl bg-gold-pale/70 px-3 py-2">
            {warnings.map((warning, index) => <li key={index}>⚠︎ {warning}</li>)}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
          {onSkip && <button type="button" onClick={onSkip} className="text-sm font-semibold text-forest/70 hover:text-forest">Skip this recipe</button>}
          <button type="button" onClick={onStartOver} className="text-sm font-semibold text-coral">Use a different photo</button>
        </div>
      </div>
    </div>
  )
}

const countOf = (recipe, type) => recipe.blocks.filter((block) => block.type === type).length
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

// When a photo holds several recipes (a magazine page often has two or
// three): choose which to import. All are selected to start.
function RecipePicker({ photo, recipes, warnings, categoryNames, onReview, onStartOver }) {
  const [selected, setSelected] = useState(() => recipes.map((_, index) => index))
  const toggle = (index) => setSelected((current) => (current.includes(index) ? current.filter((item) => item !== index) : [...current, index].sort((a, b) => a - b)))
  return (
    <AdminShell crumb={<span className="text-forest">Add from a photo</span>} eyebrow="Add to the collection" title={`${recipes.length} recipes in this photo`}>
      <div className="grid gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
        <a href={photo.previewUrl} target="_blank" rel="noreferrer" title="Open the photo full size" className="self-start overflow-hidden rounded-2xl bg-white ring-1 ring-forest/8">
          <img src={photo.previewUrl} alt="The recipe photo" className="max-h-96 w-full object-contain" />
        </a>
        <div>
          <p className="mb-4 text-sm leading-6 text-forest/65">Choose the ones to add. Each opens as its own draft to check and save, one after another.</p>
          {warnings.length > 0 && (
            <ul className="mb-4 space-y-1 rounded-xl bg-gold-pale/70 px-3 py-2 text-sm text-forest/70">
              {warnings.map((warning, index) => <li key={index}>⚠︎ {warning}</li>)}
            </ul>
          )}
          <ul className="space-y-3">
            {recipes.map((recipe, index) => {
              const on = selected.includes(index)
              const ingredients = recipe.blocks.filter((block) => block.type === 'ingredient')
              return (
                <li key={index}>
                  <button type="button" aria-pressed={on} onClick={() => toggle(index)} className={`flex w-full gap-3.5 rounded-2xl p-4 text-left ring-1 transition ${on ? 'bg-white shadow-sm ring-forest/25' : 'bg-white/50 ring-forest/8 hover:bg-white'}`}>
                    <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border-2 transition ${on ? 'border-forest bg-forest text-white' : 'border-forest/25 bg-white'}`}>
                      {on && <Icon name="check" className="size-3.5" />}
                    </span>
                    <span className="min-w-0">
                      <span className={`block font-serif text-lg font-semibold leading-snug ${on ? 'text-forest' : 'text-forest/50'}`}>{recipe.title || 'Untitled recipe'}</span>
                      {recipe.source && <span className="block text-sm italic text-forest/55">From {recipe.source}</span>}
                      {categoryNames && <span className="mt-1 block text-xs font-semibold text-coral">{[categoryNames[recipe.category] || recipe.category, recipe.subcategory].filter(Boolean).join(' · ')}</span>}
                      <span className="mt-1 block text-xs font-semibold text-forest/45">
                        {plural(ingredients.length, 'ingredient')} · {plural(countOf(recipe, 'step'), 'step')}
                        {recipe.warnings?.length > 0 && <span className="text-coral"> · {plural(recipe.warnings.length, 'thing')} to check</span>}
                      </span>
                      {ingredients.length > 0 && (
                        <span className="mt-1.5 line-clamp-2 block text-sm text-forest/55">
                          {ingredients.slice(0, 4).map((block) => block.text).join(' · ')}{ingredients.length > 4 ? ' …' : ''}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button type="button" disabled={!selected.length} onClick={() => onReview(selected)} className={primaryButton}>
              {selected.length > 1 ? `Review ${selected.length} recipes` : selected.length ? 'Review this recipe' : 'Choose a recipe'}
              <Icon name="arrow" className="size-4" />
            </button>
            <button type="button" onClick={() => setSelected(selected.length ? [] : recipes.map((_, index) => index))} className={quietButton}>
              {selected.length ? 'Clear all' : 'Select all'}
            </button>
            <button type="button" onClick={onStartOver} className="text-sm font-semibold text-coral">Use a different photo</button>
          </div>
        </div>
      </div>
    </AdminShell>
  )
}

// After working through several drafts: what was saved.
function ImportSummary({ saved, onAnother }) {
  return (
    <AdminShell crumb={<span className="text-forest">Add from a photo</span>} eyebrow="Add to the collection" title={saved.length === 1 ? 'Recipe added' : `${saved.length} recipes added`}>
      <ul className="space-y-2.5">
        {saved.map((recipe) => (
          <li key={recipe.id}>
            <a href={`#/recipe/${recipe.id}`} className="group flex items-center justify-between gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-forest/8 transition hover:ring-forest/25">
              <span className="flex items-center gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-forest text-white"><Icon name="check" className="size-4" /></span>
                <span className="font-serif text-lg font-semibold text-forest group-hover:text-coral">{recipe.title}</span>
              </span>
              <Icon name="arrow" className="size-4 shrink-0 text-forest/40 transition group-hover:translate-x-1 group-hover:text-coral" />
            </a>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={onAnother} className={primaryButton}><Icon name="camera" className="size-4" /> Add from another photo</button>
        <a href={`#/category/${saved[0].category}`} className={quietButton}>Go to {saved.length === 1 ? 'its' : 'the'} category</a>
      </div>
    </AdminShell>
  )
}

export function ImportPage({ defaultCategory, categories, summaries, onSaved, onDeleted, onChanged }) {
  // 'auto': Gemini picks each recipe's category.
  const [category, setCategory] = useState(defaultCategory || 'auto')
  const [photo, setPhoto] = useState(null)
  const [status, setStatus] = useState('idle')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  // The recipes chosen to review (indexes into result.recipes), the one being
  // reviewed (an index into queue), and those saved so far.
  const [queue, setQueue] = useState(null)
  const [position, setPosition] = useState(0)
  const [saved, setSaved] = useState([])
  const [startedAt, setStartedAt] = useState(0)
  // Each read gets a number, so a cancelled read's late answer is ignored.
  const readId = useRef(0)

  useEffect(() => () => photo && URL.revokeObjectURL(photo.previewUrl), [photo])

  const subcategories = useMemo(
    () => [...new Set(summaries.filter((item) => item.category === category).map((item) => item.subcategory).filter(Boolean))].sort(),
    [summaries, category],
  )

  async function choosePhoto(event) {
    const file = event.target.files?.[0]
    setError('')
    setPhoto(null)
    if (!file) return
    setStatus('preparing')
    try {
      setPhoto(await prepareImage(file))
      setStatus('idle')
    } catch (err) {
      setError(err.message)
      setStatus('idle')
    }
  }

  async function readPhoto(event) {
    event.preventDefault()
    const auto = category === 'auto'
    const chosen = auto ? categories[0] : categories.find((item) => item.id === category)
    if (!photo || !chosen) return
    const id = ++readId.current
    setStartedAt(Date.now())
    setStatus('reading')
    setError('')
    try {
      const draft = await readRecipePhoto({
        image: photo.base64,
        mimeType: 'image/jpeg',
        category: { id: chosen.id, name: chosen.name },
        subcategories: auto ? [] : subcategories,
        choices: auto ? categories.map((item) => ({
          id: item.id,
          name: item.name,
          subcategories: [...new Set(summaries.filter((summary) => summary.category === item.id).map((summary) => summary.subcategory).filter(Boolean))].sort(),
        })) : undefined,
      })
      if (id !== readId.current) return
      // Let the finished state register before the editor replaces it.
      setStatus('done')
      setTimeout(() => {
        if (id !== readId.current) return
        // Older versions of the function return one recipe.
        const recipes = draft.recipes?.length ? draft.recipes : [{ ...draft.recipe, warnings: draft.warnings || [] }]
        setResult({ recipes, warnings: draft.recipes?.length ? draft.warnings || [] : [], auto })
        setQueue(recipes.length === 1 ? [0] : null)
        setPosition(0)
        setSaved([])
        setStatus('idle')
      }, 700)
    } catch (err) {
      if (id !== readId.current) return
      setError(err.message)
      setStatus('idle')
    }
  }

  function cancelRead() {
    readId.current += 1
    setStatus('idle')
  }

  const categoryNames = Object.fromEntries(categories.map((item) => [item.id, item.name]))

  function startOver() {
    setResult(null)
    setQueue(null)
    setSaved([])
  }

  // Next draft, or the end: one recipe opens like any saved recipe; several
  // end on a summary.
  function advance(savedSoFar) {
    if (position + 1 < queue.length) {
      setPosition(position + 1)
      window.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    if (savedSoFar.length === 1 && queue.length === 1) return onSaved(savedSoFar[0])
    if (!savedSoFar.length) {
      // Everything skipped: back to choosing, or to a new photo.
      if (result.recipes.length > 1) setQueue(null)
      else startOver()
      return
    }
    onChanged?.()
    setQueue([])
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  function handleSaved(recipe) {
    const next = [...saved, recipe]
    setSaved(next)
    advance(next)
  }

  if (result && queue?.length === 0) return <ImportSummary saved={saved} onAnother={startOver} />

  if (result && !queue) {
    return <RecipePicker photo={photo} recipes={result.recipes} warnings={result.warnings} categoryNames={result.auto ? categoryNames : null} onReview={(chosen) => { setQueue(chosen); setPosition(0) }} onStartOver={startOver} />
  }

  if (result) {
    const index = queue[position]
    const recipe = result.recipes[index]
    // Saved drafts count as taken IDs for the ones still to come.
    const known = [...summaries, ...saved.filter((item) => !summaries.some((summary) => summary.id === item.id))]
    return (
      <RecipeEditor
        key={`draft-${index}`}
        draft={recipe}
        image={photo.blob}
        intro={
          <PhotoReview
            previewUrl={photo.previewUrl}
            warnings={[...result.warnings, ...(recipe.warnings || [])]}
            position={queue.length > 1 ? `Recipe ${position + 1} of ${queue.length}${saved.length ? ` · ${saved.length} saved` : ''}` : null}
            onSkip={queue.length > 1 ? () => advance(saved) : null}
            categoryName={result.auto ? categoryNames[recipe.category] || recipe.category : null}
            onStartOver={startOver}
          />
        }
        categories={categories}
        summaries={known}
        onSaved={handleSaved}
        onDeleted={onDeleted}
      />
    )
  }

  if (status === 'reading' || status === 'done') {
    return (
      <AdminShell crumb={<span className="text-forest">Add from a photo</span>} eyebrow="Add to the collection" title="Add a recipe from a photo">
        <ReadingProgress photo={photo} startedAt={startedAt} done={status === 'done'} onCancel={cancelRead} />
      </AdminShell>
    )
  }

  return (
    <AdminShell crumb={<span className="text-forest">Add from a photo</span>} eyebrow="Add to the collection" title="Add a recipe from a photo">
      <form onSubmit={readPhoto} className="space-y-6">
        <section className="grid gap-6 rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-7 md:grid-cols-[minmax(0,1fr)_14rem]">
          <div className="space-y-5">
            <p className="text-sm leading-6 text-forest/65">
              Take or choose a photo of a recipe card, cookbook page, or printout. The recipe is read from the photo and opened as a draft for you to check before it's saved. The photo is saved with the recipe, so you can always compare against the original.
            </p>
            <div>
              <label htmlFor="photo" className={labelClass}>Photo</label>
              <input id="photo" type="file" accept="image/*" onChange={choosePhoto} className="block w-full text-sm text-forest/70 file:mr-4 file:rounded-full file:border-0 file:bg-forest file:px-4 file:py-2.5 file:text-sm file:font-semibold file:text-white hover:file:bg-forest-light" />
              <p className="mt-1.5 text-xs text-forest/45">Fill the frame with the recipe, in good light, and keep the text sharp.</p>
            </div>
            <div>
              <label htmlFor="import-category" className={labelClass}>Category</label>
              <select id="import-category" required value={category} onChange={(event) => setCategory(event.target.value)} className={inputClass}>
                <option value="auto">Let Gemini choose</option>
                {categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid min-h-44 place-items-center overflow-hidden rounded-2xl bg-cream ring-1 ring-forest/8">
            {photo
              ? <img src={photo.previewUrl} alt="The chosen recipe" className="max-h-72 w-full object-contain" />
              : <span className="flex flex-col items-center gap-2 p-6 text-center text-xs text-forest/45"><Icon name="camera" className="size-8" />{status === 'preparing' ? 'Opening photo…' : 'Your photo will show here'}</span>}
          </div>
        </section>

        {error && <p role="alert" className="rounded-2xl bg-coral-pale px-4 py-3 text-sm text-forest">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={!photo || !category} className={primaryButton}>
            Read recipe
          </button>
          <a href="#/new" className={quietButton}>Type it in instead</a>
        </div>
      </form>
    </AdminShell>
  )
}
