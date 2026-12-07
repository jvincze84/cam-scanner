// The editable copy of a document (SPEC §7.4): a ZIP with the pages' original images and
// document.json (order, rotation, corners, filter). DOM-free, unit tested in Node.
import { createZip, readZip, ZipError } from './zip.js';
import { normalizeRotation } from './geometry.js';
import { APP_VERSION } from './version.js';

export const ARCHIVE_FORMAT = 'cam-scanner-document';
export const ARCHIVE_VERSION = 1;
const FILTERS = ['original', 'enhance', 'gray', 'bw'];

export class ArchiveError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ArchiveError';
  }
}

const pageFile = (i) => `page-${String(i + 1).padStart(3, '0')}.jpg`;

export async function buildArchive(pages, { name = '', date = new Date() } = {}) {
  const manifest = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    app: APP_VERSION,
    name,
    createdAt: date.toISOString(),
    pages: pages.map((page, i) => ({
      file: pageFile(i),
      rotation: page.rotation ?? 0,
      corners: page.corners ?? null,
      detectedCorners: page.detectedCorners ?? null,
      filter: page.filter ?? 'original',
      ...(page.blurry ? { blurry: true } : {}),
    })),
  };
  return createZip(
    [{ name: 'document.json', data: JSON.stringify(manifest, null, 2) }, ...pages.map((page, i) => ({ name: pageFile(i), data: page.original }))],
    { date },
  );
}

function quad(value) {
  if (value == null) return null;
  const ok = Array.isArray(value) && value.length === 4 && value.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y) && p.x >= -0.5 && p.x <= 1.5 && p.y >= -0.5 && p.y <= 1.5);
  if (!ok) throw new ArchiveError('bad corners');
  return value.map(({ x, y }) => ({ x, y }));
}

// document.json -> { name, pages: [{ file, rotation, corners, detectedCorners, filter, blurry }] }
export function parseManifest(json) {
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    throw new ArchiveError('document.json is not valid JSON');
  }
  if (data?.format !== ARCHIVE_FORMAT) throw new ArchiveError('not a Cam Scanner document');
  if (!Number.isInteger(data.version) || data.version > ARCHIVE_VERSION) throw new ArchiveError('made by a newer version of the app');
  if (!Array.isArray(data.pages) || !data.pages.length) throw new ArchiveError('no pages');
  const pages = data.pages.map((page) => {
    if (typeof page?.file !== 'string' || !page.file) throw new ArchiveError('a page has no image');
    return {
      file: page.file,
      rotation: normalizeRotation(Math.round((Number(page.rotation) || 0) / 90) * 90),
      corners: quad(page.corners),
      detectedCorners: quad(page.detectedCorners),
      filter: FILTERS.includes(page.filter) ? page.filter : 'original',
      blurry: page.blurry === true,
    };
  });
  return { name: typeof data.name === 'string' ? data.name : '', pages };
}

// Blob -> { name, pages: [{ original: Blob (image/jpeg), rotation, corners, detectedCorners, filter, blurry }] }
export async function readArchive(blob) {
  let files;
  try {
    files = await readZip(blob);
  } catch (error) {
    if (error instanceof ZipError) throw new ArchiveError(error.message);
    throw error;
  }
  const json = files.get('document.json');
  if (!json) throw new ArchiveError('not a Cam Scanner document');
  const { name, pages } = parseManifest(new TextDecoder().decode(json));
  return {
    name,
    pages: pages.map(({ file, ...page }) => {
      const bytes = files.get(file);
      if (!bytes) throw new ArchiveError(`${file} is missing`);
      return { ...page, original: new Blob([bytes], { type: 'image/jpeg' }) };
    }),
  };
}
