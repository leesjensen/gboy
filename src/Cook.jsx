import { createPortal } from 'react-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { findDurations, formatClock, ingredientsForSteps, isInfoBlock, recipeColumns, scaleIngredient, scales } from './cooking.js'
import {
  addMinute, checkFinished, notificationState, pauseTimer, remainingSeconds, removeTimer, requestNotifications,
  getTimers, resumeTimer, startTimer, stopAlarm, useTimers,
} from './timers.js'
import { isHighQuality, useSpeech, voiceDownloadTip, voiceLabel, voiceScore } from './speech.js'
import { useVoiceCommands } from './voiceCommands.js'
import { noteLocalCooked } from './cooked.js'
import { fetchMyRating, rateRecipe, recordCooking } from './supabase.js'
import { Icon, StarInput } from './ui.jsx'

// Progress for one recipe, kept on this device: checked ingredients and
// steps, the current step, the serving scale, and the steps view.
// How long checkmarks are kept between visits. A session older than this is
// a past meal, so the next visit starts fresh (servings and view are kept).
function hasProgress(state) {
  return state.ingredients.length > 0 || state.steps.length > 0 || state.current > 0
}

// Returns [progress, set, reset, resumedAt]. Progress stays until the cook
// finishes, cancels or starts over. resumedAt is when the progress picked up
// on opening was last changed (null if starting fresh).
function useCookingProgress(recipeId) {
  const key = `gboy-cooking:${recipeId}`
  const blank = { ingredients: [], steps: [], current: 0, scale: 1, view: 'all' }
  const [initial] = useState(() => {
    try {
      const saved = { ...blank, ...JSON.parse(localStorage.getItem(key) || '{}') }
      return { progress: saved, resumedAt: hasProgress(saved) ? saved.savedAt || null : null }
    } catch {
      return { progress: blank, resumedAt: null }
    }
  })
  const [progress, setProgress] = useState(initial.progress)
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(progress))
  }, [key, progress])
  const set = (change) => setProgress((current) => ({ ...current, ...change(current), savedAt: Date.now() }))
  const reset = () => {
    setProgress((current) => {
      const next = { ...blank, scale: current.scale, view: current.view }
      // Written now too, in case the page is left before React saves it.
      localStorage.setItem(key, JSON.stringify(next))
      return next
    })
  }
  return [progress, set, reset, initial.resumedAt]
}

