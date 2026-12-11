import crypto from 'node:crypto';
import {
  ALL_QRC_FOLDERS,
  FILE_BY_ID,
  type QrcFileNode,
} from './qrc-catalog';
import {
  detectVerifiedMimeType,
  MAX_QRC_UPLOAD_BYTES,
  readFileFromAppDirectory,
} from './qrc-server-storage';
import {
  removePublicDriveFileByDriveId,
  upsertPublicDriveFile,
  upsertPublicDriveRoot,
} from './drive-manifest-storage';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const DEFAULT_DRIVE_ROOT_NAME = 'QRC Library';

export function sanitizeRootFolderName(input?: unknown): string {
  if (typeof input !== 'string') return DEFAULT_DRIVE_ROOT_NAME;
  const cleaned = input
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || DEFAULT_DRIVE_ROOT_NAME;
}

export interface DriveSyncedFileInfo {
  driveFileId: string;
  name: string;
  webViewLink: string | null;
  modifiedTime: string | null;
  size: number | null;
  isPublic: boolean;
}

export interface DriveFolderInfo {
  folderId: string;
  name: string;
  displayPath: string;
  depth: number;
  driveFolderId: string | null;
  webViewLink: string | null;
  isPublic: boolean;
  created?: boolean;
}

export interface DriveFolderMapResult {
  rootFolderId: string;
  rootFolderName: string;
  rootFolderUrl: string;
  rootIsPublic: boolean;
  folderIds: Record<string, string>;
  folders: DriveFolderInfo[];
  createdCount: number;
}

export interface DriveStatusResult {
  rootFolderId: string | null;
  rootFolderName: string;
  rootFolderUrl: string | null;
  rootIsPublic: boolean;
  folders: DriveFolderInfo[];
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

interface RawDrivePermission {
  id?: string;
  type?: string;
  role?: string;
}

interface RawDriveFile {
  id: string;
  name: string;
  mimeType?: string;
  webViewLink?: string;
  modifiedTime?: string;
  size?: string;
  appProperties?: Record<string, string>;
  permissions?: RawDrivePermission[];
}

function hasPublicReaderPermission(
  permissions?: RawDrivePermission[]
): boolean {
  if (!Array.isArray(permissions)) return false;
  return permissions.some(
    (p) =>
      p.type === 'anyone' &&
      (p.role === 'reader' || p.role === 'commenter' || p.role === 'writer')
  );
}

function buildFolderStatusList(
  rootFolderName: string,
  folderIds: Record<string, string>,
  folderPublicMap: Record<string, boolean>,
  createdFolderIds?: Set<string>
): DriveFolderInfo[] {
  return ALL_QRC_FOLDERS.map((folder) => {
    const isRoot = folder.id === '';
    const driveFolderId = folderIds[folder.id] ?? null;
    const displayPath = isRoot
      ? rootFolderName
      : `${rootFolderName} / ${folder.pathSegments.join(' / ')}`;
    return {
      folderId: folder.id,
      name: isRoot ? rootFolderName : folder.name,
      displayPath,
      depth: folder.pathSegments.length,
      driveFolderId,
      webViewLink: driveFolderId
        ? `https://drive.google.com/drive/folders/${driveFolderId}`
        : null,
      isPublic: Boolean(folderPublicMap[folder.id]),
      created: createdFolderIds ? createdFolderIds.has(folder.id) : false,
    };
  });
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
  fields = 'nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime,size,appProperties,permissions(id,type,role))'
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

export async function makeDriveItemPublic(
  accessToken: string,
  driveItemId: string
): Promise<boolean> {
  if (!isValidDriveId(driveItemId)) {
    throw new DriveApiError('Invalid Google Drive item ID.', 400);
  }

  await driveJsonFetch<RawDrivePermission>(
    `${DRIVE_API_BASE}/files/${driveItemId}/permissions?fields=id,type,role`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );
  return true;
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
    `${DRIVE_API_BASE}/files?fields=id,name,webViewLink,appProperties,permissions(id,type,role)`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(metadata),
    }
  );
}

async function updateDriveFolderMetadata(
  accessToken: string,
  folderId: string,
  metadata: { name?: string; appProperties?: Record<string, string> }
): Promise<RawDriveFile> {
  return driveJsonFetch<RawDriveFile>(
    `${DRIVE_API_BASE}/files/${folderId}?fields=id,name,webViewLink,appProperties,permissions(id,type,role)`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(metadata),
    }
  );
}

