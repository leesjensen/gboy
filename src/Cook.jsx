import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { findDurations, formatClock, ingredientsForSteps, recipeColumns, scaleIngredient } from './cooking.js'
import {
  addMinute, checkFinished, notificationState, pauseTimer, remainingSeconds, removeTimer, requestNotifications,
  resumeTimer, startTimer, stopAlarm, useTimers,
} from './timers.js'
import { isHighQuality, useSpeech, voiceDownloadTip, voiceLabel, voiceScore } from './speech.js'
import { useVoiceCommands } from './voiceCommands.js'
import { Icon } from './ui.jsx'

const scales = [
  { value: 0.5, label: '½×' },
  { value: 1, label: '1×' },
  { value: 1.5, label: '1½×' },
  { value: 2, label: '2×' },
  { value: 3, label: '3×' },
]

// Progress for one recipe, kept on this device: checked ingredients and
// steps, the current step, the serving scale, and the steps view.
function useCookingProgress(recipeId) {
  const key = `gboy-cooking:${recipeId}`
  const blank = { ingredients: [], steps: [], current: 0, scale: 1, view: 'all' }
  const [progress, setProgress] = useState(() => {
    try {
      return { ...blank, ...JSON.parse(localStorage.getItem(key) || '{}') }
    } catch {
      return blank
    }
  })
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(progress))
  }, [key, progress])
  const set = (change) => setProgress((current) => ({ ...current, ...change(current) }))
  const reset = () => setProgress((current) => ({ ...blank, scale: current.scale, view: current.view }))
  return [progress, set, reset]
}

// Keeps the screen awake while mounted. The browser drops the lock whenever
// the app leaves the screen, so it's requested again on return.
// Returns 'on', 'off' (asked but refused/lost), or 'unsupported'.
function useWakeLock() {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const [state, setState] = useState(supported ? 'off' : 'unsupported')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!supported) return undefined
    let sentinel = null
    let active = true
    async function acquire() {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return
      try {
        sentinel = await navigator.wakeLock.request('screen')
        if (!active) {
          sentinel.release()
          return
        }
        setState('on')
        sentinel.addEventListener('release', () => active && setState('off'))
      } catch {
        if (active) setState('off')
      }
    }
    acquire()
    const onVisible = () => document.visibilityState === 'visible' && acquire()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
      sentinel?.release().catch(() => {})
    }
  }, [supported, attempt])
  return { state, retry: () => setAttempt((count) => count + 1) }
}

// A header button with a dropdown panel. The panel is rendered on <body> (the
// blurred header would trap a fixed panel) and kept inside the screen,
// wherever the button wraps to. children may be a function given close().
function HeaderMenu({ icon, label, width = 352, children }) {
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState(null)
  const menu = useRef(null)
  const button = useRef(null)
  const popup = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (event) => !menu.current?.contains(event.target) && !popup.current?.contains(event.target) && setOpen(false)
    const escape = (event) => event.key === 'Escape' && setOpen(false)
    const position = () => {
      const rect = button.current.getBoundingClientRect()
      const margin = 12
      const size = Math.min(width, window.innerWidth - margin * 2)
      const left = Math.min(Math.max(rect.right - size, margin), window.innerWidth - size - margin)
      const top = rect.bottom + 8
      setPlace({ top, left, width: size, maxHeight: Math.max(200, window.innerHeight - top - margin) })
    }
    position()
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, width])
  return (
    <div ref={menu} className="relative">
      <button ref={button} type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-forest/70 ring-1 ring-forest/15 transition hover:bg-white">
        <Icon name={icon} className="size-4" /> {label}
      </button>
      {open && place && createPortal(
        <div ref={popup} style={place} className="fixed z-40 flex flex-col overflow-y-auto rounded-2xl bg-white p-3 shadow-xl ring-1 ring-forest/10">
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>,
        document.body,
      )}
    </div>
  )
}

