import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseListing, numberedFileName, archiveName, makeFileName, sanitizeFileName, defaultDocName, formatBytes, parseDriveLine, uid, debounce } from '../../js/util.js';

const date = new Date(2026, 11, 4, 9, 5, 7);

test('file and document names', () => {
  assert.equal(makeFileName(date), '2026-12-04_09-05-07.pdf');
  assert.equal(defaultDocName(date), 'Scan 2026-12-04 09:05');
});

test('sanitizeFileName', () => {
  assert.equal(sanitizeFileName('invoice'), 'invoice.pdf');
  assert.equal(sanitizeFileName('  a/b\\c:d*e?f"g<h>i|j\u0001.PDF '), 'a-b-c-d-e-f-g-h-i-j-.pdf');
  assert.equal(sanitizeFileName('Számla 2026.pdf'), 'Számla 2026.pdf');
  assert.equal(sanitizeFileName(''), 'scan.pdf');
  assert.equal(sanitizeFileName('...', 'x'), 'x.pdf');
  assert.equal(sanitizeFileName('a'.repeat(300)).length, 124);
});

test('numberedFileName', () => {
  assert.equal(numberedFileName('a.pdf', 2), 'a-2.pdf');
  assert.equal(numberedFileName('a.b.PDF', 3), 'a.b-3.pdf');
  assert.equal(numberedFileName('a.zip', 2), 'a-2.zip');
  assert.equal(archiveName('Számla.pdf'), 'Számla.zip');
  assert.equal(archiveName('a.PDF'), 'a.zip');
});

test('parseListing pairs a PDF with its editable copy; a ZIP alone is a row', () => {
  const files = parseListing([
    { name: 'a.pdf', type: 'file', mtime: 'Fri, 04 Dec 2026 10:00:00 GMT', size: 10 },
    { name: 'a.zip', type: 'file', mtime: 'Fri, 04 Dec 2026 10:00:01 GMT', size: 99 },
    { name: 'b.pdf', type: 'file', mtime: 'Thu, 03 Dec 2026 10:00:00 GMT', size: 5 },
    { name: 'c.zip', type: 'file', mtime: 'Wed, 02 Dec 2026 10:00:00 GMT', size: 7 },
  ]);
  assert.deepEqual(files.map((f) => [f.name, f.size, f.zip?.name ?? null]), [['a.pdf', 10, 'a.zip'], ['b.pdf', 5, null], ['c.zip', 7, 'c.zip']]);
});

test('parseListing keeps PDF files, newest first', () => {
  const files = parseListing([
    { name: 'old.pdf', type: 'file', mtime: 'Thu, 03 Dec 2026 10:00:00 GMT', size: 1 },
    { name: 'dir.pdf', type: 'directory', mtime: 'Fri, 04 Dec 2026 10:00:00 GMT' },
    { name: 'note.txt', type: 'file', mtime: 'Fri, 04 Dec 2026 10:00:00 GMT', size: 1 },
    { name: 'new.PDF', type: 'file', mtime: 'Fri, 04 Dec 2026 10:00:00 GMT', size: 2 },
  ]);
  assert.deepEqual(files.map((f) => f.name), ['new.PDF', 'old.pdf']);
  assert.equal(files[0].size, 2);
});

test('formatBytes', () => {
  assert.equal(formatBytes(12), '12 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(3.25 * 1024 * 1024), '3.3 MB');
});

test('uid is unique', () => {
  assert.notEqual(uid(), uid());
});

test('debounce runs once with the last arguments', async () => {
  const calls = [];
  const f = debounce((x) => calls.push(x), 5);
  f(1);
  f(2);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(calls, [2]);
});

test('parseDriveLine: log lines and the final result', () => {
  assert.deepEqual(parseDriveLine('INFO  : a.pdf: Copied (new)'), { text: 'INFO  : a.pdf: Copied (new)' });
  assert.deepEqual(parseDriveLine('::done ok'), { done: true, ok: true, reason: '' });
  assert.deepEqual(parseDriveLine('::done error rclone failed (exit 1)'), { done: true, ok: false, reason: 'rclone failed (exit 1)' });
  assert.deepEqual(parseDriveLine('::done error'), { done: true, ok: false, reason: '' });
  assert.deepEqual(parseDriveLine('x ::done ok'), { text: 'x ::done ok' });
});
