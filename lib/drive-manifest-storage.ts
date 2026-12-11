import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveCatalogFileById } from './qrc-catalog';

const BASE_DIR = path.resolve(process.cwd(), 'public', 'qrc-files');
const DRIVE_MANIFEST_PATH = path.resolve(BASE_DIR, 'drive-manifest.json');
const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{5,128}$/;

export interface PublicDriveFileEntry {
  nodeId: string;
  driveFileId: string;
  name: string;
  webViewLink: string;
  isPublic: boolean;
  size: number | null;
  modifiedTime: string | null;
}

export interface PublicDriveManifest {
  updatedAt: number;
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  rootIsPublic: boolean;
  files: Record<string, PublicDriveFileEntry>;
}

const EMPTY_MANIFEST: PublicDriveManifest = {
  updatedAt: 0,
  rootFolderId: null,
  rootFolderUrl: null,
  rootIsPublic: false,
  files: {},
};

let manifestLockChain: Promise<void> = Promise.resolve();

function withManifestLock<T>(task: () => Promise<T>): Promise<T> {
  const run = manifestLockChain.then(task, task);
  manifestLockChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function isValidDriveId(id: string): boolean {
  return DRIVE_ID_REGEX.test(id);
}

export async function readPublicDriveManifest(): Promise<PublicDriveManifest> {
  try {
    const raw = await fs.readFile(DRIVE_MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PublicDriveManifest>;
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY_MANIFEST, files: {} };

    const validFiles: Record<string, PublicDriveFileEntry> = {};
    if (parsed.files && typeof parsed.files === 'object') {
      for (const [rawNodeId, entry] of Object.entries(parsed.files)) {
        const node = resolveCatalogFileById(rawNodeId);
        if (!node) continue;
        if (!entry || typeof entry !== 'object') continue;
        if (typeof entry.driveFileId !== 'string' || !isValidDriveId(entry.driveFileId)) {
          continue;
        }
        validFiles[node.id] = {
          nodeId: node.id,
          driveFileId: entry.driveFileId,
          name: node.name,
          webViewLink: `https://drive.google.com/file/d/${entry.driveFileId}/view`,
          isPublic: Boolean(entry.isPublic),
          size: typeof entry.size === 'number' && Number.isFinite(entry.size) ? entry.size : null,
          modifiedTime: typeof entry.modifiedTime === 'string' ? entry.modifiedTime : null,
        };
      }
    }

    const rootFolderId =
      typeof parsed.rootFolderId === 'string' && isValidDriveId(parsed.rootFolderId)
        ? parsed.rootFolderId
        : null;

    return {
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      rootFolderId,
      rootFolderUrl: rootFolderId
        ? `https://drive.google.com/drive/folders/${rootFolderId}`
        : null,
      rootIsPublic: Boolean(parsed.rootIsPublic),
      files: validFiles,
    };
  } catch {
    return { ...EMPTY_MANIFEST, files: {} };
  }
}

async function writeManifestAtomic(manifest: PublicDriveManifest): Promise<void> {
  await fs.mkdir(BASE_DIR, { recursive: true });
  const tmpPath = path.resolve(
    BASE_DIR,
    `.drive-manifest.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  await fs.writeFile(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
  await fs.rename(tmpPath, DRIVE_MANIFEST_PATH);
}

export async function upsertPublicDriveRoot(params: {
  rootFolderId: string;
  rootIsPublic: boolean;
}): Promise<PublicDriveManifest> {
  if (!isValidDriveId(params.rootFolderId)) {
    throw new Error('Invalid Google Drive root folder ID.');
  }

  return withManifestLock(async () => {
    const current = await readPublicDriveManifest();
    const next: PublicDriveManifest = {
      ...current,
      updatedAt: Date.now(),
      rootFolderId: params.rootFolderId,
      rootFolderUrl: `https://drive.google.com/drive/folders/${params.rootFolderId}`,
      rootIsPublic: params.rootIsPublic,
    };
    await writeManifestAtomic(next);
    return next;
  });
}

export async function upsertPublicDriveFile(params: {
  nodeId: string;
  driveFileId: string;
  isPublic: boolean;
  size: number | null;
  modifiedTime: string | null;
}): Promise<PublicDriveManifest> {
  const node = resolveCatalogFileById(params.nodeId);
  if (!node) {
    throw new Error('Unknown QRC catalog file ID.');
  }
  if (!isValidDriveId(params.driveFileId)) {
    throw new Error('Invalid Google Drive file ID.');
  }

  return withManifestLock(async () => {
    const current = await readPublicDriveManifest();
    const next: PublicDriveManifest = {
      ...current,
      updatedAt: Date.now(),
      files: {
        ...current.files,
        [node.id]: {
          nodeId: node.id,
          driveFileId: params.driveFileId,
          name: node.name,
          webViewLink: `https://drive.google.com/file/d/${params.driveFileId}/view`,
          isPublic: params.isPublic,
          size: params.size,
          modifiedTime: params.modifiedTime,
        },
      },
    };
    await writeManifestAtomic(next);
    return next;
  });
}

export async function removePublicDriveFileByDriveId(
  driveFileId: string
): Promise<void> {
  if (!isValidDriveId(driveFileId)) return;

  await withManifestLock(async () => {
    const current = await readPublicDriveManifest();
    let changed = false;
    const nextFiles: Record<string, PublicDriveFileEntry> = {};
    for (const [nodeId, entry] of Object.entries(current.files)) {
      if (entry.driveFileId === driveFileId) {
        changed = true;
        continue;
      }
      nextFiles[nodeId] = entry;
    }
    if (changed) {
      await writeManifestAtomic({
        ...current,
        updatedAt: Date.now(),
        files: nextFiles,
      });
    }
  });
}
