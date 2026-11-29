// The app's version and "check for updates". GBoy is a PWA whose service
// worker (vite-plugin-pwa, autoUpdate) normally picks up a new version on its
// own and reloads; browsers only look now and then, though, so the footer can
// ask it to look right away. version.json, written by each build and not
// cached by the service worker, says what is published.
import { registerSW } from 'virtual:pwa-register'

// { version: '22c631c', builtAt: ISO time }, from vite.config.js.
export const build = __GBOY_BUILD__ // eslint-disable-line no-undef

let registration
let updateServiceWorker

// Called once from src/main.jsx.
export function startServiceWorker() {
  updateServiceWorker = registerSW({
    immediate: true,
    onRegisteredSW: (url, found) => {
      registration = found
    },
  })
}

export function formatBuild(info = build) {
  const when = new Date(info.builtAt)
  const date = when.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const time = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${date}, ${time} · ${info.version}`
}

async function publishedBuild() {
  try {
    const response = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

// Returns { status, latest } where status is:
//   'current'  this is the published version
//   'updating' a new version is downloading; the page reloads when it's ready
//   'newer'    a newer version is published but hasn't reached this device
//              yet (the host can take a few minutes to serve it everywhere)
//   'offline'  couldn't check
//   'dev'      no service worker (npm run dev)
export async function checkForUpdate() {
  if (navigator.onLine === false) return { status: 'offline' }
  const latest = await publishedBuild()
  if (!registration) return { status: latest ? (latest.version === build.version ? 'current' : 'newer') : 'dev', latest }
  try {
    await registration.update()
  } catch {
    if (!latest) return { status: 'offline' }
  }
  if (registration.waiting) {
    updateServiceWorker?.(true)
    return { status: 'updating', latest }
  }
  if (registration.installing) return { status: 'updating', latest }
  if (latest && latest.version !== build.version && latest.builtAt > build.builtAt) return { status: 'newer', latest }
  return { status: 'current', latest }
}
