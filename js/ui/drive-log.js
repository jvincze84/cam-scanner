// The console shown while something is copied to Google Drive (SPEC §7.3): lines as they arrive.
import { DRIVE_LOG_LINES } from '../config.js';

export function driveLog(pre) {
  let lines = [];
  const render = () => {
    const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 8;
    pre.textContent = lines.join('\n');
    if (atEnd) pre.scrollTop = pre.scrollHeight;
  };
  return {
    clear() {
      lines = [];
      pre.textContent = '';
      pre.hidden = true;
    },
    add(text) {
      pre.hidden = false;
      lines.push(text);
      if (lines.length > DRIVE_LOG_LINES) lines = lines.slice(-DRIVE_LOG_LINES);
      render();
      pre.scrollTop = pre.scrollHeight;
    },
  };
}
