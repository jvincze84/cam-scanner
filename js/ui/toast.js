// Toast (bottom, one at a time) and persistent top banners.
import { TOAST_TIMEOUT_MS } from '../config.js';
import { S } from '../strings.js';
import { $ } from './dom.js';

let timer = null;
let onGone = null;

export function hideToast() {
  clearTimeout(timer);
  $('#toast').hidden = true;
  const callback = onGone;
  onGone = null;
  callback?.();
}

// onClose runs once when the toast disappears without the action being used.
export function toast(message, { action, onAction, onClose, timeout = TOAST_TIMEOUT_MS } = {}) {
  hideToast();
  const box = $('#toast');
  $('.toast-text', box).textContent = message;
  const button = $('.toast-action', box);
  button.hidden = !action;
  button.textContent = action ?? '';
  button.onclick = () => {
    onGone = null;
    hideToast();
    onAction?.();
  };
  onGone = onClose ?? null;
  box.hidden = false;
  timer = setTimeout(hideToast, timeout);
}

export function showBanner(id, message, action, onAction) {
  hideBanner(id);
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.dataset.banner = id;
  banner.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.textContent = message;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = action;
  button.onclick = onAction;
  banner.append(text, button);
  if (id !== 'ios') {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'banner-close';
    close.textContent = '✕';
    close.setAttribute('aria-label', S.dismiss);
    close.onclick = () => banner.remove();
    banner.append(close);
  }
  $('#banners').append(banner);
}

export function hideBanner(id) {
  $(`#banners [data-banner="${id}"]`)?.remove();
}
