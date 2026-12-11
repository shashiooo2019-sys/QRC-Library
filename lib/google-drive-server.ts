import crypto from 'node:crypto';
import {
  ALL_QRC_FOLDERS,
  FILE_BY_ID,
  type QrcFileNode,
} from './qrc-catalog';
import { readFileFromAppDirectory } from './qrc-server-storage';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveSyncedFileInfo {
  driveFileId: string;
  name: string;
  webViewLink: string | null;
  modifiedTime: string | null;
  size: number | null;
}

export interface DriveFolderMapResult {
  rootFolderId: string;
  rootFolderUrl: string;
  folderIds: Record<string, string>;
}

export interface DriveStatusResult {
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  syncedFiles: Record<string, DriveSyncedFileInfo>;
}

export class DriveApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

export function extractGoogleBearerToken(
  authHeader: string | null
): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 10 || token.length > 4096) return null;
  return token;
}

export function isValidDriveId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{5,128}$/.test(id);
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType?: string;
  webViewLink?: string;
  modifiedTime?: string;
  size?: string;
  appProperties?: Record<string, string>;
}

async function driveJsonFetch<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const apiErrMsg =
      (parsed as { error?: { message?: string } } | null)?.error?.message ||
      `Google Drive request failed (HTTP ${res.status}).`;
    throw new DriveApiError(apiErrMsg, res.status);
  }

  return parsed as T;
}

async function queryDriveFiles(
  accessToken: string,
  q: string,
  fields = 'nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime,size,appProperties)'
): Promise<RawDriveFile[]> {
  const all: RawDriveFile[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      q,
      fields,
      pageSize: '200',
      spaces: 'drive',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const data = await driveJsonFetch<{
      files?: RawDriveFile[];
      nextPageToken?: string;
    }>(`${DRIVE_API_BASE}/files?${params.toString()}`, accessToken);

    if (Array.isArray(data.files)) {
      all.push(...data.files);
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return all;
}

async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId: string | null,
  appProperties: Record<string, string>
): Promise<RawDriveFile> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
    appProperties,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  return driveJsonFetch<RawDriveFile>(
    `${DRIVE_API_BASE}/files?fields=id,name,webViewLink,appProperties`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(metadata),
    }
  );
}

async function findRootFolder(
  accessToken: string
): Promise<RawDriveFile | null> {
  const tagged = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorRoot' and value='true' }`
  );
  if (tagged.length > 0) return tagged[0];

  // Fallback: check for an app-created top-level "QRC" folder in My Drive
  const named = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and name = 'QRC' and 'root' in parents`
  );
  return named.length > 0 ? named[0] : null;
}

export async function listSyncedQrcFilesInDrive(
  accessToken: string
): Promise<DriveStatusResult> {
  const root = await findRootFolder(accessToken);
  if (!root) {
    return {
      rootFolderId: null,
      rootFolderUrl: null,
      syncedFiles: {},
    };
  }

  const driveFiles = await queryDriveFiles(
    accessToken,
    `mimeType != '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorApp' and value='true' }`
  );

  const syncedFiles: Record<string, DriveSyncedFileInfo> = {};
  for (const df of driveFiles) {
    const nodeId = df.appProperties?.qrcNodeId;
    if (!nodeId || !FILE_BY_ID[nodeId]) continue;
    const parsedSize = df.size ? Number(df.size) : null;
    syncedFiles[nodeId] = {
      driveFileId: df.id,
      name: df.name,
      webViewLink:
        df.webViewLink || `https://drive.google.com/file/d/${df.id}/view`,
      modifiedTime: df.modifiedTime || null,
      size:
        parsedSize !== null && Number.isFinite(parsedSize) ? parsedSize : null,
    };
  }

  return {
    rootFolderId: root.id,
    rootFolderUrl:
      root.webViewLink || `https://drive.google.com/drive/folders/${root.id}`,
    syncedFiles,
  };
}

export async function ensureQrcFolderHierarchy(
  accessToken: string
): Promise<DriveFolderMapResult> {
  let root = await findRootFolder(accessToken);
  if (!root) {
    root = await createDriveFolder(accessToken, 'QRC', null, {
      qrcNavigatorApp: 'true',
      qrcNavigatorRoot: 'true',
      qrcFolderId: '',
    });
  }

  const existingFolders = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorApp' and value='true' }`
  );

  const folderIds: Record<string, string> = { '': root.id };
  for (const folder of existingFolders) {
    const fid = folder.appProperties?.qrcFolderId;
    if (typeof fid === 'string' && fid.length > 0) {
      folderIds[fid] = folder.id;
    }
  }

  // Sort folders by depth so parents always exist before nested children
  const sortedFolders = [...ALL_QRC_FOLDERS]
    .filter((f) => f.id !== '')
    .sort((a, b) => a.pathSegments.length - b.pathSegments.length);

  for (const folder of sortedFolders) {
    if (folderIds[folder.id]) continue;

    const parentKey = folder.parentPath.join('/');
    const parentDriveId = folderIds[parentKey] ?? root.id;

    // Check by name under the parent before creating to prevent duplicates
    const escapedName = escapeDriveQueryValue(folder.name);
    const existingByName = await queryDriveFiles(
      accessToken,
      `mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapedName}' and '${parentDriveId}' in parents`
    );

    if (existingByName.length > 0) {
      folderIds[folder.id] = existingByName[0].id;
    } else {
      const created = await createDriveFolder(
        accessToken,
        folder.name,
        parentDriveId,
        {
          qrcNavigatorApp: 'true',
          qrcFolderId: folder.id,
        }
      );
      folderIds[folder.id] = created.id;
    }
  }

  return {
    rootFolderId: root.id,
    rootFolderUrl:
      root.webViewLink || `https://drive.google.com/drive/folders/${root.id}`,
    folderIds,
  };
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  fileBuffer: Buffer,
  mimeType: string
): { body: Buffer; contentType: string } {
  const boundary = `qrc_drive_${crypto.randomBytes(12).toString('hex')}`;
  const headerPart = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8'
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  return {
    body: Buffer.concat([headerPart, fileBuffer, footerPart]),
    contentType: `multipart/related; boundary=${boundary}`,
  };
}

