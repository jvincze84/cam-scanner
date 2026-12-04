// Screen switching + history, so the Android back button / iOS back swipe work.
// A "modal" route (dialog) is shown on top of the current screen.
const routes = new Map();
let screen = null; // visible screen: {name, params}
let modal = null; // open modal route: {name, params}

export function register(name, { element, modal: isModal = false, onShow, onHide } = {}) {
  routes.set(name, { element, isModal, onShow, onHide });
}

export const current = () => modal?.name ?? screen?.name;

function apply(name, params = {}) {
  const route = routes.get(name) ?? routes.get('home');
  if (modal) {
    const closing = modal;
    modal = null;
    routes.get(closing.name).onHide?.();
  }
  if (route.isModal) {
    if (!screen) apply('home');
    modal = { name, params };
    route.onShow?.(params);
    return;
  }
  const same = screen?.name === name && JSON.stringify(screen.params) === JSON.stringify(params);
  if (same) return;
  if (screen) routes.get(screen.name).onHide?.();
  screen = { name: routes.has(name) ? name : 'home', params };
  for (const [key, r] of routes) {
    if (!r.isModal && r.element) r.element.hidden = key !== screen.name;
  }
  route.onShow?.(params);
}

const depth = () => history.state?.depth ?? 0;

export function show(name, params = {}) {
  history.pushState({ screen: name, params, depth: depth() + 1 }, '');
  apply(name, params);
}

export function replace(name, params = {}) {
  history.replaceState({ screen: name, params, depth: depth() }, '');
  apply(name, params);
}

export function back() {
  if (depth() > 0) history.back();
  else replace('home');
}

export function start() {
  window.addEventListener('popstate', (e) => apply(e.state?.screen ?? 'home', e.state?.params ?? {}));
  history.replaceState({ screen: 'home', params: {}, depth: 0 }, '');
  apply('home');
}
