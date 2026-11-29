// Hands-free cooking: listens for a few short spoken commands ("next",
// "back", "done", "read it", "start timer"). It pauses while GBoy reads aloud,
// so it never hears its own voice (which is also why there is no "stop") using the browser's speech
// recognition. Chrome sends the audio to Google to recognize it, so it needs a
// connection; Safari on iPhone and iPad uses Apple's. Firefox has none.
import { useEffect, useRef, useState } from 'react'

const Recognition = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : undefined

export const voiceCommandsSupported = Boolean(Recognition)

// Phrases for each command. Only short utterances count (see parseCommand),
// so kitchen conversation ("the cake is done already, right?") is ignored.
const commands = [
  ['previous', /\b(previous|go back|back|last step)\b/],
  ['next', /\b(next|go on|forward|continue|keep going)\b/],
  ['done', /\b(mark (it |this |that |the step |step )?(done|complete|finished)|done|finished|complete|check (it |that )?off)\b/],
  ['timer', /\b(start (the |a )?timer|set (the |a )?timer|timer)\b/],
  ['read', /\b(read|repeat|again|say that|what was that|pardon)\b/],
]

// "Next step" -> "next"; returns null for anything that isn't a command.
export function parseCommand(transcript) {
  const text = transcript.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text || text.split(' ').length > 5) return null
  const found = commands.find(([, pattern]) => pattern.test(text))
  return found ? found[0] : null
}

function words(transcript) {
  return transcript.toLowerCase().replace(/[^a-z' ]+/g, ' ').trim().split(/\s+/).filter(Boolean)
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
  const handler = useRef(onCommand)
  handler.current = onCommand

  const note = (text) => {
    const time = new Date().toLocaleTimeString(undefined, { hour12: false })
    setLog((current) => [...current.slice(-(logLimit - 1)), `${time} ${text}`])
  }

  useEffect(() => {
    if (!wanted || !Recognition) return undefined
    if (paused) {
      setState('paused')
      note('paused (reading aloud)')
      return undefined
    }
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
        if (active && !failed) setState('listening')
      }
      recognition.onaudiostart = () => note('microphone on')
      recognition.onsoundstart = () => note('sound detected')
      recognition.onspeechstart = () => note('speech detected')
      recognition.onspeechend = () => note('speech ended')
      recognition.onnomatch = () => note('no match (speech not recognized)')
      recognition.onresult = (event) => {
        failed = false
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
          if (command) {
            consumed[index] = main.length
            setHeard({ command, at: Date.now() })
            handler.current(command)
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
      document.removeEventListener('visibilitychange', onVisibility)
      if (recognition) {
        recognition.onend = null
        recognition.abort()
      }
    }
  }, [wanted, paused])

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
    heard: heard?.command || null,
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
  }
}
