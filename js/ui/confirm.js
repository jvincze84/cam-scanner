import { S } from '../strings.js';
import { $ } from './dom.js';

export function confirmDialog(message, { confirm, cancel = S.cancel }) {
  const dialog = $('#confirm-dialog');
  if (dialog.open) dialog.close('cancel');
  $('.confirm-text', dialog).textContent = message;
  $('[value="ok"]', dialog).textContent = confirm;
  $('[value="cancel"]', dialog).textContent = cancel;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}