async function findRootFolder(
  accessToken: string,
  rootFolderName: string
): Promise<RawDriveFile | null> {
  const tagged = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorRoot' and value='true' }`
  );
  if (tagged.length > 0) {
    const exactMatch = tagged.find((f) => f.name === rootFolderName);
    return exactMatch ?? tagged[0];
  }

  const escapedName = escapeDriveQueryValue(rootFolderName);
  const named = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapedName}' and 'root' in parents`
  );
  if (named.length > 0) return named[0];

  if (rootFolderName !== 'QRC') {
    const legacyNamed = await queryDriveFiles(
      accessToken,
      `mimeType = '${FOLDER_MIME}' and trashed = false and name = 'QRC' and 'root' in parents`
    );
    if (legacyNamed.length > 0) return legacyNamed[0];
  }

  return null;
}

export async function listSyncedQrcFilesInDrive(
  accessToken: string,
  requestedRootName?: string
): Promise<DriveStatusResult> {
  const targetRootName = sanitizeRootFolderName(requestedRootName);
  const root = await findRootFolder(accessToken, targetRootName);
  if (!root) {
    return {
      rootFolderId: null,
      rootFolderName: targetRootName,
      rootFolderUrl: null,
      rootIsPublic: false,
      folders: buildFolderStatusList(targetRootName, {}, {}),
      syncedFiles: {},
    };
  }

  const actualRootName = root.name || targetRootName;
  const rootIsPublic = hasPublicReaderPermission(root.permissions);

  const [existingFolders, driveFiles] = await Promise.all([
    queryDriveFiles(
      accessToken,
      `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorApp' and value='true' }`
    ),
    queryDriveFiles(
      accessToken,
      `mimeType != '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorApp' and value='true' }`
    ),
  ]);

  const folderIds: Record<string, string> = { '': root.id };
  const folderPublicMap: Record<string, boolean> = { '': rootIsPublic };

  for (const folder of existingFolders) {
    const fid = folder.appProperties?.qrcFolderId;
    if (typeof fid === 'string' && fid.length > 0) {
      folderIds[fid] = folder.id;
      folderPublicMap[fid] =
        rootIsPublic || hasPublicReaderPermission(folder.permissions);
    }
  }

  const syncedFiles: Record<string, DriveSyncedFileInfo> = {};
  for (const df of driveFiles) {
    const nodeId = df.appProperties?.qrcNodeId;
    if (!nodeId || !FILE_BY_ID[nodeId]) continue;
    const parsedSize = df.size ? Number(df.size) : null;
    syncedFiles[nodeId] = {
      driveFileId: df.id,
      name: df.name,
      webViewLink: `https://drive.google.com/file/d/${df.id}/view`,
      modifiedTime: df.modifiedTime || null,
      size:
        parsedSize !== null && Number.isFinite(parsedSize) ? parsedSize : null,
      isPublic: rootIsPublic || hasPublicReaderPermission(df.permissions),
    };
  }

  return {
    rootFolderId: root.id,
    rootFolderName: actualRootName,
    rootFolderUrl: `https://drive.google.com/drive/folders/${root.id}`,
    rootIsPublic,
    folders: buildFolderStatusList(actualRootName, folderIds, folderPublicMap),
    syncedFiles,
  };
}

