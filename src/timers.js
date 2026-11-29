// Kitchen timers for cooking mode. They live outside any page, so a timer
// keeps running while you look at another recipe, and they're saved with
// their end time, so a reload or a trip to the background doesn't lose them.
// When one finishes: a repeating beep, a vibration (Android), and a
// notification if GBoy is in the background and notifications are allowed.
import { useEffect, useState } from 'react'

const storageKey = 'gboy-timers'
const listeners = new Set()
let timers = load()

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

function commit(next) {
  timers = next
  localStorage.setItem(storageKey, JSON.stringify(timers))
  listeners.forEach((listener) => listener(timers))
}

const update = (id, change) => commit(timers.map((timer) => (timer.id === id ? { ...timer, ...change(timer) } : timer)))

// The current timers (for voice commands, which act outside React).
export function getTimers() {
  return timers
}

export function remainingSeconds(timer, now = Date.now()) {
  return timer.endAt ? (timer.endAt - now) / 1000 : timer.remaining
}

// label: what the timer is for ("Step 3 · 25-30 minutes").
export function startTimer({ seconds, label, recipeId, recipeTitle }) {
  unlockAudio()
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  commit([...timers, { id, seconds, label, recipeId, recipeTitle, endAt: Date.now() + seconds * 1000, remaining: seconds, alerted: false }])
}

export function pauseTimer(id) {
  update(id, (timer) => ({ remaining: Math.max(0, remainingSeconds(timer)), endAt: null }))
}

export function resumeTimer(id) {
  unlockAudio()
  update(id, (timer) => ({ endAt: Date.now() + timer.remaining * 1000 }))
}

export function addMinute(id) {
  update(id, (timer) => (timer.endAt
    ? { endAt: Math.max(timer.endAt, Date.now()) + 60_000, alerted: false }
    : { remaining: Math.max(0, timer.remaining) + 60 }))
  stopAlarmIfQuiet()
}

export function removeTimer(id) {
  commit(timers.filter((timer) => timer.id !== id))
  stopAlarmIfQuiet()
}

// Re-renders every second while any timer is running.
export function useTimers() {
  const [state, setState] = useState(timers)
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    listeners.add(setState)
    return () => listeners.delete(setState)
  }, [])
  const running = state.some((timer) => timer.endAt)
  useEffect(() => {
    if (!running) return undefined
    const tick = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(tick)
  }, [running])
  return { timers: state, now }
}

// Rings for timers that have reached zero (called by the timer tray).
export function checkFinished(now = Date.now()) {
  const finished = timers.filter((timer) => timer.endAt && timer.endAt <= now && !timer.alerted)
  if (!finished.length) return
  commit(timers.map((timer) => (finished.includes(timer) ? { ...timer, alerted: true } : timer)))
  startAlarm()
  navigator.vibrate?.([400, 200, 400, 200, 400])
  for (const timer of finished) notify(timer)
}

// Sound. Browsers only allow audio after a tap, so starting a timer
// "unlocks" an AudioContext that the alarm reuses later.
let audio
let alarm

function unlockAudio() {
  const Context = window.AudioContext || window.webkitAudioContext
  if (!Context) return
  audio ||= new Context()
  if (audio.state === 'suspended') audio.resume().catch(() => {})
}

function beep(at, frequency) {
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  oscillator.type = 'sine'
  oscillator.frequency.value = frequency
  gain.gain.setValueAtTime(0.0001, at)
  gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(at)
  oscillator.stop(at + 0.3)
}

function ring() {
  if (!audio) return
  if (audio.state === 'suspended') audio.resume().catch(() => {})
  const start = audio.currentTime + 0.05
  ;[0, 0.35, 0.7].forEach((offset, index) => beep(start + offset, index === 2 ? 1175 : 880))
}

function startAlarm() {
  if (alarm) return
  ring()
  let rings = 1
  // Rings every 2 seconds for up to a minute, or until dismissed.
  alarm = setInterval(() => {
    if (++rings > 30) stopAlarm()
    else ring()
  }, 2000)
}

export function stopAlarm() {
  clearInterval(alarm)
  alarm = null
}

function stopAlarmIfQuiet() {
  if (!timers.some((timer) => timer.alerted && timer.endAt && timer.endAt <= Date.now())) stopAlarm()
}

// Notifications, only when GBoy isn't on screen (the tray covers the rest).
export function notificationState() {
  return 'Notification' in window ? Notification.permission : 'unsupported'
}

export async function requestNotifications() {
  if (!('Notification' in window)) return 'unsupported'
  return Notification.requestPermission()
}

async function notify(timer) {
  if (notificationState() !== 'granted' || document.visibilityState === 'visible') return
  const title = 'Timer done'
  const options = { body: `${timer.recipeTitle}: ${timer.label}`, tag: timer.id, icon: 'pwa-192x192.png', requireInteraction: true }
  try {
    // Installed apps (and iOS) need the service worker to show notifications.
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) await registration.showNotification(title, options)
    else new Notification(title, options)
  } catch {
    // Notifications are a bonus; the tray and alarm still show the timer.
  }
}
