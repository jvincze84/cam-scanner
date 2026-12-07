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

// "a.pdf", 2 -> "a-2.pdf"; "a.zip", 2 -> "a-2.zip"
export function numberedFileName(name, n) {
  const ext = /\.(pdf|zip)$/i.exec(name)?.[1].toLowerCase() ?? 'pdf';
  return name.replace(/(\.(pdf|zip))?$/i, `-${n}.${ext}`);
}

// "a.pdf" -> "a.zip": the editable copy of a document has the PDF's name (SPEC §7.4).
export const archiveName = (pdfName) => pdfName.replace(/(\.pdf)?$/i, '.zip');

export function formatDateTime(date) {
  return `${datePart(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function defaultDocName(date = new Date()) {
  return `Scan ${formatDateTime(date)}`;
}

// nginx autoindex JSON -> [{name, size, date, zip}], newest first. One row per document: its PDF,
// with zip = {name, size} of the editable copy of the same name (or null); a ZIP without a PDF is
// a row of its own (name = the ZIP, zip = itself). Other files are ignored.
export function parseListing(entries) {
  const files = entries.filter((e) => e.type === 'file' && /\.(pdf|zip)$/i.test(e.name));
  const base = (name) => name.replace(/\.(pdf|zip)$/i, '');
  const zips = new Map(files.filter((e) => /\.zip$/i.test(e.name)).map((e) => [base(e.name), e]));
  const rows = files
    .filter((e) => /\.pdf$/i.test(e.name))
    .map((e) => {
      const zip = zips.get(base(e.name));
      zips.delete(base(e.name));
      return { name: e.name, size: e.size, date: new Date(e.mtime), zip: zip ? { name: zip.name, size: zip.size } : null };
    });
  for (const zip of zips.values()) rows.push({ name: zip.name, size: zip.size, date: new Date(zip.mtime), zip: { name: zip.name, size: zip.size } });
  return rows.sort((a, b) => b.date - a.date || b.name.localeCompare(a.name));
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
