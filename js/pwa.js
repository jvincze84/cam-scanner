// Service worker registration, update + install prompt, session / connectivity probe.
import { APP_VERSION } from './version.js';
import { PROBE_MIN_INTERVAL_MS } from './config.js';
import { S } from './strings.js';
import { log } from './log.js';
import { store } from './store.js';
import { showBanner, hideBanner } from './ui/toast.js';
import { confirmDialog } from './ui/confirm.js';

const state = { probe: 'unknown', probeAt: null, updateError: null, installPrompt: null, registration: null };
const installListeners = new Set();
let lastProbe = 0;
let unloadAllowed = false;
let reloadRequested = false;

export const isUnloadAllowed = () => unloadAllowed;

async function reloadWithWarning(reload) {
  const unsaved = store.count();
  if (unsaved > 0) {
    const ok = await confirmDialog(S.unsavedWarning(unsaved), { confirm: S.reloadAnyway });
    if (!ok) return;
  }
  unloadAllowed = true;
  reload();
}

export function showSessionBanner() {
  showBanner('session', S.sessionExpired, S.signIn, () => reloadWithWarning(() => location.reload()));
}

export function showUpdateBanner() {
  showBanner('update', S.updateAvailable, S.reload, () =>
    reloadWithWarning(() => {
      const waiting = state.registration?.waiting;
      if (!waiting) return location.reload();
      reloadRequested = true;
      waiting.postMessage('skipWaiting');
    }),
  );
}

async function updateRegistration() {
  try {
    await state.registration?.update();
    state.updateError = null;
  } catch (error) {
    state.updateError = `${error.name}: ${error.message}`;
    log.warn('sw.update', error);
  }
}

// -> 'online' | 'auth-expired' | 'offline' | 'error'
export async function probe({ force = false } = {}) {
  if (!force && Date.now() - lastProbe < PROBE_MIN_INTERVAL_MS) return state.probe;
  lastProbe = Date.now();
  let result;
  let remoteVersion = null;
  try {
    const res = await fetch('version.json', { cache: 'no-store', redirect: 'manual' });
    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) result = 'auth-expired';
    else if (res.ok) {
      try {
        remoteVersion = (await res.json()).version;
        result = 'online';
      } catch {
        result = 'auth-expired'; // a 200 login page instead of JSON
      }
    } else result = 'error';
  } catch {
    result = 'offline';
  }
  if (result !== state.probe) log.info('probe', { result });
  state.probe = result;
  state.probeAt = new Date().toISOString();
  if (result === 'auth-expired') showSessionBanner();
  else if (result === 'online') {
    hideBanner('session');
    if (remoteVersion && remoteVersion !== APP_VERSION) await updateRegistration();
  }
  return result;
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const container = navigator.serviceWorker;
  container.addEventListener('controllerchange', () => {
    if (!reloadRequested) return;
    reloadRequested = false;
    location.reload();
  });
  try {
    const registration = await container.register('sw.js');
    state.registration = registration;
    const watch = (worker) => {
      if (!worker) return;
      const check = () => {
        if (worker.state === 'installed' && container.controller) showUpdateBanner();
        if (worker.state === 'redundant') log.warn('sw.redundant');
      };
      worker.addEventListener('statechange', check);
      check();
    };
    if (registration.waiting && container.controller) showUpdateBanner();
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
  } catch (error) {
    state.updateError = `${error.name}: ${error.message}`;
    log.warn('sw.register', error);
  }
}

export const canInstall = () => Boolean(state.installPrompt);
export const onInstallChange = (listener) => installListeners.add(listener);

export async function promptInstall() {
  const event = state.installPrompt;
  if (!event) return;
  state.installPrompt = null;
  installListeners.forEach((l) => l());
  await event.prompt();
  log.info('install.choice', { outcome: (await event.userChoice)?.outcome });
}

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function iosInstallHint() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios || isStandalone()) return;
  try {
    if (localStorage.getItem('iosHintShown')) return;
    localStorage.setItem('iosHintShown', '1');
  } catch {
    return;
  }
  showBanner('ios', S.iosInstallHint, S.dismiss, () => hideBanner('ios'));
}

export async function init() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.installPrompt = e;
    installListeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    installListeners.forEach((l) => l());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') probe();
  });
  iosInstallHint();
  await registerServiceWorker();
  await probe({ force: true });
}

export function getState() {
  const reg = state.registration;
  return {
    serviceWorker: !reg ? 'none' : reg.waiting ? 'waiting' : reg.installing ? 'installing' : reg.active ? 'active' : 'none',
    controlled: Boolean(navigator.serviceWorker?.controller),
    controllerScript: navigator.serviceWorker?.controller?.scriptURL.split('/').pop() ?? null,
    updateError: state.updateError,
    probe: state.probe,
    probeAt: state.probeAt,
    installPromptAvailable: canInstall(),
    standalone: isStandalone(),
  };
}