// "5 minutes ago", "2 hours ago", "3 days ago".
function formatSince(time) {
  const minutes = Math.round((Date.now() - time) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

const voiceHelp = [
  ['“next”', 'check off this step and go on'],
  ['“back”', 'previous step'],
  ['“check it off”', 'check off this step, stay here'],
  ['“read it”', 'read the step aloud'],
  ['“start timer 10”', 'a 10-minute timer (“1 hour 30 minutes”, “45 seconds” work too)'],
  ['“close timer”', 'dismiss a ringing timer, or cancel the only one running (“stop” silences a ringing one)'],
  ['“done”', 'finish, come back later, or cancel'],
]

// The hands-free line under the step header: one compact line with what it
// just did or is hearing, and a ? that opens the list of commands (with a
// troubleshooting log for devices where commands don't register).
function VoiceStatus({ voice }) {
  const [help, setHelp] = useState(false)
  const [details, setDetails] = useState(false)
  const [copied, setCopied] = useState(false)

  let line
  if (voice.heard) line = <span className="font-semibold text-forest">✓ {voice.heard}</span>
  else if (voice.state === 'denied') line = 'Allow the microphone in your browser’s site settings, then tap Hands-free again.'
  else if (voice.state === 'offline') line = 'Voice commands need an internet connection here.'
  else if (voice.state === 'paused') line = 'Paused while reading aloud.'
  else if (voice.hearing) line = <>Hearing <span className="italic text-forest/80">“{voice.hearing}”</span></>
  else line = <span className="text-forest/55">Listening… try “next”</span>

  async function copy() {
    try {
      await navigator.clipboard.writeText(voice.logText())
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setDetails(true)
    }
  }

  return (
    <div className="-mt-1 mb-4 rounded-xl bg-coral-pale/60 text-sm text-forest/70">
      <div className="flex min-h-9 items-center gap-2 py-1 pl-3 pr-1">
        <button type="button" onClick={voice.restart} disabled={!voice.on} aria-label="Restart listening" title="Not responding? Tap to restart listening" className="-ml-1.5 grid size-7 shrink-0 place-items-center rounded-full transition hover:bg-white disabled:pointer-events-none">
          <Icon name="mic" className={`size-4 ${voice.state === 'listening' ? 'text-coral' : 'text-forest/35'}`} />
        </button>
        <p className="min-w-0 flex-1 truncate" aria-live="polite">{line}</p>
        {voice.on && (
          <button type="button" onClick={() => setHelp((value) => !value)} aria-expanded={help} aria-label={help ? 'Hide voice commands' : 'Voice commands help'} title="What can I say?" className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold transition ${help ? 'bg-forest text-white' : 'text-forest/55 ring-1 ring-forest/20 hover:bg-white hover:text-forest'}`}>
            ?
          </button>
        )}
      </div>
      {help && (
        <div className="border-t border-coral/15 px-3 pb-2.5 pt-2">
          <ul className="grid gap-x-4 gap-y-0.5 text-xs leading-5 sm:grid-cols-2">
            {voiceHelp.map(([phrase, meaning]) => (
              <li key={phrase}><strong className="font-semibold text-forest">{phrase}</strong> <span className="text-forest/55">{meaning}</span></li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-forest/50">Stopped responding? Tap the microphone to restart listening.</p>
          <button type="button" onClick={() => setDetails((value) => !value)} aria-expanded={details} className="mt-1 text-xs font-semibold text-forest/45 underline-offset-2 hover:text-forest hover:underline">
            {details ? 'Hide troubleshooting log' : 'Not working? Show what it hears'}
          </button>
          {details && (
            <div className="mt-1.5">
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white/80 p-2.5 font-mono text-[0.7rem] leading-5 text-forest/70">
                {voice.log.length ? voice.log.join('\n') : 'Nothing yet. Say something…'}
              </pre>
              <button type="button" onClick={copy} className="mt-1 text-xs font-semibold text-forest/60 underline-offset-2 hover:text-forest hover:underline">
                {copied ? 'Copied' : 'Copy log'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Asks before tapping does something drastic: the first tap arms the button
// ("Tap again to clear"), a second within a few seconds acts.
// A button that asks for a second tap. className is the layout (size,
// padding, shape); idleClassName and armedClassName are the colours, kept
// apart so the armed look isn't fighting the idle hover colours (a tap leaves
// :hover stuck on phones).
export function ConfirmButton({ onConfirm, children, confirmLabel, className, idleClassName = 'text-forest/70 ring-1 ring-forest/15 hover:bg-white hover:text-forest', armedClassName = 'bg-coral text-white ring-1 ring-coral' }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return undefined
    const timer = setTimeout(() => setArmed(false), 3500)
    return () => clearTimeout(timer)
  }, [armed])
  return (
    <button type="button" onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))} className={`${className} ${armed ? armedClassName : idleClassName}`}>
      {armed ? confirmLabel : children}
    </button>
  )
}

// What "Done" asks: finished (saved to the cooking history, with an optional
// note and rating), come back later (keep the checkmarks), or cancel (clear
// them, nothing saved). stage: 'choose' | 'finish'.
function DoneDialog({ recipe, stage, setStage, userId, onClose, onCancelCooking, onLater, onFinished, onRated }) {
  const [note, setNote] = useState('')
  const [stars, setStars] = useState(undefined) // undefined = loading/unknown
  const [savedStars, setSavedStars] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)

  useEffect(() => {
    const onKey = (event) => event.key === 'Escape' && !saving && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, saving])
  useEffect(() => {
    dialog.current?.querySelector('[data-autofocus]')?.focus()
  }, [stage])
  useEffect(() => {
    if (!userId) return undefined
    let cancelled = false
    fetchMyRating(recipe.id, userId)
      .then((value) => {
        if (cancelled) return
        setStars(value)
        setSavedStars(value)
      })
      .catch(() => !cancelled && setStars(null))
    return () => {
      cancelled = true
    }
  }, [recipe.id, userId])

  async function finish() {
    setSaving(true)
    setError('')
    try {
      const totals = await recordCooking(recipe.id, note.trim())
      noteLocalCooked(recipe.id)
      if (userId && stars && stars !== savedStars) {
        try {
          onRated(recipe.id, await rateRecipe(recipe.id, stars))
        } catch {
          // The cooking is saved; the rating can be set on the recipe page.
        }
      }
      onFinished(totals)
    } catch (err) {
      setSaving(false)
      setError(navigator.onLine === false
        ? 'You’re offline, so this couldn’t be saved. Try again when you’re connected, or choose “Come back later” to keep your place.'
        : err.message || 'This couldn’t be saved. Try again in a moment.')
    }
  }

  const option = 'flex w-full items-start gap-3.5 rounded-2xl p-4 text-left ring-1 transition'
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-forest/40 p-4 backdrop-blur-sm" onPointerDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="done-dialog-title" className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-[1.65rem] bg-cream p-5 shadow-2xl sm:p-6">
        {stage === 'choose' ? (
          <>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="done-dialog-title" className="font-serif text-2xl font-semibold text-forest">Done cooking?</h2>
                <p className="mt-1 text-sm text-forest/60">{recipe.title}</p>
              </div>
              <button type="button" onClick={onClose} aria-label="Keep cooking" className="grid size-9 shrink-0 place-items-center rounded-full text-forest/50 transition hover:bg-white hover:text-forest">
                <Icon name="close" className="size-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <button type="button" data-autofocus onClick={() => setStage('finish')} className={`${option} bg-forest text-white ring-forest hover:bg-forest-light`}>
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-gold text-forest"><Icon name="check" className="size-5" /></span>
                <span>
                  <span className="block font-semibold">I finished it</span>
                  <span className="block text-sm text-white/70">Add it to your cooking history, with a note and rating if you like.</span>
                </span>
              </button>
              <button type="button" onClick={onLater} className={`${option} bg-white text-forest ring-forest/10 hover:ring-forest/30`}>
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sage-pale"><Icon name="pause" className="size-4" /></span>
                <span>
                  <span className="block font-semibold">Come back later</span>
                  <span className="block text-sm text-forest/60">Keep your checkmarks and place for next time.</span>
                </span>
              </button>
              <button type="button" onClick={onCancelCooking} className={`${option} bg-white text-forest ring-forest/10 hover:ring-coral/40`}>
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-coral-pale text-coral"><Icon name="close" className="size-4" /></span>
                <span>
                  <span className="block font-semibold">Cancel cooking</span>
                  <span className="block text-sm text-forest/60">Clear the checkmarks. Nothing is saved.</span>
                </span>
              </button>
            </div>
            <button type="button" onClick={onClose} className="mt-4 w-full rounded-full py-2.5 text-sm font-semibold text-forest/60 transition hover:text-forest">Keep cooking</button>
          </>
        ) : (
          <>
            <h2 id="done-dialog-title" className="font-serif text-2xl font-semibold text-forest">Nicely done!</h2>
            <p className="mt-1 text-sm text-forest/60">How did the {recipe.title} turn out?</p>
            {userId ? (
              <div className="mt-5">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-forest/50">Your rating</p>
                <div className="mt-1">
                  <StarInput value={stars ?? null} onChange={setStars} disabled={stars === undefined || saving} />
                </div>
              </div>
            ) : (
              <p className="mt-4 rounded-xl bg-white px-3.5 py-2.5 text-sm text-forest/60 ring-1 ring-forest/8">You’re not signed in, so this is saved anonymously and remembered on this device. Sign in next time to rate recipes and keep your notes.</p>
            )}
            <label className="mt-5 block">
              <span className="text-xs font-bold uppercase tracking-[0.14em] text-forest/50">Notes <span className="font-semibold normal-case tracking-normal text-forest/40">(optional)</span></span>
              <textarea
                data-autofocus
                value={note}
                onChange={(event) => setNote(event.target.value.slice(0, 2000))}
                rows={4}
                placeholder="Doubled the garlic, baked 5 minutes longer…"
                className="mt-1.5 w-full resize-y rounded-xl border border-forest/12 bg-white px-3.5 py-2.5 text-base text-forest outline-none placeholder:text-forest/35 focus:border-forest/40"
              />
            </label>
            {error && <p className="mt-3 rounded-xl bg-coral-pale px-3.5 py-2.5 text-sm text-forest" role="alert">{error}</p>}
            <div className="mt-5 flex items-center justify-between gap-3">
              <button type="button" onClick={() => setStage('choose')} disabled={saving} className="rounded-full px-4 py-2.5 text-sm font-semibold text-forest/65 transition hover:text-forest disabled:opacity-40">Back</button>
              <button type="button" onClick={finish} disabled={saving} className="inline-flex items-center gap-2 rounded-full bg-forest px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-forest-light disabled:opacity-60">
                <Icon name="check" className="size-4" /> {saving ? 'Saving…' : 'Save and finish'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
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

export function CheckCircle({ checked }) {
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
            <button type="button" onClick={() => onToggle(index)} aria-pressed={done} data-highlighted={lit || undefined} className={`flex w-full gap-3 rounded-xl px-2 py-2 text-left text-base leading-6 transition ${lit ? 'bg-gold-pale ring-1 ring-gold/60' : 'hover:bg-white/70'}`}>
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

export function CookPage({ recipe, categoryName, userId, onRated, onCooked }) {
  const { ingredientColumn, directionColumn } = useMemo(
    () => recipeColumns(recipe.blocks.filter((block) => !isInfoBlock(block))),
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

  const [progress, setProgress, resetProgress, resumedAt] = useCookingProgress(recipe.id)
  const [showResume, setShowResume] = useState(Boolean(resumedAt))
  const allDone = steps.length > 0 && steps.every((item) => progress.steps.includes(item.index))
  const [ending, setEnding] = useState(null) // the Done dialog: null | 'choose' | 'finish'
  const startOver = () => {
    speech.stop()
    resetProgress()
  }
  const leave = () => {
    speech.stop()
    window.location.hash = `#/recipe/${recipe.id}`
  }
  const [panel, setPanel] = useState('steps')
  const wakeLock = useWakeLock()
  const speech = useSpeech()
  const swipeStart = useRef(null)
  const current = Math.max(0, Math.min(progress.current, steps.length - 1))
  const step = steps[current]
  const highlighted = stepIngredients[current] || []
  const ingredientsColumn = useRef(null)
  // On wide screens, bring the selected step's ingredients into view in the
  // ingredients column (which scrolls on its own).
  const highlightKey = highlighted.join(',')
  useEffect(() => {
    const column = ingredientsColumn.current
    if (!column || !highlightKey || column.scrollHeight <= column.clientHeight) return
    const items = [...column.querySelectorAll('[data-highlighted]')]
    if (!items.length) return
    const box = column.getBoundingClientRect()
    const first = items[0].getBoundingClientRect()
    const last = items[items.length - 1].getBoundingClientRect()
    if (first.top >= box.top && last.bottom <= box.bottom) return
    column.scrollTo({ top: column.scrollTop + first.top - box.top - 56, behavior: 'smooth' })
  }, [highlightKey])

  const toggle = (list, index) => setProgress((state) => ({
    [list]: state[list].includes(index) ? state[list].filter((item) => item !== index) : [...state[list], index],
  }))
  const goTo = (next) => {
    speech.stop()
    setProgress(() => ({ current: Math.max(0, Math.min(steps.length - 1, next)) }))
  }
  // Marks the step done and moves on; after the last step, asks to finish.
  const next = () => {
    if (step) setProgress((state) => ({ steps: state.steps.includes(step.index) ? state.steps : [...state.steps, step.index] }))
    if (current >= steps.length - 1) setEnding('finish')
    else goTo(current + 1)
  }

  // Marks a step done (or not). Finishing the selected step moves the
  // selection to the next step that isn't done.
  function completeStep(position) {
    const index = steps[position].index
    const wasDone = progress.steps.includes(index)
    toggle('steps', index)
    if (!wasDone && position === current) {
      const after = steps.findIndex((item, at) => at > position && !progress.steps.includes(item.index))
      if (after !== -1) goTo(after)
    }
  }

  // Spoken commands in the one-at-a-time view.
  const voice = useVoiceCommands({
    // Not while GBoy is reading aloud, or while the Done dialog is open.
    paused: Boolean(speech.speaking) || Boolean(ending),
    // Returns the confirmation shown under the step ("Timer: 10:00").
    onCommand: (command, detail) => {
      if (command === 'done') {
        speech.stop()
        setEnding('choose')
        return 'Done cooking?'
      }
      if (command === 'next') {
        next()
        return current >= steps.length - 1 ? 'Finishing up' : 'Next step'
      }
      if (command === 'previous') {
        goTo(current - 1)
        return 'Previous step'
      }
      if (command === 'close' || command === 'stop') {
        const now = Date.now()
        const all = getTimers()
        const ringing = all.filter((timer) => timer.endAt && timer.endAt <= now)
        if (ringing.length) {
          ringing.forEach((timer) => removeTimer(timer.id))
          return ringing.length === 1 ? 'Timer closed' : `${ringing.length} timers closed`
        }
        if (command === 'stop') return null
        if (all.length === 1) {
          removeTimer(all[0].id)
          return `Cancelled the ${formatClock(remainingSeconds(all[0], now))} timer`
        }
        return all.length ? 'More than one timer is running. Tap × on the one to cancel.' : 'No timers running'
      }
      if (!step) return null
      if (command === 'check') {
        setProgress((state) => ({ steps: state.steps.includes(step.index) ? state.steps : [...state.steps, step.index] }))
        return `Step ${step.number} checked off`
      }
      if (command === 'read') {
        speech.speak(`one-${current}`, [step.text, ...step.notes].join(' '))
        return 'Reading the step'
      }
      if (command === 'timer') {
        // Only an explicit length; never a guess from the step's text.
        if (!detail.seconds) return 'Say how long, like “start timer 10”'
        startTimer({ seconds: detail.seconds, label: `Step ${step.number} · ${formatClock(detail.seconds)}`, recipeId: recipe.id, recipeTitle: recipe.title })
        return `Timer started: ${formatClock(detail.seconds)}`
      }
      return null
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

  const oneStep = !step ? null : (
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
          <button type="button" onClick={voice.toggle} aria-pressed={voice.on} aria-label={voice.on ? 'Turn off voice commands' : 'Turn on voice commands'} title={voice.on ? 'Turn off voice commands' : 'Voice commands: say “next”, “back”, “start timer 10” or “done”'} className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition ${voice.on ? 'bg-coral text-white shadow-sm' : 'text-forest/70 ring-1 ring-forest/12 hover:bg-cream'}`}>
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
      {(voice.on || voice.state === 'denied') && <VoiceStatus voice={voice} />}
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
    // Wide screens: the page itself doesn't scroll. The header stays put and the
    // ingredients and steps are side-by-side panes that each scroll on their own.
    <div className="relative min-h-screen bg-cream text-forest lg:flex lg:h-dvh lg:min-h-0 lg:flex-col lg:overflow-hidden">
      <header className="sticky top-0 z-30 shrink-0 border-b border-forest/8 bg-cream/95 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-8 lg:px-12">
          {/* Title row; on narrow screens the controls wrap below it. */}
          <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
            <button type="button" onClick={() => setEnding('choose')} title="Finish, come back later, or cancel" className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold shadow-sm transition ${allDone ? 'bg-gold text-forest ring-4 ring-gold/30 hover:bg-gold/90' : 'bg-forest text-white hover:bg-forest-light'}`}>
              <Icon name={allDone ? 'check' : 'close'} className="size-4" /> Done
            </button>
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
          {hasProgress(progress) && (
            <ConfirmButton onConfirm={() => { startOver(); setShowResume(false) }} confirmLabel="Tap again to clear" className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition">
              <Icon name="restart" className="size-4" /> Start over
            </ConfirmButton>
          )}
          <TimerMenu onStart={(seconds, label) => startTimer({ seconds, label, recipeId: recipe.id, recipeTitle: recipe.title })} />
          <VoiceMenu speech={speech} />
          {/* The screen stays on silently; this only shows when the browser let go of the lock. */}
          {wakeLock.state === 'off' && (
            <button type="button" onClick={wakeLock.retry} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-forest/70 ring-1 ring-forest/15 transition hover:bg-white">
              <Icon name="sun" className="size-4" /> Keep screen on
            </button>
          )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-36 pt-5 sm:px-8 lg:flex lg:min-h-0 lg:w-full lg:flex-1 lg:flex-col lg:px-12 lg:pb-0">
        {showResume && hasProgress(progress) && (
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl bg-gold-pale/70 px-4 py-3 text-sm text-forest ring-1 ring-gold/40" role="status">
            <p className="min-w-0 flex-1">
              <strong className="font-semibold">Picking up where you left off</strong>
              <span className="text-forest/65"> · {doneCount} of {steps.length} steps done{progress.ingredients.length ? `, ${progress.ingredients.length} ingredients gathered` : ''}, {formatSince(resumedAt)}</span>
            </p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => { startOver(); setShowResume(false) }} className="rounded-full bg-forest px-4 py-2 text-sm font-semibold text-white transition hover:bg-forest-light">Start fresh</button>
              <button type="button" onClick={() => setShowResume(false)} className="rounded-full px-3.5 py-2 text-sm font-semibold text-forest/70 ring-1 ring-forest/15 transition hover:bg-white">Keep going</button>
            </div>
          </div>
        )}
        <div className="mb-4 flex rounded-full bg-white p-1 shadow-sm ring-1 ring-forest/8 lg:hidden" role="group" aria-label="Show">
          {[['ingredients', `Ingredients (${ingredientCount})`], ['steps', `Steps${steps.length ? ` (${doneCount}/${steps.length})` : ''}`]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={panel === value} onClick={() => setPanel(value)} className={`flex-1 rounded-full px-4 py-2.5 text-sm font-semibold transition ${panel === value ? 'bg-forest text-white' : 'text-forest/65'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-6 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div ref={ingredientsColumn} className={`${panel === 'ingredients' ? '' : 'hidden'} lg:relative lg:block lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-8`}>{ingredientsPanel}</div>
          {/* Extra room at the bottom so the timer tray never covers the last step. */}
          <div className={`${panel === 'steps' ? '' : 'hidden'} lg:relative lg:block lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pb-40`}>{stepsPanel}</div>
        </div>
      </main>
      {ending && (
        <DoneDialog
          recipe={recipe}
          stage={ending}
          setStage={setEnding}
          userId={userId}
          onRated={onRated}
          onClose={() => setEnding(null)}
          onLater={leave}
          onCancelCooking={() => {
            startOver()
            leave()
          }}
          onFinished={(totals) => {
            onCooked?.(recipe.id, totals)
            startOver()
            leave()
          }}
        />
      )}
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