export async function ensureQrcFolderHierarchy(
  accessToken: string,
  options: { makePublic?: boolean; rootFolderName?: string } = {}
): Promise<DriveFolderMapResult> {
  const makePublic = options.makePublic === true;
  const targetRootName = sanitizeRootFolderName(options.rootFolderName);
  const createdFolderIds = new Set<string>();

  let root = await findRootFolder(accessToken, targetRootName);
  if (!root) {
    root = await createDriveFolder(accessToken, targetRootName, null, {
      qrcNavigatorApp: 'true',
      qrcNavigatorRoot: 'true',
      qrcFolderId: '',
    });
    createdFolderIds.add('');
  } else if (
    root.name !== targetRootName ||
    root.appProperties?.qrcNavigatorRoot !== 'true'
  ) {
    root = await updateDriveFolderMetadata(accessToken, root.id, {
      name: targetRootName,
      appProperties: {
        qrcNavigatorApp: 'true',
        qrcNavigatorRoot: 'true',
        qrcFolderId: '',
      },
    });
  }

  let rootIsPublic = hasPublicReaderPermission(root.permissions);
  if (makePublic && !rootIsPublic) {
    await makeDriveItemPublic(accessToken, root.id);
    rootIsPublic = true;
  }

  const existingFolders = await queryDriveFiles(
    accessToken,
    `mimeType = '${FOLDER_MIME}' and trashed = false and appProperties has { key='qrcNavigatorApp' and value='true' }`
  );

  const folderIds: Record<string, string> = { '': root.id };
  const folderPublicMap: Record<string, boolean> = { '': rootIsPublic };
  for (const folder of existingFolders) {
    const fid = folder.appProperties?.qrcFolderId;
    if (typeof fid === 'string' && fid.length > 0) {
      folderIds[fid] = folder.id;
      folderPublicMap[fid] =
        rootIsPublic || hasPublicReaderPermission(folder.permissions);
    }
  }

  // Sort folders by depth so parents always exist before nested children
  const sortedFolders = [...ALL_QRC_FOLDERS]
    .filter((f) => f.id !== '')
    .sort((a, b) => a.pathSegments.length - b.pathSegments.length);

  for (const folder of sortedFolders) {
    let driveFolderId = folderIds[folder.id];
    let isFolderPublic = folderPublicMap[folder.id] ?? false;

    if (!driveFolderId) {
      const parentKey = folder.parentPath.join('/');
      const parentDriveId = folderIds[parentKey] ?? root.id;

      const escapedName = escapeDriveQueryValue(folder.name);
      const existingByName = await queryDriveFiles(
        accessToken,
        `mimeType = '${FOLDER_MIME}' and trashed = false and name = '${escapedName}' and '${parentDriveId}' in parents`
      );

      if (existingByName.length > 0) {
        driveFolderId = existingByName[0].id;
        isFolderPublic =
          rootIsPublic ||
          hasPublicReaderPermission(existingByName[0].permissions);
        if (existingByName[0].appProperties?.qrcFolderId !== folder.id) {
          await updateDriveFolderMetadata(accessToken, driveFolderId, {
            appProperties: {
              qrcNavigatorApp: 'true',
              qrcFolderId: folder.id,
            },
          });
        }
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
        driveFolderId = created.id;
        isFolderPublic = rootIsPublic;
        createdFolderIds.add(folder.id);
      }
      folderIds[folder.id] = driveFolderId;
    }

    if (makePublic && !isFolderPublic) {
      await makeDriveItemPublic(accessToken, driveFolderId);
      isFolderPublic = true;
    }
    folderPublicMap[folder.id] = isFolderPublic;
  }

  if (makePublic || rootIsPublic) {
    await upsertPublicDriveRoot({
      rootFolderId: root.id,
      rootIsPublic,
    });
  }

  return {
    rootFolderId: root.id,
    rootFolderName: targetRootName,
    rootFolderUrl: `https://drive.google.com/drive/folders/${root.id}`,
    rootIsPublic,
    folderIds,
    folders: buildFolderStatusList(
      targetRootName,
      folderIds,
      folderPublicMap,
      createdFolderIds
    ),
    createdCount: createdFolderIds.size,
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
  rootFolderName?: string;
  overwrite: boolean;
  makePublic?: boolean;
}): Promise<{
  status: 'created' | 'updated' | 'skipped';
  file: DriveSyncedFileInfo;
}> {
  const makePublic = params.makePublic === true;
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
    const hierarchy = await ensureQrcFolderHierarchy(params.accessToken, {
      makePublic,
      rootFolderName: params.rootFolderName,
    });
    const folderKey = node.folderPath.join('/');
    targetParentId = hierarchy.folderIds[folderKey] ?? hierarchy.rootFolderId;
  }

  const escapedNodeId = escapeDriveQueryValue(node.id);
  const existingMatches = await queryDriveFiles(
    params.accessToken,
    `mimeType != '${FOLDER_MIME}' and trashed = false and '${targetParentId}' in parents and appProperties has { key='qrcNodeId' and value='${escapedNodeId}' }`
  );

  let existingFile = existingMatches[0] ?? null;

  if (!existingFile) {
    const escapedName = escapeDriveQueryValue(node.name);
    const byName = await queryDriveFiles(
      params.accessToken,
      `mimeType != '${FOLDER_MIME}' and trashed = false and '${targetParentId}' in parents and name = '${escapedName}'`
    );
    existingFile = byName[0] ?? null;
  }

  if (existingFile && !params.overwrite) {
    let isPublic = hasPublicReaderPermission(existingFile.permissions);
    if (makePublic && !isPublic) {
      await makeDriveItemPublic(params.accessToken, existingFile.id);
      isPublic = true;
    }

    const parsedSize = existingFile.size ? Number(existingFile.size) : null;
    const fileSize =
      parsedSize !== null && Number.isFinite(parsedSize)
        ? parsedSize
        : stored.buffer.length;

    if (makePublic || isPublic) {
      await upsertPublicDriveFile({
        nodeId: node.id,
        driveFileId: existingFile.id,
        isPublic,
        size: fileSize,
        modifiedTime: existingFile.modifiedTime || null,
      });
    }

    return {
      status: 'skipped',
      file: {
        driveFileId: existingFile.id,
        name: existingFile.name,
        webViewLink: `https://drive.google.com/file/d/${existingFile.id}/view`,
        modifiedTime: existingFile.modifiedTime || null,
        size: fileSize,
        isPublic,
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
      `${DRIVE_UPLOAD_BASE}/files/${existingFile.id}?uploadType=multipart&fields=id,name,webViewLink,modifiedTime,size,permissions(id,type,role)`,
      params.accessToken,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': contentType,
        },
        body: new Uint8Array(body),
      }
    );

    let isPublic = hasPublicReaderPermission(updated.permissions);
    if (makePublic && !isPublic) {
      await makeDriveItemPublic(params.accessToken, updated.id);
      isPublic = true;
    }

    const parsedSize = updated.size ? Number(updated.size) : stored.buffer.length;
    const fileSize = Number.isFinite(parsedSize) ? parsedSize : stored.buffer.length;
    const modTime = updated.modifiedTime || new Date().toISOString();

    if (makePublic || isPublic) {
      await upsertPublicDriveFile({
        nodeId: node.id,
        driveFileId: updated.id,
        isPublic,
        size: fileSize,
        modifiedTime: modTime,
      });
    }

    return {
      status: 'updated',
      file: {
        driveFileId: updated.id,
        name: updated.name,
        webViewLink: `https://drive.google.com/file/d/${updated.id}/view`,
        modifiedTime: modTime,
        size: fileSize,
        isPublic,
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
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink,modifiedTime,size,permissions(id,type,role)`,
    params.accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
      },
      body: new Uint8Array(body),
    }
  );

  let isPublic = hasPublicReaderPermission(created.permissions);
  if (makePublic && !isPublic) {
    await makeDriveItemPublic(params.accessToken, created.id);
    isPublic = true;
  }

  const parsedSize = created.size ? Number(created.size) : stored.buffer.length;
  const fileSize = Number.isFinite(parsedSize) ? parsedSize : stored.buffer.length;
  const modTime = created.modifiedTime || new Date().toISOString();

  if (makePublic || isPublic) {
    await upsertPublicDriveFile({
      nodeId: node.id,
      driveFileId: created.id,
      isPublic,
      size: fileSize,
      modifiedTime: modTime,
    });
  }

  return {
    status: 'created',
    file: {
      driveFileId: created.id,
      name: created.name,
      webViewLink: `https://drive.google.com/file/d/${created.id}/view`,
      modifiedTime: modTime,
      size: fileSize,
      isPublic,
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

  await removePublicDriveFileByDriveId(driveFileId);
}

/**
 * Fallback fetcher for deployed environments when a QRC file is served from its
 * public Google Drive mirror (no user sign-in required).
 */
export async function fetchPublicDriveFileBuffer(
  driveFileId: string,
  expectedType: 'pdf' | 'png'
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!isValidDriveId(driveFileId)) return null;

  const downloadUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(
    driveFileId
  )}`;

  try {
    const res = await fetch(downloadUrl, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
    });
    if (!res.ok) return null;

    const declaredLength = Number(res.headers.get('content-length') || 0);
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_QRC_UPLOAD_BYTES
    ) {
      return null;
    }

    const arrayBuffer = await res.arrayBuffer();
    if (
      arrayBuffer.byteLength === 0 ||
      arrayBuffer.byteLength > MAX_QRC_UPLOAD_BYTES
    ) {
      return null;
    }

    const buffer = Buffer.from(arrayBuffer);
    const verifiedMime = detectVerifiedMimeType(buffer, expectedType);
    if (!verifiedMime) return null;

    return { buffer, mimeType: verifiedMime };
  } catch {
    return null;
  }
}
