export interface StoredFileMeta {
  id: string;
  actualBytes: number;
  mimeType: string;
  uploadedAt: number;
  originalUploadName: string;
  matchKind: 'exact-path' | 'exact-name' | 'normalized' | 'manual';
  driveFileId?: string;
  driveWebViewLink?: string;
  drivePublic?: boolean;
}

export interface StoredFileRecord extends StoredFileMeta {
  blob: Blob;
}

export interface RecentFileEntry {
  id: string;
  openedAt: number;
}

export interface PersistedUiState {
  pinnedIds: string[];
  recentEntries: RecentFileEntry[];
  notes: Record<string, string>;
  expandedFolderIds: string[];
  allowNormalizedMatch: boolean;
}

const DB_NAME = 'qrc-navigator-db';
const DB_VERSION = 1;
const STORE_NAME = 'files';
const UI_STORAGE_KEY = 'qrc-navigator-ui-v1';

const DEFAULT_UI_STATE: PersistedUiState = {
  pinnedIds: [],
  recentEntries: [],
  notes: {},
  expandedFolderIds: ['', 'Lost and Found'],
  allowNormalizedMatch: true,
};

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

export async function saveStoredFile(record: StoredFileRecord): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save file to local storage.'));
    };
  });
}

export async function saveStoredFilesBatch(
  records: StoredFileRecord[]
): Promise<void> {
  if (records.length === 0) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const record of records) {
      store.put(record);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save files to local storage.'));
    };
  });
}

export async function getStoredFile(
  id: string
): Promise<StoredFileRecord | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as StoredFileRecord | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to read file from local storage.'));
    };
  });
}

export async function getAllStoredFileMeta(): Promise<
  Record<string, StoredFileMeta>
> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as StoredFileRecord[] | undefined) ?? [];
      const metaMap: Record<string, StoredFileMeta> = {};
      for (const row of rows) {
        metaMap[row.id] = {
          id: row.id,
          actualBytes: row.actualBytes,
          mimeType: row.mimeType,
          uploadedAt: row.uploadedAt,
          originalUploadName: row.originalUploadName,
          matchKind: row.matchKind,
        };
      }
      resolve(metaMap);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to load stored file metadata.'));
    };
  });
}

export async function deleteStoredFile(id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to remove file.'));
    };
  });
}

export async function clearAllStoredFiles(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to clear stored files.'));
    };
  });
}

export function loadUiState(): PersistedUiState {
  if (typeof window === 'undefined') return DEFAULT_UI_STATE;
  try {
    const raw = window.localStorage.getItem(UI_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_STATE;
    const parsed = JSON.parse(raw) as Partial<PersistedUiState>;
    return {
      pinnedIds: Array.isArray(parsed.pinnedIds) ? parsed.pinnedIds : [],
      recentEntries: Array.isArray(parsed.recentEntries)
        ? parsed.recentEntries
        : [],
      notes:
        parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
      expandedFolderIds: Array.isArray(parsed.expandedFolderIds)
        ? parsed.expandedFolderIds
        : DEFAULT_UI_STATE.expandedFolderIds,
      allowNormalizedMatch:
        typeof parsed.allowNormalizedMatch === 'boolean'
          ? parsed.allowNormalizedMatch
          : true,
    };
  } catch {
    return DEFAULT_UI_STATE;
  }
}

export function saveUiState(state: PersistedUiState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota exceptions for UI preferences
  }
}
