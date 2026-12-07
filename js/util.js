// Pure helpers (no DOM) – unit tested in Node.
const pad = (n) => String(n).padStart(2, '0');
const datePart = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function uid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function makeFileName(date = new Date()) {
  return `${datePart(date)}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.pdf`;
}

// "a.pdf", 2 -> "a-2.pdf"
export function numberedFileName(name, n) {
  return name.replace(/(\.pdf)?$/i, `-${n}.pdf`);
}

export function formatDateTime(date) {
  return `${datePart(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function defaultDocName(date = new Date()) {
  return `Scan ${formatDateTime(date)}`;
}

// nginx autoindex JSON -> [{name, size, date}], PDF files only, newest first.
export function parseListing(entries) {
  return entries
    .filter((e) => e.type === 'file' && /\.pdf$/i.test(e.name))
    .map((e) => ({ name: e.name, size: e.size, date: new Date(e.mtime) }))
    .sort((a, b) => b.date - a.date || b.name.localeCompare(a.name));
}

// One line of the Drive log (SPEC §7.3): { done: true, ok, reason } for the last line
// ("::done ok" / "::done error <reason>"), otherwise { text }.
export function parseDriveLine(line) {
  const found = /^::done (ok|error)(?: (.*))?$/.exec(line);
  if (!found) return { text: line };
  return { done: true, ok: found[1] === 'ok', reason: found[2] ?? '' };
}

export function sanitizeFileName(name, fallback = 'scan') {
  let base = String(name ?? '')
    .replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, '-')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
    .trim();
  if (!base) base = fallback;
  return `${base}.pdf`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