// Picks the read-aloud voice: best-ranked English voices, a preview for
// each, and how to get better ones on this device.
function VoiceMenu({ speech }) {
  if (!speech.supported) return null
  // Novelty voices ("Bad News", "Zarvox") only if there's nothing else.
  const listed = speech.voices.filter((voice) => voiceScore(voice) > -100)
  const voices = listed.length ? listed : speech.voices
  return (
    <HeaderMenu icon="speaker" label="Voice">
      <p className="px-2 pb-2 text-xs font-bold uppercase tracking-[0.14em] text-forest/50">Read-aloud voice</p>
      {voices.length ? (
        <ul className="max-h-72 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {voices.map((voice) => {
            const selected = speech.voice?.voiceURI === voice.voiceURI
            const previewing = speech.speaking === `preview-${voice.voiceURI}`
            return (
              <li key={voice.voiceURI} className={`flex items-center gap-2 rounded-xl pl-1 pr-1 transition ${selected ? 'bg-sage-pale' : 'hover:bg-cream'}`}>
                <button type="button" onClick={() => { speech.chooseVoice(voice); speech.preview(voice) }} aria-pressed={selected} className="flex min-w-0 flex-1 items-center gap-2 px-1 py-2 text-left text-sm text-forest">
                  <span className={`grid size-4 shrink-0 place-items-center rounded-full border-2 ${selected ? 'border-forest bg-forest' : 'border-forest/25'}`}>
                    {selected && <span className="size-1.5 rounded-full bg-white" />}
                  </span>
                  <span className="truncate">{voiceLabel(voice)}</span>
                  {isHighQuality(voice) && <span className="shrink-0 rounded-full bg-gold-pale px-2 py-0.5 text-[0.6rem] font-bold uppercase tracking-[0.1em] text-forest/70">Natural</span>}
                </button>
                <button type="button" onClick={() => (previewing ? speech.stop() : speech.preview(voice))} aria-label={previewing ? 'Stop preview' : `Preview ${voice.name}`} className={`grid size-8 shrink-0 place-items-center rounded-full transition ${previewing ? 'bg-gold-pale text-forest' : 'text-forest/45 hover:bg-white hover:text-forest'}`}>
                  <Icon name={previewing ? 'pause' : 'play'} className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="px-2 py-2 text-sm text-forest/60">No English voices were found on this device.</p>
      )}
      <p className="mt-2 border-t border-forest/8 px-2 pt-2.5 text-xs leading-5 text-forest/55">{voiceDownloadTip()}</p>
    </HeaderMenu>
  )
}

const timerPresets = [1, 3, 5, 10, 15, 20, 30, 45, 60]

function presetLabel(minutes) {
  return minutes >= 60 ? `${minutes / 60} hr` : `${minutes} min`
}

// Starts a timer for any length: a tap on a common time, or hours, minutes
// and seconds typed in, with an optional name ("Rice", "Rolls rising").
function TimerMenu({ onStart }) {
  const [time, setTime] = useState({ hours: '', minutes: '', seconds: '' })
  const [name, setName] = useState('')
  const seconds = (Number(time.hours) || 0) * 3600 + (Number(time.minutes) || 0) * 60 + (Number(time.seconds) || 0)
  const valid = seconds >= 1 && seconds <= 48 * 3600
  const field = (key, label, max) => (
    <label className="flex-1 text-center text-[0.65rem] font-bold uppercase tracking-[0.12em] text-forest/50">
      <input
        type="number"
        inputMode="numeric"
        min="0"
        max={max}
        placeholder="0"
        value={time[key]}
        onChange={(event) => setTime((current) => ({ ...current, [key]: event.target.value.replace(/\D/g, '').slice(0, 2) }))}
        className="mb-1 w-full rounded-xl border border-forest/12 bg-cream/60 py-2 text-center font-mono text-2xl font-semibold text-forest tabular-nums outline-none focus:border-forest/40"
      />
      {label}
    </label>
  )
  return (
    <HeaderMenu icon="clock" label="Timer" width={320}>
      {(close) => {
        const start = (total, label) => {
          onStart(total, label)
          setTime({ hours: '', minutes: '', seconds: '' })
          setName('')
          close()
        }
        const custom = () => valid && start(seconds, name.trim() ? `${name.trim()} · ${formatClock(seconds)}` : `Timer · ${formatClock(seconds)}`)
        return (
          <>
            <p className="px-1 pb-2 text-xs font-bold uppercase tracking-[0.14em] text-forest/50">Quick timer</p>
            <div className="grid grid-cols-3 gap-1.5">
              {timerPresets.map((minutes) => (
                <button key={minutes} type="button" onClick={() => start(minutes * 60, name.trim() ? `${name.trim()} · ${presetLabel(minutes)}` : `Timer · ${presetLabel(minutes)}`)} className="rounded-full bg-gold-pale px-2 py-2 text-sm font-semibold text-forest ring-1 ring-gold/50 transition hover:bg-gold/30">
                  {presetLabel(minutes)}
                </button>
              ))}
            </div>
            <form onSubmit={(event) => { event.preventDefault(); custom() }} className="mt-3 border-t border-forest/8 pt-3">
              <p className="px-1 pb-2 text-xs font-bold uppercase tracking-[0.14em] text-forest/50">Custom time</p>
              <div className="flex gap-2">
                {field('hours', 'Hours', 48)}
                {field('minutes', 'Min', 59)}
                {field('seconds', 'Sec', 59)}
              </div>
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value.slice(0, 40))}
                placeholder="What's it for? (optional)"
                className="mt-3 w-full rounded-xl border border-forest/12 bg-white px-3 py-2 text-sm text-forest outline-none placeholder:text-forest/35 focus:border-forest/40"
              />
              <button type="submit" disabled={!valid} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full bg-forest px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-forest-light disabled:opacity-40">
                <Icon name="play" className="size-4" /> {valid ? `Start ${formatClock(seconds)} timer` : 'Start timer'}
              </button>
            </form>
          </>
        )
      }}
    </HeaderMenu>
  )
}

