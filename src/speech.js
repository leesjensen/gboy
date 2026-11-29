// Read-aloud for cooking mode, using the device's own text-to-speech voices
// (free, and it works offline). The browser's default voice is often an old
// robotic one, so English voices are ranked and the best is used unless the
// person picks another; the choice is remembered on this device.
import { useEffect, useState } from 'react'
import { useOnlineStatus } from './offline.js'

const voiceKey = 'gboy-voice'

// Names that signal a high-quality voice on Apple, Android, Chrome and Edge.
const qualityPattern = /premium|enhanced|natural|neural|wavenet|studio|journey|siri/i
// Apple's novelty and old formant voices, which sound robotic or silly.
const noveltyNames = new Set([
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'deranged', 'good news', 'hysterical',
  'jester', 'organ', 'pipe organ', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox', 'fred', 'junior',
  'ralph', 'kathy', 'princess', 'grandma', 'grandpa', 'rocko', 'shelley', 'flo', 'eddy', 'reed', 'sandy',
])
// Apple voices that sound natural even without "Enhanced" in the name.
const goodNames = /^(ava|zoe|samantha|allison|evan|nathan|joelle|noelle|susan|tom|serena|daniel|karen|moira|tessa)\b/i

function baseName(voice) {
  return voice.name.replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase()
}

export function isHighQuality(voice) {
  return qualityPattern.test(voice.name) || /^google\b/i.test(voice.name)
}

// Higher is better. Exported for testing.
export function voiceScore(voice, preferredLang = 'en-US') {
  if (!/^en(-|_|$)/i.test(voice.lang)) return -Infinity
  if (noveltyNames.has(baseName(voice))) return -100
  let score = 0
  if (qualityPattern.test(voice.name)) score += 50
  if (/^google\b/i.test(voice.name)) score += 30
  if (goodNames.test(voice.name)) score += 15
  if (voice.lang.replace('_', '-').toLowerCase() === preferredLang.toLowerCase()) score += 10
  if (voice.localService) score += 3 // keeps working offline
  if (voice.default) score += 1
  return score
}

// English voices, best first.
export function rankVoices(voices, preferredLang = 'en-US') {
  return voices
    .map((voice) => ({ voice, score: voiceScore(voice, preferredLang) }))
    .filter((item) => item.score > -Infinity)
    .sort((a, b) => b.score - a.score || a.voice.name.localeCompare(b.voice.name))
    .map((item) => item.voice)
}

export function voiceLabel(voice) {
  const region = { 'en-us': 'US', 'en-gb': 'UK', 'en-au': 'Australia', 'en-ie': 'Ireland', 'en-in': 'India', 'en-za': 'South Africa', 'en-ca': 'Canada', 'en-nz': 'New Zealand' }[voice.lang.replace('_', '-').toLowerCase()]
  return region ? `${voice.name} · ${region}` : voice.name
}

// Where this device keeps its better voices.
export function voiceDownloadTip() {
  const agent = navigator.userAgent
  const apple = /iphone|ipad|ipod/i.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (apple) return 'For a more natural voice, open Settings → Accessibility → Spoken Content → Voices → English and download an “Enhanced” or “Premium” voice (Ava or Zoe sound great). Then reopen GBoy.'
  if (/android/i.test(agent)) return 'For a more natural voice, open Settings → Text-to-speech output, choose Google’s speech engine, and install its high-quality English voice data. Then reopen GBoy.'
  if (/mac/i.test(agent)) return 'For a more natural voice, open System Settings → Accessibility → Spoken Content → System voice → Manage Voices and download a Premium or Enhanced English voice.'
  if (/windows/i.test(agent)) return 'In Microsoft Edge, the “Natural” voices sound best. In Windows Settings → Time & language → Speech you can add more voices.'
  return 'Your device’s settings may offer more natural voices to download.'
}

function loadVoices() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis.getVoices() : []
}

// Voices arrive asynchronously in some browsers (voiceschanged).
function useVoices() {
  const [voices, setVoices] = useState(loadVoices)
  useEffect(() => {
    if (!('speechSynthesis' in window)) return undefined
    const update = () => setVoices(loadVoices())
    window.speechSynthesis.addEventListener?.('voiceschanged', update)
    const retry = setTimeout(update, 500)
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', update)
      clearTimeout(retry)
    }
  }, [])
  return voices
}

// { supported, speaking, speak(id, text), stop(), voices, voice, chooseVoice, preview }
export function useSpeech() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const allVoices = useVoices()
  const voices = rankVoices(allVoices, navigator.language?.startsWith('en') ? navigator.language : 'en-US')
  const [chosen, setChosen] = useState(() => localStorage.getItem(voiceKey))
  const online = useOnlineStatus()
  const preferred = voices.find((item) => item.voiceURI === chosen) || voices[0] || null
  // Some voices (Chrome's "Google …" ones) stream from the internet and go
  // silent offline, so use the best voice installed on the device instead.
  const voice = !online && preferred && !preferred.localService
    ? voices.find((item) => item.localService && voiceScore(item) > -100) || preferred
    : preferred
  const [speaking, setSpeaking] = useState(null)

  useEffect(() => () => supported && window.speechSynthesis.cancel(), [supported])

  function say(id, text, withVoice = voice) {
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    if (withVoice) {
      utterance.voice = withVoice
      utterance.lang = withVoice.lang
    }
    utterance.rate = 0.95
    utterance.onend = () => setSpeaking((current) => (current === id ? null : current))
    utterance.onerror = utterance.onend
    setSpeaking(id)
    window.speechSynthesis.speak(utterance)
  }

  function speak(id, text) {
    if (!supported) return
    if (speaking === id) {
      stop()
      return
    }
    say(id, text)
  }

  // Only touches speechSynthesis when something is being read: on iPhone,
  // cancel() switches the audio over to playback, which can leave voice
  // commands (speech recognition) deaf.
  function stop() {
    if (supported && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) window.speechSynthesis.cancel()
    setSpeaking(null)
  }

  function chooseVoice(next) {
    localStorage.setItem(voiceKey, next.voiceURI)
    setChosen(next.voiceURI)
  }

  function preview(next) {
    if (supported) say(`preview-${next.voiceURI}`, 'Preheat the oven to 350 degrees, and grease a nine by thirteen inch pan.', next)
  }

  return { supported, speaking, speak, stop, voices, voice, chooseVoice, preview }
}
