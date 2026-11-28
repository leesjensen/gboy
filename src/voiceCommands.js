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

// state: 'off' | 'listening' | 'paused' | 'denied' | 'offline' | 'unsupported'.
// paused: true while GBoy itself is talking, so it doesn't hear itself.
export function useVoiceCommands({ onCommand, paused = false }) {
  const [wanted, setWanted] = useState(false)
  const [state, setState] = useState(voiceCommandsSupported ? 'off' : 'unsupported')
  const [heard, setHeard] = useState(null)
  const handler = useRef(onCommand)
  handler.current = onCommand

  useEffect(() => {
    if (!wanted || !Recognition) return undefined
    if (paused) {
      setState('paused')
      return undefined
    }
    let active = true
    let restart
    let recognition
    let failed = false
    // Each result is acted on once, as soon as an interim guess is clear.
    const acted = new Set()

    const begin = () => {
      if (!active || document.visibilityState !== 'visible') return
      recognition = new Recognition()
      recognition.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-US'
      recognition.continuous = true
      recognition.interimResults = true
      recognition.maxAlternatives = 3
      recognition.onstart = () => active && !failed && setState('listening')
      recognition.onresult = (event) => {
        failed = false
        setState('listening')
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          if (acted.has(index)) continue
          const result = event.results[index]
          const command = [...result].map((alternative) => parseCommand(alternative.transcript)).find(Boolean)
          if (!command) continue
          acted.add(index)
          setHeard({ command, at: Date.now() })
          handler.current(command)
        }
      }
      recognition.onerror = (event) => {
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
        acted.clear()
        // After a network error, try again every few seconds instead of at once.
        if (active) restart = setTimeout(begin, failed ? 5000 : 300)
      }
      try {
        recognition.start()
      } catch {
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
    toggle: () => setWanted((value) => !value),
    stop: () => setWanted(false),
  }
}
