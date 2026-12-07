import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createZip, readZip, crc32 } from '../../js/zip.js';
import { buildArchive, readArchive, parseManifest, ArchiveError } from '../../js/archive.js';

const bytes = (s) => new TextEncoder().encode(s);

test('crc32', () => {
  assert.equal(crc32(bytes('123456789')), 0xcbf43926);
});

test('zip round trip, UTF-8 names, binary data', async () => {
  const binary = new Uint8Array(70000).map((_, i) => (i * 7) & 0xff);
  const zip = await createZip([{ name: 'a.txt', data: 'hello' }, { name: 'Számla/ő.bin', data: binary }, { name: 'b', data: new Blob([bytes('blob')]) }]);
  assert.equal(zip.type, 'application/zip');
  const files = await readZip(zip);
  assert.deepEqual([...files.keys()], ['a.txt', 'Számla/ő.bin', 'b']);
  assert.equal(new TextDecoder().decode(files.get('a.txt')), 'hello');
  assert.deepEqual(files.get('Számla/ő.bin'), binary);
  assert.equal(new TextDecoder().decode(files.get('b')), 'blob');
});

// Made by Python's zipfile (ZIP_DEFLATED): a directory entry and x.txt = 'abc' * 1000.
const PYTHON_ZIP = 'UEsDBBQAAAAIAK5ph10AAAAAAgAAAAAAAAAEAAAAZGlyLwMAUEsDBBQAAAAIAK5ph10LRbkrFwAAALgLAAAFAAAAeC50eHTtwkERAAAMAqCsav8Oq7EHHOmiqqr+flBLAQIUAxQAAAAIAK5ph10AAAAAAgAAAAAAAAAEAAAAAAAAAAAAEAD9QQAAAABkaXIvUEsBAhQDFAAAAAgArmmHXQtFuSsXAAAAuAsAAAUAAAAAAAAAAAAAAIABJAAAAHgudHh0UEsFBgAAAAACAAIAZQAAAF4AAAAAAA==';

test('readZip reads deflated archives of other tools', async () => {
  const files = await readZip(new Blob([Buffer.from(PYTHON_ZIP, 'base64')]));
  assert.deepEqual([...files.keys()], ['x.txt']);
  assert.equal(new TextDecoder().decode(files.get('x.txt')), 'abc'.repeat(1000));
});

test('readZip rejects broken files', async () => {
  await assert.rejects(readZip(new Blob([bytes('not a zip at all, just text....')])), /not a zip/);
  const good = new Uint8Array(await (await createZip([{ name: 'a', data: 'hello' }])).arrayBuffer());
  good[30 + 1 + 1] ^= 0xff; // a data byte -> CRC mismatch
  await assert.rejects(readZip(new Blob([good])), /damaged/);
});

const corners = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];

test('document archive round trip keeps order, originals and edit parameters', async () => {
  const pages = [
    { original: new Blob([bytes('jpeg-1')]), rotation: 90, corners, detectedCorners: corners, filter: 'bw', blurry: true, thumb: 'ignored' },
    { original: new Blob([bytes('jpeg-2')]), rotation: 0, corners: null, detectedCorners: null, filter: 'original' },
  ];
  const zip = await buildArchive(pages, { name: 'Scan 2026-12-07 10:00' });
  const files = await readZip(zip);
  assert.deepEqual([...files.keys()], ['document.json', 'page-001.jpg', 'page-002.jpg']);
  const doc = await readArchive(zip);
  assert.equal(doc.name, 'Scan 2026-12-07 10:00');
  assert.equal(doc.pages.length, 2);
  assert.equal(await doc.pages[0].original.text(), 'jpeg-1');
  assert.equal(doc.pages[0].original.type, 'image/jpeg');
  assert.deepEqual({ ...doc.pages[0], original: null }, { original: null, rotation: 90, corners, detectedCorners: corners, filter: 'bw', blurry: true });
  assert.deepEqual({ ...doc.pages[1], original: null }, { original: null, rotation: 0, corners: null, detectedCorners: null, filter: 'original', blurry: false });
});

test('parseManifest validates and normalizes', () => {
  const base = { format: 'cam-scanner-document', version: 1, pages: [{ file: 'p.jpg', rotation: 450, filter: 'sepia' }] };
  assert.deepEqual(parseManifest(base).pages[0], { file: 'p.jpg', rotation: 90, corners: null, detectedCorners: null, filter: 'original', blurry: false });
  assert.throws(() => parseManifest('{'), ArchiveError);
  assert.throws(() => parseManifest({ ...base, format: 'other' }), /not a Cam Scanner document/);
  assert.throws(() => parseManifest({ ...base, version: 2 }), /newer version/);
  assert.throws(() => parseManifest({ ...base, pages: [] }), /no pages/);
  assert.throws(() => parseManifest({ ...base, pages: [{ file: 'p.jpg', corners: [{ x: 0, y: 0 }] }] }), /bad corners/);
});

test('readArchive: a missing page image or a foreign zip', async () => {
  const manifest = JSON.stringify({ format: 'cam-scanner-document', version: 1, pages: [{ file: 'gone.jpg' }] });
  await assert.rejects(readArchive(await createZip([{ name: 'document.json', data: manifest }])), /gone.jpg is missing/);
  await assert.rejects(readArchive(await createZip([{ name: 'x.txt', data: 'x' }])), /not a Cam Scanner document/);
  await assert.rejects(readArchive(new Blob([bytes('garbage garbage garbage garbage')])), ArchiveError);
});