export async function uploadQrcNodeToDrive(params: {
  accessToken: string;
  nodeId: string;
  parentFolderId?: string;
  overwrite: boolean;
}): Promise<{
  status: 'created' | 'updated' | 'skipped';
  file: DriveSyncedFileInfo;
}> {
  const node: QrcFileNode | undefined = FILE_BY_ID[params.nodeId];
  if (!node) {
    throw new DriveApiError('Unknown QRC catalog file ID.', 400);
  }

  const stored = await readFileFromAppDirectory(node.id);
  if (!stored) {
    throw new DriveApiError(
      `"${node.name}" has not been uploaded to app storage yet.`,
      404
    );
  }

  let targetParentId = params.parentFolderId;
  if (!targetParentId || !isValidDriveId(targetParentId)) {
    const hierarchy = await ensureQrcFolderHierarchy(params.accessToken);
    const folderKey = node.folderPath.join('/');
    targetParentId = hierarchy.folderIds[folderKey] ?? hierarchy.rootFolderId;
  }

  // Check if this exact QRC node already exists in the target Google Drive folder
  const escapedNodeId = escapeDriveQueryValue(node.id);
  const existingMatches = await queryDriveFiles(
    params.accessToken,
    `mimeType != '${FOLDER_MIME}' and trashed = false and '${targetParentId}' in parents and appProperties has { key='qrcNodeId' and value='${escapedNodeId}' }`
  );

  let existingFile = existingMatches[0] ?? null;

  if (!existingFile) {
    // Secondary check by exact filename inside the target folder
    const escapedName = escapeDriveQueryValue(node.name);
    const byName = await queryDriveFiles(
      params.accessToken,
      `mimeType != '${FOLDER_MIME}' and trashed = false and '${targetParentId}' in parents and name = '${escapedName}'`
    );
    existingFile = byName[0] ?? null;
  }

  if (existingFile && !params.overwrite) {
    const parsedSize = existingFile.size ? Number(existingFile.size) : null;
    return {
      status: 'skipped',
      file: {
        driveFileId: existingFile.id,
        name: existingFile.name,
        webViewLink:
          existingFile.webViewLink ||
          `https://drive.google.com/file/d/${existingFile.id}/view`,
        modifiedTime: existingFile.modifiedTime || null,
        size:
          parsedSize !== null && Number.isFinite(parsedSize)
            ? parsedSize
            : stored.buffer.length,
      },
    };
  }

  const appProperties = {
    qrcNavigatorApp: 'true',
    qrcNodeId: node.id,
    qrcFolderId: node.folderPath.join('/'),
  };

  if (existingFile) {
    const { body, contentType } = buildMultipartBody(
      {
        name: node.name,
        appProperties,
      },
      stored.buffer,
      stored.mimeType
    );

    const updated = await driveJsonFetch<RawDriveFile>(
      `${DRIVE_UPLOAD_BASE}/files/${existingFile.id}?uploadType=multipart&fields=id,name,webViewLink,modifiedTime,size`,
      params.accessToken,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': contentType,
        },
        body: new Uint8Array(body),
      }
    );

    const parsedSize = updated.size ? Number(updated.size) : stored.buffer.length;
    return {
      status: 'updated',
      file: {
        driveFileId: updated.id,
        name: updated.name,
        webViewLink:
          updated.webViewLink ||
          `https://drive.google.com/file/d/${updated.id}/view`,
        modifiedTime: updated.modifiedTime || new Date().toISOString(),
        size: Number.isFinite(parsedSize) ? parsedSize : stored.buffer.length,
      },
    };
  }

  const { body, contentType } = buildMultipartBody(
    {
      name: node.name,
      parents: [targetParentId],
      appProperties,
    },
    stored.buffer,
    stored.mimeType
  );

  const created = await driveJsonFetch<RawDriveFile>(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink,modifiedTime,size`,
    params.accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
      },
      body: new Uint8Array(body),
    }
  );

  const parsedSize = created.size ? Number(created.size) : stored.buffer.length;
  return {
    status: 'created',
    file: {
      driveFileId: created.id,
      name: created.name,
      webViewLink:
        created.webViewLink ||
        `https://drive.google.com/file/d/${created.id}/view`,
      modifiedTime: created.modifiedTime || new Date().toISOString(),
      size: Number.isFinite(parsedSize) ? parsedSize : stored.buffer.length,
    },
  };
}

export async function trashDriveFile(
  accessToken: string,
  driveFileId: string
): Promise<void> {
  if (!isValidDriveId(driveFileId)) {
    throw new DriveApiError('Invalid Google Drive file ID.', 400);
  }

  await driveJsonFetch<unknown>(
    `${DRIVE_API_BASE}/files/${driveFileId}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    }
  );
}
