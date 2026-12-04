import { S } from '../strings.js';

export const $ = (selector, root = document) => root.querySelector(selector);

export function applyStrings(root = document) {
  for (const el of root.querySelectorAll('[data-str]')) el.textContent = S[el.dataset.str];
  for (const el of root.querySelectorAll('[data-str-label]')) el.setAttribute('aria-label', S[el.dataset.strLabel]);
}