// Direction text with each duration turned into a tap-to-start timer button.
// A finished step shows plain text, so its times dim and strike through with it.
function TimedText({ text, onTimer, large = false, done = false }) {
  const durations = done ? [] : findDurations(text)
  if (!durations.length) return text
  const parts = []
  let at = 0
  durations.forEach((duration, index) => {
    parts.push(text.slice(at, duration.index))
    parts.push(
      <button
        key={index}
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onTimer(duration)
        }}
        title={`Start a ${formatClock(duration.seconds)} timer`}
        className={`mx-0.5 inline-flex items-center gap-1 rounded-full bg-gold-pale px-2 font-semibold text-forest ring-1 ring-gold/50 transition hover:bg-gold/30 ${large ? 'py-0.5' : 'text-[0.95em]'}`}
      >
        <Icon name="clock" className={large ? 'size-5' : 'size-3.5'} />
        {duration.text}
      </button>,
    )
    at = duration.index + duration.text.length
  })
  parts.push(text.slice(at))
  return parts
}

function CheckCircle({ checked }) {
  return (
    <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border-2 transition ${checked ? 'border-forest bg-forest text-white' : 'border-forest/25 bg-white'}`}>
      {checked && <Icon name="check" className="size-3.5" />}
    </span>
  )
}

function IngredientList({ items, checked, scale, onToggle, highlighted = [] }) {
  return (
    <ul className="space-y-1">
      {items.map((block, index) => {
        if (block.type === 'label') {
          return <li key={index} className="pt-3 font-serif text-lg font-semibold text-forest first:pt-0">{block.text.replace(/:$/, '')}</li>
        }
        const { text, scaled } = scaleIngredient(block.text, scale)
        const done = checked.includes(index)
        const lit = highlighted.includes(index)
        return (
          <li key={index}>
            <button type="button" onClick={() => onToggle(index)} aria-pressed={done} className={`flex w-full gap-3 rounded-xl px-2 py-2 text-left text-base leading-6 transition ${lit ? 'bg-gold-pale ring-1 ring-gold/60' : 'hover:bg-white/70'}`}>
              <CheckCircle checked={done} />
              <span className={done ? 'text-forest/40 line-through' : 'text-forest/85'}>
                {scale !== 1 && scaled ? <strong className="font-semibold text-coral">{text}</strong> : text}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

export function CookPage({ recipe, categoryName }) {
  const { ingredientColumn, directionColumn } = useMemo(
    () => recipeColumns(recipe.blocks.filter((block) => block.type !== 'meta')),
    [recipe.blocks],
  )
  // The numbered steps, each with its section and the notes that follow it.
  // Only steps can be selected and checked off; notes are there to read.
  const steps = useMemo(() => {
    let section = ''
    const list = []
    const before = []
    directionColumn.forEach((block, index) => {
      if (block.type === 'label') section = block.text.replace(/:$/, '')
      else if (block.type === 'step') list.push({ ...block, index, section, notes: list.length ? [] : [...before] })
      else (list.length ? list[list.length - 1].notes : before).push(block.text)
    })
    return list
  }, [directionColumn])
  const hasDirections = directionColumn.some((block) => block.type !== 'label')

  // Ingredients each step uses, highlighted while that step is selected.
  const stepIngredients = useMemo(() => ingredientsForSteps(ingredientColumn, steps), [ingredientColumn, steps])

  const [progress, setProgress, resetProgress] = useCookingProgress(recipe.id)
  const [panel, setPanel] = useState('steps')
  const wakeLock = useWakeLock()
  const speech = useSpeech()
  const swipeStart = useRef(null)
  const current = Math.min(progress.current, Math.max(steps.length, 0))
  const finished = current >= steps.length
  const step = steps[current]
  const highlighted = finished ? [] : stepIngredients[current] || []

  const toggle = (list, index) => setProgress((state) => ({
    [list]: state[list].includes(index) ? state[list].filter((item) => item !== index) : [...state[list], index],
  }))
  const goTo = (next) => {
    speech.stop()
    setProgress(() => ({ current: Math.max(0, Math.min(steps.length, next)) }))
  }
  const next = () => {
    if (step) setProgress((state) => ({ steps: state.steps.includes(step.index) ? state.steps : [...state.steps, step.index] }))
    goTo(current + 1)
  }

  // Marks a step done (or not). Finishing the selected step moves the
  // selection to the next step that isn't done.
  function completeStep(position) {
    const index = steps[position].index
    const wasDone = progress.steps.includes(index)
    toggle('steps', index)
    if (!wasDone && position === current) {
      const after = steps.findIndex((item, at) => at > position && !progress.steps.includes(item.index))
      goTo(after === -1 ? steps.length : after)
    }
  }

  // Spoken commands in the one-at-a-time view.
  const voice = useVoiceCommands({
    paused: Boolean(speech.speaking),
    onCommand: (command) => {
      if (command === 'next') next()
      else if (command === 'previous') goTo(current - 1)
      else if (!step) return
      else if (command === 'done') setProgress((state) => ({ steps: state.steps.includes(step.index) ? state.steps : [...state.steps, step.index] }))
      else if (command === 'read') speech.speak(`one-${current}`, [step.text, ...step.notes].join(' '))
      else if (command === 'timer') {
        const duration = findDurations(step.text)[0]
        if (duration) startStepTimer(duration, step)
      }
    },
  })
  useEffect(() => {
    if (progress.view !== 'one' && voice.on) voice.stop()
  })

  function startStepTimer(duration, block) {
    const where = block.number ? `Step ${block.number}` : block.section || 'Recipe'
    startTimer({ seconds: duration.seconds, label: `${where} · ${duration.text}`, recipeId: recipe.id, recipeTitle: recipe.title })
  }

  useEffect(() => {
    if (progress.view !== 'one') return undefined
    const onKey = (event) => {
      if (event.target.closest?.('input, select, textarea')) return
      if (event.key === 'ArrowRight' || event.key === ' ') {
        event.preventDefault()
        next()
      } else if (event.key === 'ArrowLeft') goTo(current - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const doneCount = progress.steps.filter((index) => steps.some((item) => item.index === index)).length
  const ingredientCount = ingredientColumn.filter((block) => block.type === 'ingredient').length

  const ingredientsPanel = (
    <section className="rounded-[1.65rem] bg-sage-pale/65 p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-2xl font-semibold text-forest">Ingredients</h2>
        <span className="text-xs font-semibold text-forest/50">{progress.ingredients.length}/{ingredientCount} gathered</span>
      </div>
      {highlighted.length > 0 && (
        <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-forest/60">
          <span className="size-3 rounded-full bg-gold-pale ring-1 ring-gold/60" /> Used in step {step.number}
        </p>
      )}
      {ingredientCount ? (
        <IngredientList items={ingredientColumn} checked={progress.ingredients} scale={progress.scale} highlighted={highlighted} onToggle={(index) => toggle('ingredients', index)} />
      ) : (
        <p className="text-sm text-forest/60">This recipe doesn’t list ingredients separately.</p>
      )}
      {progress.scale !== 1 && ingredientCount > 0 && (
        <p className="mt-3 text-xs leading-5 text-forest/50">Amounts at the start of each line are scaled {scales.find((item) => item.value === progress.scale)?.label}. Check amounts mentioned inside a line or in the directions.</p>
      )}
    </section>
  )

  const allSteps = (
    <ol className="space-y-1">
      {directionColumn.map((block, index) => {
        if (block.type === 'label') {
          return <li key={index} className="pt-4 font-serif text-xl font-semibold text-forest first:pt-0">{block.text.replace(/:$/, '')}</li>
        }
        if (block.type !== 'step') {
          return (
            <li key={index} className="flex gap-3 rounded-xl px-2 py-2.5 text-base leading-7">
              <span className="grid size-8 shrink-0 place-items-center text-forest/40" aria-hidden="true">
                <Icon name="note" className="size-5" />
              </span>
              <p className="min-w-0 flex-1 italic text-forest/65"><span className="sr-only">Note: </span>{block.text}</p>
              {speech.supported && (
                <button type="button" onClick={() => speech.speak(index, block.text)} aria-label={speech.speaking === index ? 'Stop reading' : 'Read this note aloud'} className={`grid size-8 shrink-0 place-items-center rounded-full transition hover:bg-white ${speech.speaking === index ? 'bg-gold-pale text-forest' : 'text-forest/40'}`}>
                  <Icon name="speaker" className="size-4" />
                </button>
              )}
            </li>
          )
        }
        const done = progress.steps.includes(index)
        const position = steps.findIndex((item) => item.index === index)
        const selected = position === current
        const uses = selected ? stepIngredients[position] || [] : []
        const name = `step ${block.number}`
        return (
          <li key={index}>
            <div
              role="button"
              tabIndex={0}
              onClick={() => !selected && goTo(position)}
              onKeyDown={(event) => event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), goTo(position))}
              aria-current={selected ? 'step' : undefined}
              className={`flex gap-3 rounded-xl px-2 py-2.5 text-base leading-7 transition ${selected ? 'bg-gold-pale/45 ring-2 ring-gold/70' : 'cursor-pointer hover:bg-cream'}`}
            >
              {/* The circle is the done checkbox; tapping the text selects the step. */}
              <button
                type="button"
                onClick={(event) => { event.stopPropagation(); completeStep(position) }}
                aria-pressed={done}
                aria-label={done ? `Mark ${name} not done` : `Mark ${name} done`}
                title={done ? 'Mark not done' : 'Mark done'}
                className={`group grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold transition ${done ? 'bg-forest text-white' : 'bg-white text-forest ring-2 ring-forest/20 hover:bg-sage-pale hover:ring-forest/50'}`}
              >
                {done ? <Icon name="check" className="size-4" /> : (
                  <>
                    <span className="group-hover:hidden">{block.number}</span>
                    <Icon name="check" className="hidden size-4 text-forest/60 group-hover:block" />
                  </>
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p className={done ? 'text-forest/40 line-through' : block.type === 'note' ? 'text-forest/65' : 'text-forest/85'}>
                  <TimedText text={block.text} done={done} onTimer={(duration) => startStepTimer(duration, { ...block, section: '' })} />
                </p>
                {selected && (
                  <div className="mt-3 space-y-3">
                    {uses.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 lg:hidden" aria-label={`Ingredients for ${name}`}>
                        {uses.map((at) => (
                          <span key={at} className="rounded-full bg-gold-pale px-2.5 py-1 text-sm leading-5 text-forest ring-1 ring-gold/50">
                            {scaleIngredient(ingredientColumn[at].text, progress.scale).text}
                          </span>
                        ))}
                      </div>
                    )}
                    <button type="button" onClick={(event) => { event.stopPropagation(); completeStep(position) }} className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${done ? 'text-forest/70 ring-1 ring-forest/15 hover:bg-white' : 'bg-forest text-white shadow-sm hover:bg-forest-light'}`}>
                      <Icon name={done ? 'close' : 'check'} className="size-4" /> {done ? 'Not done yet' : `Done with ${name}`}
                    </button>
                  </div>
                )}
              </div>
              {speech.supported && (
                <button type="button" onClick={(event) => { event.stopPropagation(); speech.speak(index, block.text) }} aria-label={speech.speaking === index ? 'Stop reading' : 'Read this step aloud'} className={`grid size-8 shrink-0 place-items-center rounded-full transition hover:bg-white ${speech.speaking === index ? 'bg-gold-pale text-forest' : 'text-forest/40'}`}>
                  <Icon name="speaker" className="size-4" />
                </button>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )

  const oneStep = finished ? (
    <div className="grid min-h-72 place-items-center rounded-[1.65rem] bg-white p-8 text-center shadow-sm ring-1 ring-forest/8">
      <div>
        <p className="font-serif text-4xl font-semibold text-forest">All done. Enjoy!</p>
        <p className="mt-3 text-sm text-forest/60">You worked through all {steps.length} steps.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => goTo(steps.length - 1)} className="rounded-full px-4 py-2.5 text-sm font-semibold text-forest/70 ring-1 ring-forest/12 transition hover:bg-cream">Back to the last step</button>
          <a href={`#/recipe/${recipe.id}`} className="rounded-full bg-forest px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-forest-light">Finish cooking</a>
        </div>
      </div>
    </div>
  ) : (
    <div
      className="flex min-h-72 flex-col rounded-[1.65rem] bg-white p-5 shadow-sm ring-1 ring-forest/8 sm:p-8"
      onTouchStart={(event) => (swipeStart.current = event.touches[0].clientX)}
      onTouchEnd={(event) => {
        if (swipeStart.current == null) return
        const distance = event.changedTouches[0].clientX - swipeStart.current
        swipeStart.current = null
        if (distance < -60) next()
        else if (distance > 60) goTo(current - 1)
      }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-coral">
          {step.section && `${step.section} · `}Step {step.number} · {current + 1} of {steps.length}
          {progress.steps.includes(step.index) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-forest px-2 py-0.5 text-[0.62rem] tracking-[0.12em] text-white"><Icon name="check" className="size-3" /> Done</span>
          )}
        </p>
        <div className="flex items-center gap-2">
        {voice.supported && (
          <button type="button" onClick={voice.toggle} aria-pressed={voice.on} aria-label={voice.on ? 'Turn off voice commands' : 'Turn on voice commands'} title={voice.on ? 'Turn off voice commands' : 'Voice commands: say “next”, “back” or “done”'} className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition ${voice.on ? 'bg-coral text-white shadow-sm' : 'text-forest/70 ring-1 ring-forest/12 hover:bg-cream'}`}>
            {voice.on && voice.state === 'listening' ? <span className="size-2 animate-pulse rounded-full bg-white" /> : <Icon name="mic" className="size-4" />}
            <span className="hidden sm:inline">{voice.on ? 'Listening' : 'Hands-free'}</span>
          </button>
        )}
        {speech.supported && (
          <button type="button" onClick={() => speech.speak(`one-${current}`, step.text)} className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition ${speech.speaking === `one-${current}` ? 'bg-gold-pale text-forest' : 'text-forest/70 ring-1 ring-forest/12 hover:bg-cream'}`}>
            <Icon name="speaker" className="size-4" /> {speech.speaking === `one-${current}` ? 'Stop' : 'Read aloud'}
          </button>
        )}
        </div>
      </div>
      {(voice.on || voice.state === 'denied') && (
        <p className="-mt-1 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-coral-pale/60 px-3.5 py-2 text-sm text-forest/75" aria-live="polite">
          {voice.heard ? (
            <span className="font-semibold text-forest">✓ {{ next: 'Next step', previous: 'Previous step', done: 'Marked done', read: 'Reading', timer: 'Timer' }[voice.heard]}</span>
          ) : voice.state === 'denied' ? (
            'Voice commands need the microphone. Allow it in your browser’s site settings, then tap Hands-free again.'
          ) : voice.state === 'offline' ? (
            'Voice commands need an internet connection in this browser.'
          ) : voice.state === 'paused' ? (
            'Paused while reading aloud.'
          ) : (
            <>Say <strong>“next”</strong>, <strong>“back”</strong>, <strong>“done”</strong>, <strong>“read it”</strong> or <strong>“start timer”</strong>.</>
          )}
        </p>
      )}
      <p className="flex-1 font-serif text-2xl leading-relaxed text-forest sm:text-3xl">
        <TimedText text={step.text} large onTimer={(duration) => startStepTimer(duration, step)} />
      </p>
      {highlighted.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5 lg:hidden" aria-label="Ingredients for this step">
          {highlighted.map((at) => (
            <span key={at} className="rounded-full bg-gold-pale px-3 py-1 text-base leading-6 text-forest ring-1 ring-gold/50">
              {scaleIngredient(ingredientColumn[at].text, progress.scale).text}
            </span>
          ))}
        </div>
      )}
      {step.notes.length > 0 && (
        <div className="mt-5 space-y-2">
          {step.notes.map((note, at) => (
            <p key={at} className="flex gap-2.5 rounded-xl bg-cream/70 px-3.5 py-2.5 text-base italic leading-7 text-forest/70">
              <Icon name="note" className="mt-1 size-5 shrink-0 text-forest/40" />
              <span><span className="sr-only">Note: </span>{note}</span>
            </p>
          ))}
        </div>
      )}
      <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-cream" aria-hidden="true">
        <div className="h-full rounded-full bg-forest transition-[width] duration-300" style={{ width: `${(current / steps.length) * 100}%` }} />
      </div>
      <div className="mt-5 flex items-center justify-between gap-3">
        <button type="button" onClick={() => goTo(current - 1)} disabled={current === 0} className="inline-flex items-center gap-2 rounded-full px-5 py-3.5 text-base font-semibold text-forest/75 ring-1 ring-forest/12 transition hover:bg-cream disabled:opacity-30">
          <Icon name="arrow" className="size-4 rotate-180" /> Back
        </button>
        <button type="button" onClick={next} className="inline-flex items-center gap-2 rounded-full bg-forest px-7 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-forest-light">
          {current === steps.length - 1 ? 'Finish' : 'Next'} <Icon name="arrow" className="size-4" />
        </button>
      </div>
    </div>
  )

  const stepsPanel = (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-2xl font-semibold text-forest">Let’s make it</h2>
        <div className="flex rounded-full bg-white p-1 shadow-sm ring-1 ring-forest/8" role="group" aria-label="How to show the steps">
          {[['all', 'All steps'], ['one', 'One at a time']].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={progress.view === value} onClick={() => { speech.stop(); setProgress(() => ({ view: value })) }} className={`rounded-full px-4 py-2 text-sm font-semibold transition ${progress.view === value ? 'bg-forest text-white' : 'text-forest/65 hover:text-forest'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {!hasDirections ? (
        <p className="rounded-[1.65rem] bg-white p-6 text-sm text-forest/60 shadow-sm ring-1 ring-forest/8">This recipe has no directions.</p>
      ) : progress.view === 'one' && steps.length ? oneStep : (
        <div className="rounded-[1.65rem] bg-white p-3 shadow-sm ring-1 ring-forest/8 sm:p-5">{allSteps}</div>
      )}
    </section>
  )

  return (
    <div className="min-h-screen bg-cream text-forest">
      <header className="sticky top-0 z-30 border-b border-forest/8 bg-cream/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-8 lg:px-12">
          {/* Title row; on narrow screens the controls wrap below it. */}
          <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
            <a href={`#/recipe/${recipe.id}`} className="inline-flex shrink-0 items-center gap-2 rounded-full bg-forest px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light">
              <Icon name="close" className="size-4" /> Done
            </a>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[0.62rem] font-bold uppercase tracking-[0.16em] text-coral">Cooking · {categoryName}</p>
              <h1 className="truncate font-serif text-lg font-semibold text-forest sm:text-xl">{recipe.title}</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-forest/60">
            Servings
            <select value={progress.scale} onChange={(event) => setProgress(() => ({ scale: Number(event.target.value) }))} className="rounded-full border border-forest/12 bg-white py-2 pl-3 pr-7 text-sm font-semibold text-forest outline-none focus:border-forest/40">
              {scales.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <TimerMenu onStart={(seconds, label) => startTimer({ seconds, label, recipeId: recipe.id, recipeTitle: recipe.title })} />
          <VoiceMenu speech={speech} />
          {wakeLock.state === 'on' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sage-pale px-3 py-2 text-xs font-semibold text-forest" title="Your screen won't dim or lock while you're cooking.">
              <Icon name="sun" className="size-4" /> Screen stays on
            </span>
          )}
          {wakeLock.state === 'off' && (
            <button type="button" onClick={wakeLock.retry} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-forest/70 ring-1 ring-forest/15 transition hover:bg-white">
              <Icon name="sun" className="size-4" /> Keep screen on
            </button>
          )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-36 pt-5 sm:px-8 lg:px-12">
        <div className="mb-4 flex rounded-full bg-white p-1 shadow-sm ring-1 ring-forest/8 lg:hidden" role="group" aria-label="Show">
          {[['ingredients', `Ingredients (${ingredientCount})`], ['steps', `Steps${steps.length ? ` (${doneCount}/${steps.length})` : ''}`]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={panel === value} onClick={() => setPanel(value)} className={`flex-1 rounded-full px-4 py-2.5 text-sm font-semibold transition ${panel === value ? 'bg-forest text-white' : 'text-forest/65'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
          <div className={`${panel === 'ingredients' ? '' : 'hidden'} lg:sticky lg:top-24 lg:block`}>{ingredientsPanel}</div>
          <div className={`${panel === 'steps' ? '' : 'hidden'} lg:block`}>{stepsPanel}</div>
        </div>
        {(progress.ingredients.length > 0 || progress.steps.length > 0 || progress.current > 0) && (
          <div className="mt-8 text-center">
            <button type="button" onClick={() => { speech.stop(); resetProgress() }} className="text-sm font-semibold text-forest/50 underline-offset-2 hover:text-forest hover:underline">
              Start over (clear checkmarks)
            </button>
          </div>
        )}
      </main>
    </div>
  )
}

// Running timers, shown on every page. Rings when one reaches zero.
export function TimerTray() {
  const { timers, now } = useTimers()
  const [permission, setPermission] = useState(() => notificationState())

  useEffect(() => {
    checkFinished(now)
  }, [now, timers])
  useEffect(() => {
    if (!timers.some((timer) => timer.alerted && timer.endAt && timer.endAt <= Date.now())) stopAlarm()
  }, [timers])

  if (!timers.length) return null
  const anyRunning = timers.some((timer) => timer.endAt && timer.endAt > now)

  return (
    <div className="fixed inset-x-3 bottom-3 z-40 flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-80" aria-live="polite">
      {timers.map((timer) => {
        const left = remainingSeconds(timer, now)
        const done = Boolean(timer.endAt) && left <= 0
        const paused = !timer.endAt
        // Share of the time still to go (after "+1 min" it can pass the original).
        const share = Math.max(0, Math.min(1, left / Math.max(timer.seconds, left, 1)))
        const quiet = done ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-white/10 text-white/90 ring-1 ring-white/15 hover:bg-white/20'
        return (
          <div key={timer.id} className={`w-full overflow-hidden rounded-2xl shadow-[0_12px_32px_-8px_rgba(32,63,48,0.55)] ring-1 transition ${done ? 'animate-pulse bg-coral text-white ring-coral' : 'bg-forest text-white ring-gold/40'}`}>
            <div className="p-3.5">
              <div className="flex items-start justify-between gap-3">
                <a href={`#/recipe/${timer.recipeId}/cook`} className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span className={`grid size-9 shrink-0 place-items-center rounded-full ${done ? 'bg-white text-coral' : 'bg-gold text-forest'}`}>
                    <Icon name="clock" className="size-5" />
                  </span>
                  <span className="min-w-0">
                    <span className={`block truncate text-[0.62rem] font-bold uppercase tracking-[0.14em] ${done ? 'text-white/85' : 'text-gold'}`}>{timer.recipeTitle}</span>
                    <span className="block truncate text-xs text-white/80">{timer.label}</span>
                  </span>
                </a>
                <div className="text-right">
                  <p className={`font-mono text-3xl font-semibold leading-none tabular-nums ${done ? 'text-white' : paused ? 'text-gold/60' : 'text-gold'}`}>{done ? 'Done!' : formatClock(left)}</p>
                  {paused && <p className="mt-1 text-[0.6rem] font-bold uppercase tracking-[0.14em] text-white/60">Paused</p>}
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                {done ? (
                  <button type="button" onClick={() => removeTimer(timer.id)} className="flex-1 rounded-full bg-white px-3 py-2 text-sm font-semibold text-coral">Dismiss</button>
                ) : (
                  <button type="button" onClick={() => (paused ? resumeTimer(timer.id) : pauseTimer(timer.id))} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${paused ? 'bg-gold text-forest hover:bg-gold/90' : quiet}`}>
                    <Icon name={paused ? 'play' : 'pause'} className="size-3.5" /> {paused ? 'Resume' : 'Pause'}
                  </button>
                )}
                <button type="button" onClick={() => addMinute(timer.id)} className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${quiet}`}>+1 min</button>
                {!done && (
                  <button type="button" onClick={() => removeTimer(timer.id)} aria-label={`Cancel the ${timer.label} timer`} className="ml-auto grid size-8 place-items-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white">
                    <Icon name="close" className="size-4" />
                  </button>
                )}
              </div>
            </div>
            {!done && (
              <div className="h-1.5 bg-white/10" aria-hidden="true">
                <div className={`h-full transition-[width] duration-500 ease-linear ${paused ? 'bg-gold/50' : 'bg-gold'}`} style={{ width: `${share * 100}%` }} />
              </div>
            )}
          </div>
        )
      })}
      {anyRunning && permission === 'default' && (
        <button type="button" onClick={() => requestNotifications().then(setPermission)} className="rounded-full bg-white/90 px-3.5 py-2 text-xs font-semibold text-forest/70 shadow ring-1 ring-forest/10 transition hover:text-forest">
          Alert me when GBoy is in the background
        </button>
      )}
    </div>
  )
}
