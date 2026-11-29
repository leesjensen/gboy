// Hands-free cooking: listens for a few short spoken commands ("next",
// "back", "check it off", "done", "read it", "start timer 10") using the
// browser's speech recognition. It pauses while GBoy reads aloud, so it never
// hears its own voice (which is also why there is no "stop"). Chrome sends
// the audio to Google to recognize it, so it needs a connection; Safari on
// iPhone and iPad uses Apple's. Firefox has none.
import { useEffect, useRef, useState } from 'react'
import { findDurations } from './cooking.js'

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined

export const voiceCommandsSupported = Boolean(Recognition)

// Phrases for each command, checked in order. Only short utterances count
// (see parseCommand), so kitchen conversation ("the cake is done already,
// right?") is ignored.
//   check: check off the current step and stay on it
//   done:  finished cooking (opens the Done dialog)
//   close: dismiss a ringing timer, or cancel the only running one. Comes
//          before "timer", which matches any phrase with "timer" in it.
//   stop:  a bare "stop" (or "quiet") only silences a ringing timer.
const commands = [
  ['close', /\b((close|dismiss|cancel|clear|end|stop|silence|turn off|kill)( the| that| this| my)? (timer|alarm|beeping|beeper)s?|(timer|alarm)s? off)\b/],
  ['stop', /^(ok(ay)? )?(stop|quiet|be quiet|shush|hush|stop it|stop that|enough)( please)?$/],
  ['timer', /\b(start|set)? ?(the |a |an )?([a-z0-9. -]+ )?timer\b/],
  ['previous', /\b(previous|go back|back|last step)\b/],
  ['next', /\b(next|go on|forward|continue|keep going)\b/],
  ['check', /\b(mark (it |this |that |the step |step )?(done|complete|finished)|check (it |that |this |the step |step )?off|step (is )?(done|complete))\b/],
  ['done', /\b(done|finished|all done|i'm done|i am done|finish cooking|we're done)\b/],
  ['read', /\b(read|repeat|again|say that|what was that|pardon)\b/],
]

