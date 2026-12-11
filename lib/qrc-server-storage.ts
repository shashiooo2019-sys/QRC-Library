import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ALL_QRC_FILES,
  resolveCatalogFileById,
  type QrcFileNode,
} from './qrc-catalog';
import type { StoredFileMeta } from './storage';

const BASE_DIR = path.resolve(process.cwd(), 'public', 'qrc-files');
const META_FILE_PATH = path.resolve(BASE_DIR, 'qrc-meta.json');
const LEGACY_META_FILE_PATH = path.resolve(BASE_DIR, '.qrc-meta.json');
export const MAX_QRC_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file

type MetaStore = Record<string, StoredFileMeta>;

// Serialize metadata JSON updates to prevent concurrent upload race conditions
let metaLockChain: Promise<void> = Promise.resolve();

function withMetaLock<T>(task: () => Promise<T>): Promise<T> {
  const run = metaLockChain.then(task, task);
  metaLockChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export function resolveSafeNodePath(node: QrcFileNode): string {
  const target = path.resolve(BASE_DIR, node.name);
  if (path.dirname(target) !== BASE_DIR || !target.startsWith(BASE_DIR + path.sep)) {
    throw new Error('Resolved file path escapes the allowed QRC directory.');
  }
  return target;
}

export function detectVerifiedMimeType(
  buffer: Buffer,
  expectedType: 'pdf' | 'png'
): string | null {
  if (expectedType === 'pdf') {
    // Allow %PDF- header within the first 4096 bytes to handle PDFs with preambles
    const headerSlice = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (headerSlice.includes(Buffer.from('%PDF-'))) {
      return 'application/pdf';
    }
    return null;
  }

  // Image slot (ICAO Alphabets.png): verify PNG, JPEG, or WebP magic bytes
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).equals(Buffer.from('RIFF')) &&
    buffer.subarray(8, 12).equals(Buffer.from('WEBP'))
  ) {
    return 'image/webp';
  }

  return null;
}

async function readMetaStore(): Promise<MetaStore> {
  for (const candidatePath of [META_FILE_PATH, LEGACY_META_FILE_PATH]) {
    try {
      const raw = await fs.readFile(candidatePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const normalized: MetaStore = {};
        for (const [key, value] of Object.entries(parsed as MetaStore)) {
          const resolved = resolveCatalogFileById(key);
          if (resolved && value && typeof value === 'object') {
            normalized[resolved.id] = { ...value, id: resolved.id };
          }
        }
        return normalized;
      }
    } catch {
      // Try next candidate path
    }
  }
  return {};
}

async function writeMetaStoreAtomic(store: MetaStore): Promise<void> {
  await fs.mkdir(BASE_DIR, { recursive: true });
  const tmpPath = path.resolve(
    BASE_DIR,
    `.qrc-meta.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpPath, META_FILE_PATH);
}

/**
 * Scans `public/qrc-files/` on disk against all 53 known QRC catalog nodes.
 * Automatically picks up files uploaded via Admin View or added directly into `public/qrc-files/`.
 */
export async function listAppStoredFilesMeta(): Promise<MetaStore> {
  const savedMeta = await readMetaStore();
  const liveMeta: MetaStore = {};

  await Promise.all(
    ALL_QRC_FILES.map(async (node) => {
      try {
        const filePath = resolveSafeNodePath(node);
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) return;

        const existing = savedMeta[node.id];
        liveMeta[node.id] = {
          id: node.id,
          actualBytes: stat.size,
          mimeType: existing?.mimeType || node.mimeType,
          uploadedAt: existing?.uploadedAt || Math.floor(stat.mtimeMs),
          originalUploadName: existing?.originalUploadName || node.name,
          matchKind: existing?.matchKind || 'exact-name',
        };
      } catch {
        // File does not exist on disk yet
      }
    })
  );

  return liveMeta;
}

export async function saveFileToAppDirectory(params: {
  nodeId: string;
  buffer: Buffer;
  originalUploadName: string;
  matchKind: StoredFileMeta['matchKind'];
}): Promise<
  | { ok: true; meta: StoredFileMeta; relativeAppPath: string }
  | { ok: false; error: string; status: number }
> {
  const node = resolveCatalogFileById(params.nodeId);
  if (!node) {
    return { ok: false, error: 'Unknown QRC catalog file ID.', status: 400 };
  }

  if (params.buffer.length === 0) {
    return { ok: false, error: 'Uploaded file is empty.', status: 400 };
  }

  if (params.buffer.length > MAX_QRC_UPLOAD_BYTES) {
    return {
      ok: false,
      error: 'File exceeds the 25 MB maximum upload limit.',
      status: 413,
    };
  }

  const verifiedMime = detectVerifiedMimeType(params.buffer, node.fileType);
  if (!verifiedMime) {
    return {
      ok: false,
      error:
        node.fileType === 'pdf'
          ? `"${params.originalUploadName}" does not appear to be a valid PDF document.`
          : `"${params.originalUploadName}" does not appear to be a valid PNG/image file.`,
      status: 400,
    };
  }

  const targetPath = resolveSafeNodePath(node);
  const parentDir = path.dirname(targetPath);
  if (
    parentDir !== BASE_DIR &&
    !parentDir.startsWith(BASE_DIR + path.sep)
  ) {
    return { ok: false, error: 'Invalid destination directory.', status: 400 };
  }

  await fs.mkdir(parentDir, { recursive: true });
  await fs.writeFile(targetPath, params.buffer);

  const meta: StoredFileMeta = {
    id: node.id,
    actualBytes: params.buffer.length,
    mimeType: verifiedMime,
    uploadedAt: Date.now(),
    originalUploadName: params.originalUploadName.slice(0, 260),
    matchKind: params.matchKind,
  };

  await withMetaLock(async () => {
    const store = await readMetaStore();
    store[node.id] = meta;
    await writeMetaStoreAtomic(store);
  });

  const relativeAppPath = path
    .relative(process.cwd(), targetPath)
    .replace(/\\/g, '/');

  return { ok: true, meta, relativeAppPath };
}

export async function readFileFromAppDirectory(
  nodeId: string
): Promise<{
  node: QrcFileNode;
  buffer: Buffer;
  mimeType: string;
} | null> {
  const node = resolveCatalogFileById(nodeId);
  if (!node) return null;

  try {
    const targetPath = resolveSafeNodePath(node);
    const buffer = await fs.readFile(targetPath);
    const verifiedMime =
      detectVerifiedMimeType(buffer, node.fileType) || node.mimeType;
    return { node, buffer, mimeType: verifiedMime };
  } catch {
    return null;
  }
}

export async function deleteFileFromAppDirectory(
  nodeId: string
): Promise<boolean> {
  const node = resolveCatalogFileById(nodeId);
  if (!node) return false;

  const targetPath = resolveSafeNodePath(node);
  try {
    await fs.unlink(targetPath);
  } catch {
    // Already removed
  }

  await withMetaLock(async () => {
    const store = await readMetaStore();
    delete store[node.id];
    await writeMetaStoreAtomic(store);
  });
  return true;
}

export async function clearAllFilesFromAppDirectory(): Promise<void> {
  await Promise.all(
    ALL_QRC_FILES.map(async (node) => {
      try {
        const targetPath = resolveSafeNodePath(node);
        await fs.unlink(targetPath);
      } catch {
        // File may not exist
      }
    })
  );

  await withMetaLock(async () => {
    await writeMetaStoreAtomic({});
  });
}