function normalize(transcript) {
  return transcript.toLowerCase().replace(/[^a-z0-9.' -]+/g, ' ').replace(/\s+/g, ' ').trim()
}

// "Next step" -> "next"; returns null for anything that isn't a command.
// Timer phrases may be longer ("set a timer for 1 hour 30 minutes").
export function parseCommand(transcript) {
  const text = normalize(transcript)
  if (!text) return null
  const count = text.split(' ').length
  const found = commands.find(([, pattern]) => pattern.test(text))
  if (!found || count > (found[0] === 'timer' ? 9 : 5)) return null
  return found[0]
}

const spokenNumbers = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  'twenty-five': 25, thirty: 30, 'thirty-five': 35, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, ninety: 90,
}

// Seconds for a spoken timer: "start timer 10" (minutes when no unit is
// said), "set a timer for 1 hour 30 minutes", "start a 45 second timer".
// Returns null when no time was said.
export function parseTimerSeconds(transcript) {
  const text = normalize(transcript).replace(/\b(minute|hour|second)-/g, '$1 ')
  const withUnit = findDurations(text)[0]
  if (withUnit) return withUnit.seconds
  const number = text.match(/\b(\d+(?:\.\d+)?)\b/)?.[1] ?? text.split(/\s+/).find((word) => word in spokenNumbers)
  if (number == null) return null
  const minutes = Number(number) || spokenNumbers[number]
  return minutes > 0 && minutes <= 48 * 60 ? Math.round(minutes * 60) : null
}

function words(transcript) {
  return normalize(transcript).split(' ').filter(Boolean)
}

const logLimit = 60

// state: 'off' | 'listening' | 'paused' | 'denied' | 'offline' | 'unsupported'.
// paused: true while GBoy itself is talking, so it doesn't hear itself.
// Besides acting on commands it reports what it hears (hearing) and keeps a
// short log of recognition events, so "it says Listening but nothing
// happens" can be told apart: no sound reaching it, speech heard but not
// matched, or errors.
export function useVoiceCommands({ onCommand, paused = false }) {
  const [wanted, setWanted] = useState(false)
  const [state, setState] = useState(voiceCommandsSupported ? 'off' : 'unsupported')
  const [heard, setHeard] = useState(null)
  const [hearing, setHearing] = useState('')
  const [log, setLog] = useState([])
  const [restarts, setRestarts] = useState(0)
  const handler = useRef(onCommand)
  handler.current = onCommand
  // Pausing doesn't stop recognition: iPhone Safari often goes deaf when it is
  // stopped and started again from code. While paused, what it hears is
  // skipped instead.
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const note = (text) => {
    const time = new Date().toLocaleTimeString(undefined, { hour12: false })
    setLog((current) => [...current.slice(-(logLimit - 1)), `${time} ${text}`])
  }

  useEffect(() => {
    if (!wanted) return
    setState(paused ? 'paused' : 'listening')
    note(paused ? 'paused (reading aloud or Done dialog open)' : 'resumed')
  }, [paused]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!wanted || !Recognition) return undefined
    let active = true
    let restart
    let recognition
    let running = false
    let failed = false
    // Some browsers (Chrome on Android especially) keep adding new speech to
    // the same result ("next … next … back") instead of starting a new one.
    // So for each result, remember how many words were already handled and
    // look only at the words added since.
    let consumed = []
    // Timer commands wait for the person to finish ("start timer" … "10"):
    // they act on a final result, or after a short pause in interim ones.
    let pendingTimer = null
    const act = (command, text, index, length) => {
      consumed[index] = length
      const detail = command === 'timer' ? { seconds: parseTimerSeconds(text) } : {}
      const label = handler.current(command, detail)
      setHeard({ command, label, at: Date.now() })
    }

    const begin = () => {
      if (!active || running || document.visibilityState !== 'visible') return
      running = true
      consumed = []
      recognition = new Recognition()
      recognition.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-US'
      recognition.continuous = true
      recognition.interimResults = true
      recognition.maxAlternatives = 3
      recognition.onstart = () => {
        note(`start (${recognition.lang})`)
        if (active && !failed) setState(pausedRef.current ? 'paused' : 'listening')
      }
      recognition.onaudiostart = () => note('microphone on')
      recognition.onsoundstart = () => note('sound detected')
      recognition.onspeechstart = () => note('speech detected')
      recognition.onspeechend = () => note('speech ended')
      recognition.onnomatch = () => note('no match (speech not recognized)')
      recognition.onresult = (event) => {
        failed = false
        if (pausedRef.current) {
          // Skip (and remember as handled) anything heard while paused.
          for (let index = event.resultIndex; index < event.results.length; index += 1) {
            consumed[index] = words(event.results[index][0]?.transcript || '').length
          }
          return
        }
        setState('listening')
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index]
          const alternatives = [...result].map((alternative) => words(alternative.transcript))
          const main = alternatives[0] || []
          const done = consumed[index] || 0
          const fresh = main.slice(done)
          setHearing(main.slice(-8).join(' '))
          if (!fresh.length) continue
          // Any alternative's new words can match ("next" vs "neck").
          const command = alternatives.map((list) => parseCommand(list.slice(done).join(' '))).find(Boolean)
          note(`${result.isFinal ? 'final' : 'heard'}: “${fresh.join(' ')}”${command ? ` → ${command}` : fresh.length > 5 ? ' (too long, ignored)' : ''}`)
          if (command === 'timer') {
            clearTimeout(pendingTimer)
            const text = fresh.join(' ')
            if (result.isFinal) act(command, text, index, main.length)
            else pendingTimer = setTimeout(() => act(command, text, index, main.length), 1200)
          } else if (command) {
            act(command, fresh.join(' '), index, main.length)
          } else if (result.isFinal || fresh.length > 5) {
            // A finished phrase, or conversation: move past it.
            consumed[index] = main.length
          }
        }
      }
      recognition.onerror = (event) => {
        note(`error: ${event.error}${event.message ? ` (${event.message})` : ''}`)
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          active = false
          setWanted(false)
          setState('denied')
        } else if (event.error === 'network') {
          failed = true
          setState('offline')
        }
      }
      // Browsers end recognition after a pause or a minute; start it again.
      recognition.onend = () => {
        running = false
        note('end')
        // After a network error, try again every few seconds instead of at once.
        if (active) restart = setTimeout(begin, failed ? 5000 : 300)
      }
      try {
        recognition.start()
      } catch (error) {
        running = false
        note(`could not start: ${error.message}`)
        restart = setTimeout(begin, 1000)
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') begin()
      else recognition?.abort()
    }
    begin()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      clearTimeout(restart)
      clearTimeout(pendingTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      if (recognition) {
        recognition.onend = null
        recognition.abort()
      }
    }
  }, [wanted, restarts])

  useEffect(() => {
    if (!wanted && state !== 'denied' && state !== 'unsupported') setState('off')
  }, [wanted, state])

  // The "Heard: next" confirmation fades after a moment.
  useEffect(() => {
    if (!heard) return undefined
    const timer = setTimeout(() => setHeard(null), 1800)
    return () => clearTimeout(timer)
  }, [heard])

  return {
    supported: voiceCommandsSupported,
    on: wanted,
    state,
    // What it last acted on, as a short confirmation ("Next step").
    heard: heard ? heard.label || heard.command : null,
    hearing,
    log,
    // The log as plain text, with the browser, for sharing.
    logText: () => [`GBoy voice commands · ${navigator.userAgent}`, ...log].join('\n'),
    toggle: () => {
      if (!wanted) {
        setLog([])
        setHearing('')
      }
      setWanted((value) => !value)
    },
    stop: () => setWanted(false),
    // Starts listening afresh, from a tap (for when a browser goes deaf).
    restart: () => {
      note('restarted by tap')
      setRestarts((count) => count + 1)
    },
  }
}
