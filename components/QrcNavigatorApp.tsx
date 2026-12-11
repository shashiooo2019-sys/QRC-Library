'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cloud,
  Folder,
  FolderOpen,
  FolderTree,
  Lock,
  LogOut,
  Search,
  ShieldCheck,
  Star,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_QRC_FILES,
  ALL_QRC_FOLDERS,
  FILE_BY_ID,
  FOLDER_BY_ID,
  getFolderFilesRecursive,
  QRC_ROOT,
  QUICK_SEARCH_TERMS,
  TOTAL_QRC_FILE_COUNT,
  type QrcFileNode,
  type QrcFolderNode,
} from '@/lib/qrc-catalog';
import {
  matchUploadedFiles,
  normalizeFilename,
  type IncomingUploadFile,
  type UnmatchedUploadItem,
} from '@/lib/file-matcher';
import {
  clearAllStoredFiles,
  deleteStoredFile,
  getAllStoredFileMeta,
  loadUiState,
  saveStoredFile,
  saveUiState,
  type RecentFileEntry,
  type StoredFileMeta,
  type StoredFileRecord,
} from '@/lib/storage';
import { FileListRow } from './FileListRow';
import { FolderTreeSidebar } from './FolderTreeSidebar';
import {
  UploadPanel,
  type FailedUploadItem,
  type UploadReportEntry,
} from './UploadPanel';
import { DocumentViewerModal } from './DocumentViewerModal';
import { AdminLoginModal, type AdminSession } from './AdminLoginModal';
import {
  GoogleDrivePanel,
  type PublicDriveSummary,
} from './GoogleDrivePanel';

type NavTab = 'browse' | 'recent' | 'pinned' | 'drive' | 'upload';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

const MAX_CLIENT_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 45_000;
const UPLOAD_RETRY_DELAYS_MS = [900, 2200, 4000];
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504]);

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError') return true;
  const msg = err.message.toLowerCase();
  return (
    err.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('connection')
  );
}

class UploadFailureError extends Error {
  bufferedBytes?: ArrayBuffer;
  constructor(message: string, bufferedBytes?: ArrayBuffer) {
    super(message);
    this.name = 'UploadFailureError';
    this.bufferedBytes = bufferedBytes;
  }
}

function formatFriendlyUploadError(err: unknown, fileName: string): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') {
      return `Upload timed out for "${fileName}". Check your connection and click Retry.`;
    }
    if (isNetworkFetchError(err)) {
      return `Connection to the app server was interrupted while uploading "${fileName}". Click Retry in a moment.`;
    }
    if (err.message) {
      return err.message;
    }
  }
  return `Unable to save "${fileName}" to app storage.`;
}

async function readJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function QrcNavigatorApp() {
  const [activeTab, setActiveTab] = useState<NavTab>('browse');
  const [currentFolderId, setCurrentFolderId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showMobileTree, setShowMobileTree] = useState<boolean>(false);

  // Local storage & IndexedDB hydrated state
  const [hydrated, setHydrated] = useState(false);
  const [storedMetaMap, setStoredMetaMap] = useState<
    Record<string, StoredFileMeta>
  >({});
  const [publicDriveSummary, setPublicDriveSummary] =
    useState<PublicDriveSummary | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [recentEntries, setRecentEntries] = useState<RecentFileEntry[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [expandedFolderIds, setExpandedFolderIds] = useState<string[]>([
    '',
    'Lost and Found',
  ]);
  const [allowNormalizedMatch, setAllowNormalizedMatch] = useState<boolean>(true);

  // Active document viewer
  const [activeFileId, setActiveFileId] = useState<string | null>(null);

  // Admin session (kept strictly in React memory; never stored in localStorage/sessionStorage)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);
  const [showAdminModal, setShowAdminModal] = useState<boolean>(false);
  const isAdmin = Boolean(adminSession);

  // Upload panel state (Admin View only)
  const [skipAlreadyUploaded, setSkipAlreadyUploaded] = useState<boolean>(true);
  const [unmatchedQueue, setUnmatchedQueue] = useState<UnmatchedUploadItem[]>([]);
  const [failedUploads, setFailedUploads] = useState<FailedUploadItem[]>([]);
  const [lastBatchReport, setLastBatchReport] = useState<UploadReportEntry[]>([]);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    completed: number;
    total: number;
    currentName?: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback(
    (message: string, type: 'success' | 'error' = 'success') => {
      setToast({ type, message });
    },
    []
  );

  // Expire admin session automatically when token TTL elapses
  useEffect(() => {
    if (!adminSession) return;
    const msRemaining = adminSession.expiresAt - Date.now();
    if (msRemaining <= 0) {
      const immediate = window.setTimeout(() => {
        setAdminSession(null);
        setActiveTab((tab) => (tab === 'upload' ? 'browse' : tab));
      }, 0);
      return () => window.clearTimeout(immediate);
    }
    const timer = window.setTimeout(() => {
      setAdminSession(null);
      setActiveTab((tab) => (tab === 'upload' ? 'browse' : tab));
      showToast('Admin session expired. Returned to User View.', 'error');
    }, msRemaining);
    return () => window.clearTimeout(timer);
  }, [adminSession, showToast]);

  const handleAdminAuthenticated = useCallback(
    (session: AdminSession) => {
      setAdminSession(session);
      setShowAdminModal(false);
      setUploadError(null);
      setActiveTab('upload');
      showToast(
        `Signed in as ${session.username}. Admin upload controls unlocked.`
      );
    },
    [showToast]
  );

  const handleAdminSignOut = useCallback(async () => {
    const token = adminSession?.token;
    setAdminSession(null);
    setActiveTab((tab) => (tab === 'upload' ? 'browse' : tab));
    setUnmatchedQueue([]);
    setFailedUploads([]);
    setLastBatchReport([]);
    setUploadError(null);
    showToast('Switched to User View.');

    if (token) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network errors during sign-out cleanup
      }
    }
  }, [adminSession, showToast]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => setToast(null),
      toast.type === 'error' ? 6000 : 3800
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Initial load from app files (/api/qrc-files) + localStorage UI prefs, with IndexedDB offline fallback
  useEffect(() => {
    let active = true;
    const applyHydratedState = (metaMap: Record<string, StoredFileMeta>) => {
      if (!active) return;
      const ui = loadUiState();
      setPinnedIds(ui.pinnedIds);
      setRecentEntries(ui.recentEntries);
      setNotes(ui.notes);
      setExpandedFolderIds(ui.expandedFolderIds);
      setAllowNormalizedMatch(ui.allowNormalizedMatch);
      setStoredMetaMap(metaMap);
      setHydrated(true);
    };

    const loadInitial = async () => {
      try {
        const res = await fetch('/api/qrc-files', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as {
            files?: Record<string, StoredFileMeta>;
            driveManifest?: PublicDriveSummary;
          };
          if (active && data.driveManifest) {
            setPublicDriveSummary(data.driveManifest);
          }
          applyHydratedState(data.files ?? {});
          return;
        }
      } catch {
        // Offline or unreachable — fall back to local IndexedDB cache
      }

      try {
        const localMeta = await getAllStoredFileMeta();
        applyHydratedState(localMeta);
      } catch {
        applyHydratedState({});
      }
    };

    void loadInitial();

    return () => {
      active = false;
    };
  }, []);

  const refreshAppCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/qrc-files', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        files?: Record<string, StoredFileMeta>;
        driveManifest?: PublicDriveSummary;
      };
      if (data.files) {
        setStoredMetaMap(data.files);
      }
      if (data.driveManifest) {
        setPublicDriveSummary(data.driveManifest);
      }
    } catch {
      // Ignore refresh error when offline
    }
  }, []);

  // Persist UI state to localStorage after hydration
  useEffect(() => {
    if (!hydrated) return;
    saveUiState({
      pinnedIds,
      recentEntries,
      notes,
      expandedFolderIds,
      allowNormalizedMatch,
    });
  }, [
    hydrated,
    pinnedIds,
    recentEntries,
    notes,
    expandedFolderIds,
    allowNormalizedMatch,
  ]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const expandedSet = useMemo(
    () => new Set(expandedFolderIds),
    [expandedFolderIds]
  );

  const uploadedCount = useMemo(
    () => Object.keys(storedMetaMap).length,
    [storedMetaMap]
  );
  const progressPercent = Math.round(
    (uploadedCount / TOTAL_QRC_FILE_COUNT) * 100
  );

  const currentFolder: QrcFolderNode =
    FOLDER_BY_ID[currentFolderId] ?? QRC_ROOT;

  const breadcrumbs = useMemo(() => {
    const crumbs: { id: string; label: string }[] = [{ id: '', label: 'QRC' }];
    let acc = '';
    for (const seg of currentFolder.pathSegments) {
      acc = acc ? `${acc}/${seg}` : seg;
      crumbs.push({ id: acc, label: seg });
    }
    return crumbs;
  }, [currentFolder]);

  const navigateToFolder = useCallback((folderId: string) => {
    setCurrentFolderId(folderId);
    setActiveTab('browse');
    setSearchQuery('');
    setShowMobileTree(false);

    // Ensure ancestor folders are expanded in tree
    const folder = FOLDER_BY_ID[folderId];
    if (folder) {
      setExpandedFolderIds((prev) => {
        const next = new Set(prev);
        next.add('');
        let acc = '';
        for (const seg of folder.pathSegments) {
          acc = acc ? `${acc}/${seg}` : seg;
          next.add(acc);
        }
        return Array.from(next);
      });
    }
  }, []);

  const navigateUpOneLevel = useCallback(() => {
    if (!currentFolderId) return;
    const parentId = currentFolder.parentPath.join('/');
    setCurrentFolderId(parentId);
  }, [currentFolderId, currentFolder.parentPath]);

  const toggleExpandFolder = useCallback((folderId: string) => {
    setExpandedFolderIds((prev) =>
      prev.includes(folderId)
        ? prev.filter((id) => id !== folderId)
        : [...prev, folderId]
    );
  }, []);

  const handleOpenFile = useCallback((file: QrcFileNode) => {
    setActiveFileId(file.id);
    setRecentEntries((prev) => {
      const filtered = prev.filter((entry) => entry.id !== file.id);
      return [{ id: file.id, openedAt: Date.now() }, ...filtered].slice(0, 30);
    });
  }, []);

  const handleTogglePin = useCallback((fileId: string) => {
    setPinnedIds((prev) =>
      prev.includes(fileId)
        ? prev.filter((id) => id !== fileId)
        : [fileId, ...prev]
    );
  }, []);

  const handleSaveNote = useCallback((fileId: string, text: string) => {
    setNotes((prev) => {
      if (!text.trim()) {
        const next = { ...prev };
        delete next[fileId];
        return next;
      }
      return { ...prev, [fileId]: text };
    });
  }, []);

  const recordFailedUpload = useCallback(
    (
      targetNode: QrcFileNode,
      file: File,
      matchKind: StoredFileMeta['matchKind'],
      error: string,
      bufferedBytes?: ArrayBuffer
    ) => {
      const safeFile = bufferedBytes
        ? new File([bufferedBytes], file.name, {
            type: file.type || targetNode.mimeType,
          })
        : file;
      setFailedUploads((prev) => {
        const filtered = prev.filter((item) => item.targetNode.id !== targetNode.id);
        return [
          {
            id: `${targetNode.id}-${Date.now()}`,
            targetNode,
            file: safeFile,
            matchKind,
            error,
          },
          ...filtered,
        ];
      });
    },
    []
  );

  const uploadFileToAppStorage = useCallback(
    async (
      node: QrcFileNode,
      uploadedFile: File,
      matchKind: StoredFileMeta['matchKind']
    ): Promise<StoredFileMeta> => {
      if (!adminSession?.token) {
        setShowAdminModal(true);
        throw new Error('Admin session required. Please sign in again.');
      }

      // Buffer bytes into memory first so OS/cloud file handles or input resets
      // can never trigger ERR_UPLOAD_FILE_CHANGED / "Failed to fetch" mid-upload.
      let rawBytes: ArrayBuffer;
      try {
        rawBytes = await uploadedFile.arrayBuffer();
      } catch {
        throw new Error(
          `Could not read "${uploadedFile.name}" from your device. If it is stored in cloud drive, ensure it is downloaded locally and try again.`
        );
      }

      if (rawBytes.byteLength === 0) {
        throw new Error(`"${uploadedFile.name}" is empty (0 bytes).`);
      }
      if (rawBytes.byteLength > MAX_CLIENT_UPLOAD_BYTES) {
        throw new Error(
          `"${uploadedFile.name}" exceeds the 25 MB maximum upload limit.`
        );
      }

      const maxAttempts = UPLOAD_RETRY_DELAYS_MS.length + 1;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(
          () => controller.abort(),
          UPLOAD_TIMEOUT_MS
        );

        try {
          const res = await fetch('/api/qrc-files/upload', {
            method: 'POST',
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
            headers: {
              Authorization: `Bearer ${adminSession.token}`,
              'Content-Type': 'application/octet-stream',
              'X-Qrc-Node-Id': encodeURIComponent(node.id),
              'X-Qrc-Match-Kind': matchKind,
              'X-Qrc-Filename': encodeURIComponent(uploadedFile.name),
            },
            body: rawBytes,
          });

          window.clearTimeout(timeoutId);

          const data = await readJsonSafe<{
            meta?: StoredFileMeta;
            error?: string;
          }>(res);

          if (res.status === 401) {
            setAdminSession(null);
            setShowAdminModal(true);
            throw new UploadFailureError(
              'Admin session expired. Please sign in again.',
              rawBytes
            );
          }

          if (res.ok && data?.meta) {
            // Best-effort offline copy in local IndexedDB using immutable buffered bytes
            const record: StoredFileRecord = {
              ...data.meta,
              blob: new Blob([rawBytes], { type: data.meta.mimeType }),
            };
            void saveStoredFile(record).catch(() => {});
            return data.meta;
          }

          if (
            RETRYABLE_HTTP_STATUSES.has(res.status) &&
            attempt < maxAttempts - 1
          ) {
            await delayMs(UPLOAD_RETRY_DELAYS_MS[attempt]);
            continue;
          }

          throw new UploadFailureError(
            data?.error ||
              `Upload failed for "${node.name}" (HTTP ${res.status}).`,
            rawBytes
          );
        } catch (err) {
          window.clearTimeout(timeoutId);
          if (err instanceof UploadFailureError) {
            throw err;
          }
          lastError = err;

          if (isNetworkFetchError(err) && attempt < maxAttempts - 1) {
            await delayMs(UPLOAD_RETRY_DELAYS_MS[attempt]);
            continue;
          }

          throw new UploadFailureError(
            formatFriendlyUploadError(err, node.name),
            rawBytes
          );
        }
      }

      throw new UploadFailureError(
        formatFriendlyUploadError(lastError, node.name),
        rawBytes
      );
    },
    [adminSession]
  );

  const handleUploadSingleForNode = useCallback(
    async (node: QrcFileNode, uploadedFile: File) => {
      if (!isAdmin) return;
      setUploadError(null);
      setIsProcessingUpload(true);
      const exactMatch = uploadedFile.name === node.name;
      const matchKind: StoredFileMeta['matchKind'] = exactMatch
        ? 'exact-name'
        : normalizeFilename(uploadedFile.name) === normalizeFilename(node.name)
        ? 'normalized'
        : 'manual';

      try {
        const savedMeta = await uploadFileToAppStorage(
          node,
          uploadedFile,
          matchKind
        );

        setStoredMetaMap((prev) => ({
          ...prev,
          [node.id]: savedMeta,
        }));
        setFailedUploads((prev) =>
          prev.filter((item) => item.targetNode.id !== node.id)
        );

        showToast(`Saved "${node.name}" into app files.`);
      } catch (err) {
        const message = formatFriendlyUploadError(err, node.name);
        const bufferedBytes =
          err instanceof UploadFailureError ? err.bufferedBytes : undefined;
        setUploadError(message);
        recordFailedUpload(node, uploadedFile, matchKind, message, bufferedBytes);
        showToast(message, 'error');
      } finally {
        setIsProcessingUpload(false);
      }
    },
    [isAdmin, uploadFileToAppStorage, recordFailedUpload, showToast]
  );

  const handleProcessIncomingFiles = useCallback(
    async (incoming: IncomingUploadFile[]) => {
      if (!isAdmin) return;
      setUploadError(null);
      setIsProcessingUpload(true);

      try {
        const { matched, unmatched } = matchUploadedFiles(incoming, {
          allowNormalized: allowNormalizedMatch,
        });

        let skippedExistingCount = 0;
        const filesToUpload = skipAlreadyUploaded
          ? matched.filter((item) => {
              if (storedMetaMap[item.targetNode.id]) {
                skippedExistingCount += 1;
                return false;
              }
              return true;
            })
          : matched;

        setUploadProgress(
          filesToUpload.length > 0
            ? {
                completed: 0,
                total: filesToUpload.length,
                currentName: filesToUpload[0]?.targetNode.name,
              }
            : null
        );

        const reportEntries: UploadReportEntry[] = [];
        const errors: string[] = [];
        let completedCount = 0;

        // Upload matched files sequentially (concurrency = 1) with automatic retries
        // so the server and proxy stay stable and every saved file updates live.
        for (const item of filesToUpload) {
          setUploadProgress({
            completed: completedCount,
            total: filesToUpload.length,
            currentName: item.targetNode.name,
          });

          try {
            const meta = await uploadFileToAppStorage(
              item.targetNode,
              item.file,
              item.matchKind
            );

            setStoredMetaMap((prev) => ({
              ...prev,
              [item.targetNode.id]: meta,
            }));
            setFailedUploads((prev) =>
              prev.filter((f) => f.targetNode.id !== item.targetNode.id)
            );

            reportEntries.push({
              nodeId: item.targetNode.id,
              targetName: item.targetNode.name,
              uploadedName: item.file.name,
              matchKind: item.matchKind,
              expectedBytes: item.targetNode.expectedBytes,
              actualBytes: meta.actualBytes,
            });
          } catch (err) {
            const msg = formatFriendlyUploadError(err, item.targetNode.name);
            const bufferedBytes =
              err instanceof UploadFailureError ? err.bufferedBytes : undefined;
            errors.push(msg);
            recordFailedUpload(
              item.targetNode,
              item.file,
              item.matchKind,
              msg,
              bufferedBytes
            );
          }

          completedCount += 1;
          setUploadProgress({
            completed: completedCount,
            total: filesToUpload.length,
            currentName: item.targetNode.name,
          });
        }

        const savedCount = reportEntries.length;
        if (savedCount > 0) {
          setLastBatchReport(reportEntries);
        }

        if (unmatched.length > 0) {
          setUnmatchedQueue((prev) => [...unmatched, ...prev]);
        }

        if (errors.length > 0) {
          const errMsg =
            errors.length === 1
              ? errors[0]
              : `${errors.length} files were interrupted and added to the Retry queue below.`;
          setUploadError(errMsg);
          if (savedCount === 0) {
            showToast(errMsg, 'error');
          }
        }

        const skippedSuffix =
          skippedExistingCount > 0
            ? ` (${skippedExistingCount} already uploaded skipped)`
            : '';

        if (savedCount > 0 && unmatched.length === 0) {
          showToast(
            `Saved ${savedCount} ${
              savedCount === 1 ? 'file' : 'files'
            } into app files${skippedSuffix}.`
          );
        } else if (savedCount > 0 && unmatched.length > 0) {
          showToast(
            `Saved ${savedCount} into app files${skippedSuffix}; ${unmatched.length} ready for manual assignment.`
          );
        } else if (unmatched.length > 0 && errors.length === 0) {
          showToast(
            `${unmatched.length} ${
              unmatched.length === 1 ? 'file needs' : 'files need'
            } manual assignment${skippedSuffix}.`
          );
        } else if (
          savedCount === 0 &&
          errors.length === 0 &&
          skippedExistingCount > 0
        ) {
          showToast(
            `All ${skippedExistingCount} matched files are already saved in app files.`
          );
        }
      } catch (err) {
        const message = formatFriendlyUploadError(err, 'selected files');
        setUploadError(message);
        showToast(message, 'error');
      } finally {
        setIsProcessingUpload(false);
        setUploadProgress(null);
      }
    },
    [
      isAdmin,
      allowNormalizedMatch,
      skipAlreadyUploaded,
      storedMetaMap,
      uploadFileToAppStorage,
      recordFailedUpload,
      showToast,
    ]
  );

  const handleRetryFailedSingle = useCallback(
    async (failedId: string) => {
      if (!isAdmin) return;
      const item = failedUploads.find((f) => f.id === failedId);
      if (!item) return;

      setUploadError(null);
      setIsProcessingUpload(true);
      setUploadProgress({
        completed: 0,
        total: 1,
        currentName: item.targetNode.name,
      });

      try {
        const meta = await uploadFileToAppStorage(
          item.targetNode,
          item.file,
          item.matchKind
        );
        setStoredMetaMap((prev) => ({
          ...prev,
          [item.targetNode.id]: meta,
        }));
        setFailedUploads((prev) => prev.filter((f) => f.id !== failedId));
        setLastBatchReport((prev) => [
          {
            nodeId: item.targetNode.id,
            targetName: item.targetNode.name,
            uploadedName: item.file.name,
            matchKind: item.matchKind,
            expectedBytes: item.targetNode.expectedBytes,
            actualBytes: meta.actualBytes,
          },
          ...prev,
        ]);
        showToast(`Saved "${item.targetNode.name}" into app files.`);
      } catch (err) {
        const message = formatFriendlyUploadError(err, item.targetNode.name);
        setUploadError(message);
        setFailedUploads((prev) =>
          prev.map((f) => (f.id === failedId ? { ...f, error: message } : f))
        );
        showToast(message, 'error');
      } finally {
        setIsProcessingUpload(false);
        setUploadProgress(null);
      }
    },
    [isAdmin, failedUploads, uploadFileToAppStorage, showToast]
  );

  const handleRetryFailedAll = useCallback(async () => {
    if (!isAdmin || failedUploads.length === 0) return;
    const queueSnapshot = [...failedUploads];
    setUploadError(null);
    setIsProcessingUpload(true);
    setUploadProgress({
      completed: 0,
      total: queueSnapshot.length,
      currentName: queueSnapshot[0]?.targetNode.name,
    });

    let savedCount = 0;
    let remainingErrors = 0;

    try {
      for (let i = 0; i < queueSnapshot.length; i += 1) {
        const item = queueSnapshot[i];
        setUploadProgress({
          completed: i,
          total: queueSnapshot.length,
          currentName: item.targetNode.name,
        });

        try {
          const meta = await uploadFileToAppStorage(
            item.targetNode,
            item.file,
            item.matchKind
          );
          savedCount += 1;
          setStoredMetaMap((prev) => ({
            ...prev,
            [item.targetNode.id]: meta,
          }));
          setFailedUploads((prev) => prev.filter((f) => f.id !== item.id));
          setLastBatchReport((prev) => [
            {
              nodeId: item.targetNode.id,
              targetName: item.targetNode.name,
              uploadedName: item.file.name,
              matchKind: item.matchKind,
              expectedBytes: item.targetNode.expectedBytes,
              actualBytes: meta.actualBytes,
            },
            ...prev,
          ]);
        } catch (err) {
          remainingErrors += 1;
          const message = formatFriendlyUploadError(err, item.targetNode.name);
          setFailedUploads((prev) =>
            prev.map((f) => (f.id === item.id ? { ...f, error: message } : f))
          );
        }
      }

      if (remainingErrors > 0) {
        const msg = `${remainingErrors} ${
          remainingErrors === 1 ? 'file still failed' : 'files still failed'
        } to upload. You can retry again shortly.`;
        setUploadError(msg);
        showToast(
          savedCount > 0
            ? `Saved ${savedCount} files; ${remainingErrors} still waiting to retry.`
            : msg,
          'error'
        );
      } else if (savedCount > 0) {
        showToast(
          `Retried and saved ${savedCount} ${
            savedCount === 1 ? 'file' : 'files'
          } into app files.`
        );
      }
    } finally {
      setIsProcessingUpload(false);
      setUploadProgress(null);
    }
  }, [isAdmin, failedUploads, uploadFileToAppStorage, showToast]);

  const handleDismissFailed = useCallback((failedId: string) => {
    setFailedUploads((prev) => prev.filter((item) => item.id !== failedId));
  }, []);

  const handleAssignUnmatched = useCallback(
    async (unmatchedId: string, targetNodeId: string) => {
      if (!isAdmin) return;
      const item = unmatchedQueue.find((u) => u.id === unmatchedId);
      const targetNode = FILE_BY_ID[targetNodeId];
      if (!item || !targetNode) return;

      setUploadError(null);
      setIsProcessingUpload(true);
      try {
        const meta = await uploadFileToAppStorage(
          targetNode,
          item.file,
          'manual'
        );
        setStoredMetaMap((prev) => ({
          ...prev,
          [targetNode.id]: meta,
        }));
        setUnmatchedQueue((prev) => prev.filter((u) => u.id !== unmatchedId));
        setFailedUploads((prev) =>
          prev.filter((f) => f.targetNode.id !== targetNode.id)
        );
        setLastBatchReport((prev) => [
          {
            nodeId: targetNode.id,
            targetName: targetNode.name,
            uploadedName: item.file.name,
            matchKind: 'manual',
            expectedBytes: targetNode.expectedBytes,
            actualBytes: meta.actualBytes,
          },
          ...prev,
        ]);
        showToast(`Assigned and saved "${targetNode.name}" into app files.`);
      } catch (err) {
        const message = formatFriendlyUploadError(err, targetNode.name);
        setUploadError(message);
        showToast(message, 'error');
      } finally {
        setIsProcessingUpload(false);
      }
    },
    [isAdmin, unmatchedQueue, uploadFileToAppStorage, showToast]
  );

  const handleDismissUnmatched = useCallback((unmatchedId: string) => {
    setUnmatchedQueue((prev) => prev.filter((u) => u.id !== unmatchedId));
  }, []);

  const handleDeleteStoredFile = useCallback(
    async (nodeId: string) => {
      if (!isAdmin || !adminSession?.token) return;
      setUploadError(null);
      try {
        const res = await fetch(
          `/api/qrc-files?id=${encodeURIComponent(nodeId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${adminSession.token}` },
          }
        );

        const data = await readJsonSafe<{ error?: string }>(res);

        if (res.status === 401) {
          setAdminSession(null);
          setShowAdminModal(true);
          const msg = 'Admin session expired. Please sign in again.';
          setUploadError(msg);
          showToast(msg, 'error');
          return;
        }

        if (!res.ok) {
          const msg = data?.error || 'Failed to remove file from app storage.';
          setUploadError(msg);
          showToast(msg, 'error');
          return;
        }

        void deleteStoredFile(nodeId).catch(() => {});
        setStoredMetaMap((prev) => {
          const next = { ...prev };
          delete next[nodeId];
          return next;
        });
        const node = FILE_BY_ID[nodeId];
        if (node) {
          showToast(`Removed "${node.name}" from app files.`);
        }
      } catch {
        const msg = 'Network error while removing file.';
        setUploadError(msg);
        showToast(msg, 'error');
      }
    },
    [isAdmin, adminSession, showToast]
  );

  const handleClearAllFiles = useCallback(async () => {
    if (!isAdmin || !adminSession?.token) return;
    setUploadError(null);
    try {
      const res = await fetch('/api/qrc-files?all=true', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminSession.token}` },
      });

      if (res.status === 401) {
        setAdminSession(null);
        setShowAdminModal(true);
        const msg = 'Admin session expired. Please sign in again.';
        setUploadError(msg);
        showToast(msg, 'error');
        return;
      }

      if (!res.ok) {
        const msg = 'Failed to clear files from app storage.';
        setUploadError(msg);
        showToast(msg, 'error');
        return;
      }

      void clearAllStoredFiles().catch(() => {});
      setStoredMetaMap({});
      setLastBatchReport([]);
      showToast('Cleared all QRC files from app storage.');
    } catch {
      const msg = 'Network error while clearing files.';
      setUploadError(msg);
      showToast(msg, 'error');
    }
  }, [isAdmin, adminSession, showToast]);

  // Global Instant Search Results (across folder names, exact filenames, normalized filenames, and notes)
  const searchResults = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return null;

    const lower = trimmed.toLowerCase();
    const normQuery = normalizeFilename(trimmed);

    const matchedFolders = ALL_QRC_FOLDERS.filter((folder) => {
      if (!folder.id) return false;
      return (
        folder.name.toLowerCase().includes(lower) ||
        folder.pathSegments.join(' ').toLowerCase().includes(lower)
      );
    });

    const matchedFiles = ALL_QRC_FILES.filter((file) => {
      const noteText = (notes[file.id] ?? '').toLowerCase();
      return (
        file.name.toLowerCase().includes(lower) ||
        normalizeFilename(file.name).includes(normQuery) ||
        file.folderDisplayPath.toLowerCase().includes(lower) ||
        noteText.includes(lower)
      );
    });

    return { folders: matchedFolders, files: matchedFiles };
  }, [searchQuery, notes]);

  const pinnedFiles = useMemo(
    () =>
      pinnedIds
        .map((id) => FILE_BY_ID[id])
        .filter((f): f is QrcFileNode => Boolean(f)),
    [pinnedIds]
  );

  const recentFiles = useMemo(
    () =>
      recentEntries
        .map((entry) => {
          const file = FILE_BY_ID[entry.id];
          return file ? { file, openedAt: entry.openedAt } : null;
        })
        .filter(
          (item): item is { file: QrcFileNode; openedAt: number } =>
            Boolean(item)
        ),
    [recentEntries]
  );

  const activeFile = activeFileId ? FILE_BY_ID[activeFileId] ?? null : null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-slate-900">
        {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
        <header className="sticky top-0 z-30 h-[52px] md:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200/90">
          <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
            {/* Zone 1: Single-line Brand Wordmark */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('browse');
                setCurrentFolderId('');
                setSearchQuery('');
              }}
              className="text-base sm:text-lg font-bold tracking-tight text-[#0B1E3D] whitespace-nowrap shrink-0 text-left"
            >
              QRC Navigator
            </button>

            {/* Zone 2: Single-line desktop nav links (Upload only in Admin View) */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-7 text-sm font-medium"
            >
              {(isAdmin
                ? ([
                    { id: 'browse', label: 'Browse' },
                    { id: 'recent', label: 'Recent' },
                    { id: 'pinned', label: 'Pinned' },
                    { id: 'drive', label: 'Google Drive' },
                    { id: 'upload', label: 'Upload' },
                  ] as const)
                : ([
                    { id: 'browse', label: 'Browse' },
                    { id: 'recent', label: 'Recent' },
                    { id: 'pinned', label: 'Pinned' },
                    { id: 'drive', label: 'Google Drive' },
                  ] as const)
              ).map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`relative py-2 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'text-[#0B1E3D] font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span className="absolute left-0 right-0 -bottom-[15px] h-0.5 bg-[#0B1E3D]" />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: 1 Primary Action (Admin Login in User View; Exit Admin in Admin View) */}
            <div className="shrink-0">
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => void handleAdminSignOut()}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-medium hover:bg-slate-100 active:scale-[0.98] transition-all inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Exit Admin</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAdminModal(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B1E3D] text-white text-xs sm:text-sm font-medium hover:bg-[#142D57] active:scale-[0.98] transition-all inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Admin</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Responsive Workspace */}
        <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 pb-24 md:py-6">
          {/* Admin Mode Workspace Bar (visible only after authenticated Admin sign-in) */}
          {isAdmin && adminSession && (
            <div className="mb-4 px-4 py-2.5 rounded-2xl bg-[#0B1E3D] text-white flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm">
                <ShieldCheck
                  className="w-4 h-4 text-emerald-300 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-medium">Admin View</span>
                <span aria-hidden="true" className="text-white/40">
                  ·
                </span>
                <span className="text-white/80">
                  Signed in as {adminSession.username}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {activeTab !== 'upload' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('upload')}
                    className="min-h-[36px] px-3 rounded-lg bg-white text-[#0B1E3D] text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Attach Files</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleAdminSignOut()}
                  className="min-h-[36px] px-3 rounded-lg bg-white/10 text-white text-xs font-medium hover:bg-white/20 whitespace-nowrap"
                >
                  User View
                </button>
              </div>
            </div>
          )}

          {/* Compact Sync / Progress & Search Strip (hidden inside Upload & Google Drive tabs) */}
          {activeTab !== 'upload' && activeTab !== 'drive' && (
            <section className="mb-5 space-y-3">
              {/* Instant Search Input */}
              <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                <div className="relative flex-1">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search QRCs or folders (e.g., WCLB, Outage, IDB, BDO, ICAO)..."
                    aria-label="Search QRCs and folders"
                    className="w-full min-h-[48px] pl-10 pr-10 rounded-xl border border-slate-200 bg-white text-[15px] text-slate-900 placeholder:text-slate-400 shadow-xs focus:border-[#0B1E3D]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Library Status Strip: clickable Upload shortcut in Admin View; read-only indicator in User View */}
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('upload')}
                    className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-200/90 hover:border-slate-300 flex items-center justify-between lg:justify-start gap-4 transition-colors shrink-0 text-left"
                  >
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500">Local Library</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {uploadedCount} / {TOTAL_QRC_FILE_COUNT} files uploaded
                      </div>
                    </div>
                    <div className="w-20 sm:w-24">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#0B1E3D] rounded-full transition-all duration-300"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-right text-slate-500 tabular-nums">
                        {progressPercent}%
                      </div>
                    </div>
                  </button>
                ) : (
                  <div className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-200/90 flex items-center justify-between lg:justify-start gap-4 shrink-0">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500">QRC Library</div>
                      <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {uploadedCount} / {TOTAL_QRC_FILE_COUNT} files available
                      </div>
                    </div>
                    <div className="w-20 sm:w-24">
                      <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#0B1E3D] rounded-full transition-all duration-300"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-right text-slate-500 tabular-nums">
                        {progressPercent}%
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Lookup Filter Buttons */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-xs text-slate-500 mr-1 whitespace-nowrap shrink-0">
                  Quick lookup:
                </span>
                {QUICK_SEARCH_TERMS.map((term) => {
                  const isActiveTerm =
                    searchQuery.trim().toLowerCase() === term.toLowerCase();
                  return (
                    <button
                      key={term}
                      type="button"
                      onClick={() =>
                        setSearchQuery(isActiveTerm ? '' : term)
                      }
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isActiveTerm
                          ? 'bg-[#0B1E3D] text-white'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {term}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Global Instant Search Overlay Results */}
          {activeTab !== 'upload' && activeTab !== 'drive' && searchResults ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-base font-semibold text-slate-900">
                  Search Results for &ldquo;{searchQuery.trim()}&rdquo;
                </h1>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {searchResults.folders.length} folders ·{' '}
                  {searchResults.files.length} files
                </span>
              </div>

              {searchResults.folders.length === 0 &&
              searchResults.files.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
                  <p className="text-sm font-medium text-slate-900">
                    No folders or QRCs matched &ldquo;{searchQuery.trim()}&rdquo;
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Try searching by acronym such as WCLB, IDB, VDB, BDO, ACA,
                    or Outage.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="mt-4 min-h-[44px] px-4 rounded-xl bg-slate-100 text-slate-800 text-sm font-medium hover:bg-slate-200"
                  >
                    Clear Search
                  </button>
                </div>
              ) : (
                <>
                  {searchResults.folders.length > 0 && (
                    <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200/80 text-xs font-medium text-slate-500">
                        Matching Folders ({searchResults.folders.length})
                      </div>
                      <div className="divide-y divide-slate-200/80">
                        {searchResults.folders.map((folder) => {
                          const recursiveFiles = getFolderFilesRecursive(folder);
                          const up = recursiveFiles.filter((f) =>
                            Boolean(storedMetaMap[f.id])
                          ).length;
                          return (
                            <button
                              key={folder.id}
                              type="button"
                              onClick={() => navigateToFolder(folder.id)}
                              className="w-full min-h-[60px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-slate-100/80 transition-colors"
                            >
                              <div className="flex items-center gap-3.5 min-w-0">
                                <div className="w-10 h-10 rounded-xl bg-[#0B1E3D]/10 text-[#0B1E3D] flex items-center justify-center shrink-0">
                                  <Folder className="w-5 h-5" aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-[15px] font-semibold text-slate-900 truncate">
                                    {folder.name}
                                  </div>
                                  <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                                    <span className="truncate">
                                      QRC / {folder.pathSegments.join(' / ')}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums shrink-0">
                                      {up}/{recursiveFiles.length} uploaded
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {searchResults.files.length > 0 && (
                    <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200/80 text-xs font-medium text-slate-500">
                        Matching Files ({searchResults.files.length})
                      </div>
                      <div>
                        {searchResults.files.map((file) => (
                          <FileListRow
                            key={file.id}
                            file={file}
                            storedMeta={storedMetaMap[file.id]}
                            isPinned={pinnedSet.has(file.id)}
                            hasNote={Boolean(notes[file.id]?.trim())}
                            isAdmin={isAdmin}
                            showFolderPath
                            onOpen={handleOpenFile}
                            onTogglePin={handleTogglePin}
                            onQuickUpload={(node, f) =>
                              void handleUploadSingleForNode(node, f)
                            }
                          />
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {/* BROWSE VIEW */}
              {activeTab === 'browse' && (
                <motion.div
                  key="tab-browse"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
                >
                  {/* Desktop Collapsible Folder Tree Sidebar */}
                  <aside className="hidden lg:block lg:col-span-4 xl:col-span-3 sticky top-20 bg-white rounded-2xl border border-slate-200/90 p-3">
                    <div className="px-2.5 pt-1 pb-2.5 mb-1 border-b border-slate-100 flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-500">
                        Folder Hierarchy
                      </span>
                      <span className="font-mono text-xs text-slate-400 tabular-nums">
                        {uploadedCount}/{TOTAL_QRC_FILE_COUNT}
                      </span>
                    </div>
                    <FolderTreeSidebar
                      currentFolderId={currentFolderId}
                      expandedFolderIds={expandedSet}
                      storedMetaMap={storedMetaMap}
                      onSelectFolder={navigateToFolder}
                      onToggleExpand={toggleExpandFolder}
                    />
                  </aside>

                  {/* Main Folder & File Browser */}
                  <main className="lg:col-span-8 xl:col-span-9 space-y-4 min-w-0">
                    {/* Breadcrumb & Up One Level Bar */}
                    <div className="bg-white rounded-2xl border border-slate-200/90 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto no-scrollbar">
                        {currentFolderId && (
                          <button
                            type="button"
                            onClick={navigateUpOneLevel}
                            aria-label="Go up one folder level"
                            className="min-h-[44px] px-3 mr-1 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                          >
                            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>Back</span>
                          </button>
                        )}

                        <nav
                          aria-label="Folder breadcrumb"
                          className="flex items-center gap-1 text-sm min-w-0"
                        >
                          {breadcrumbs.map((crumb, idx) => {
                            const isLast = idx === breadcrumbs.length - 1;
                            return (
                              <React.Fragment key={crumb.id || 'root'}>
                                {idx > 0 && (
                                  <ChevronRight
                                    className="w-4 h-4 text-slate-300 shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() => navigateToFolder(crumb.id)}
                                  className={`min-h-[44px] px-2 rounded-lg whitespace-nowrap transition-colors ${
                                    isLast
                                      ? 'font-semibold text-[#0B1E3D]'
                                      : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                                  }`}
                                >
                                  {crumb.label}
                                </button>
                              </React.Fragment>
                            );
                          })}
                        </nav>
                      </div>

                      {/* Mobile collapsible tree toggle */}
                      <button
                        type="button"
                        onClick={() => setShowMobileTree((prev) => !prev)}
                        aria-expanded={showMobileTree}
                        className="lg:hidden min-h-[44px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                      >
                        <FolderTree className="w-4 h-4" aria-hidden="true" />
                        <span>{showMobileTree ? 'Hide Tree' : 'Tree'}</span>
                      </button>
                    </div>

                    {/* Optional Mobile Collapsible Folder Tree */}
                    {showMobileTree && (
                      <div className="lg:hidden bg-white rounded-2xl border border-slate-200/90 p-3">
                        <FolderTreeSidebar
                          currentFolderId={currentFolderId}
                          expandedFolderIds={expandedSet}
                          storedMetaMap={storedMetaMap}
                          onSelectFolder={navigateToFolder}
                          onToggleExpand={toggleExpandFolder}
                        />
                      </div>
                    )}

                    {/* Current Folder Heading & Summary */}
                    <div className="flex items-baseline justify-between gap-3 px-1">
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                        {currentFolder.id ? currentFolder.name : 'QRC Library'}
                      </h1>
                      <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                        {(() => {
                          const allInFolder =
                            getFolderFilesRecursive(currentFolder);
                          const upInFolder = allInFolder.filter((f) =>
                            Boolean(storedMetaMap[f.id])
                          ).length;
                          return `${upInFolder} / ${allInFolder.length} uploaded`;
                        })()}
                      </span>
                    </div>

                    {/* Subfolders Section */}
                    {currentFolder.folders.length > 0 && (
                      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200/80 text-xs font-medium text-slate-500">
                          Folders ({currentFolder.folders.length})
                        </div>
                        <div className="divide-y divide-slate-200/80">
                          {currentFolder.folders.map((sub) => {
                            const subFiles = getFolderFilesRecursive(sub);
                            const subUploaded = subFiles.filter((f) =>
                              Boolean(storedMetaMap[f.id])
                            ).length;
                            const isComplete =
                              subUploaded === subFiles.length &&
                              subFiles.length > 0;

                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => navigateToFolder(sub.id)}
                                className="w-full min-h-[62px] px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/90 active:bg-slate-100/80 transition-colors"
                              >
                                <div className="flex items-center gap-3.5 min-w-0">
                                  <div className="w-10 h-10 rounded-xl bg-[#0B1E3D]/[0.07] text-[#0B1E3D] flex items-center justify-center shrink-0">
                                    <FolderOpen
                                      className="w-5 h-5"
                                      aria-hidden="true"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[15px] font-semibold text-slate-900 truncate">
                                      {sub.name}
                                    </div>
                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                                      {sub.folders.length > 0 && (
                                        <>
                                          <span>
                                            {sub.folders.length}{' '}
                                            {sub.folders.length === 1
                                              ? 'subfolder'
                                              : 'subfolders'}
                                          </span>
                                          <span
                                            aria-hidden="true"
                                            className="text-slate-300"
                                          >
                                            ·
                                          </span>
                                        </>
                                      )}
                                      <span className="font-mono tabular-nums">
                                        {subFiles.length}{' '}
                                        {subFiles.length === 1
                                          ? 'file'
                                          : 'files'}
                                      </span>
                                      <span
                                        aria-hidden="true"
                                        className="text-slate-300"
                                      >
                                        ·
                                      </span>
                                      <span
                                        className={`font-mono tabular-nums ${
                                          isComplete
                                            ? 'text-emerald-700 font-medium'
                                            : 'text-slate-500'
                                        }`}
                                      >
                                        {subUploaded}/{subFiles.length} uploaded
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <ChevronRight
                                  className="w-4 h-4 text-slate-400 shrink-0"
                                  aria-hidden="true"
                                />
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* Files Section */}
                    {currentFolder.files.length > 0 && (
                      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200/80 text-xs font-medium text-slate-500">
                          {currentFolder.id
                            ? `Files (${currentFolder.files.length})`
                            : `Root Files (${currentFolder.files.length})`}
                        </div>
                        <div>
                          {currentFolder.files.map((file) => (
                            <FileListRow
                              key={file.id}
                              file={file}
                              storedMeta={storedMetaMap[file.id]}
                              isPinned={pinnedSet.has(file.id)}
                              hasNote={Boolean(notes[file.id]?.trim())}
                              isAdmin={isAdmin}
                              onOpen={handleOpenFile}
                              onTogglePin={handleTogglePin}
                              onQuickUpload={(node, f) =>
                                void handleUploadSingleForNode(node, f)
                              }
                            />
                          ))}
                        </div>
                      </section>
                    )}
                  </main>
                </motion.div>
              )}

              {/* RECENT VIEW */}
              {activeTab === 'recent' && (
                <motion.main
                  key="tab-recent"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="space-y-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                        Recently Opened QRCs
                      </h1>
                      <p className="text-sm text-slate-500 mt-0.5">
                        Quickly return to the last documents opened on this
                        device.
                      </p>
                    </div>
                    {recentFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setRecentEntries([])}
                        className="min-h-[44px] px-3.5 rounded-xl text-xs font-medium text-slate-600 hover:bg-slate-200/70 whitespace-nowrap shrink-0"
                      >
                        Clear History
                      </button>
                    )}
                  </div>

                  {recentFiles.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center">
                      <Clock
                        className="w-8 h-8 text-slate-300 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="mt-3 text-sm font-medium text-slate-900">
                        No recently opened QRCs yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Open any file from Browse or Search and it will appear
                        here for one-tap access.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('browse')}
                        className="mt-5 min-h-[44px] px-5 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium hover:bg-[#142D57]"
                      >
                        Browse QRC Folders
                      </button>
                    </div>
                  ) : (
                    <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                      {recentFiles.map(({ file, openedAt }) => (
                        <div key={file.id} className="relative">
                          <FileListRow
                            file={file}
                            storedMeta={storedMetaMap[file.id]}
                            isPinned={pinnedSet.has(file.id)}
                            hasNote={Boolean(notes[file.id]?.trim())}
                            isAdmin={isAdmin}
                            showFolderPath
                            onOpen={handleOpenFile}
                            onTogglePin={handleTogglePin}
                            onQuickUpload={(node, f) =>
                              void handleUploadSingleForNode(node, f)
                            }
                          />
                          <span className="hidden sm:inline-block pointer-events-none absolute right-24 top-3.5 text-[11px] font-mono text-slate-400 tabular-nums">
                            {formatRelativeTime(openedAt)}
                          </span>
                        </div>
                      ))}
                    </section>
                  )}
                </motion.main>
              )}

              {/* PINNED VIEW */}
              {activeTab === 'pinned' && (
                <motion.main
                  key="tab-pinned"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="space-y-4"
                >
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                      Pinned & Starred QRCs
                    </h1>
                    <p className="text-sm text-slate-500 mt-0.5">
                      Keep high-frequency gate and disruption cards one tap
                      away.
                    </p>
                  </div>

                  {pinnedFiles.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200/90 p-10 text-center">
                      <Star
                        className="w-8 h-8 text-slate-300 mx-auto"
                        aria-hidden="true"
                      />
                      <p className="mt-3 text-sm font-medium text-slate-900">
                        No pinned QRCs yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                        Tap the star icon on any file row or inside the document
                        viewer to pin it here across sessions.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('browse')}
                        className="mt-5 min-h-[44px] px-5 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium hover:bg-[#142D57]"
                      >
                        Browse QRC Folders
                      </button>
                    </div>
                  ) : (
                    <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
                      {pinnedFiles.map((file) => (
                        <FileListRow
                          key={file.id}
                          file={file}
                          storedMeta={storedMetaMap[file.id]}
                          isPinned
                          hasNote={Boolean(notes[file.id]?.trim())}
                          isAdmin={isAdmin}
                          showFolderPath
                          onOpen={handleOpenFile}
                          onTogglePin={handleTogglePin}
                          onQuickUpload={(node, f) =>
                            void handleUploadSingleForNode(node, f)
                          }
                        />
                      ))}
                    </section>
                  )}
                </motion.main>
              )}

              {/* GOOGLE DRIVE SYNC VIEW */}
              {activeTab === 'drive' && (
                <motion.main
                  key="tab-drive"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                >
                  <GoogleDrivePanel
                    storedMetaMap={storedMetaMap}
                    publicDriveSummary={publicDriveSummary}
                    onRefreshAppCatalog={refreshAppCatalog}
                    onNotify={showToast}
                    onOpenLocalFile={handleOpenFile}
                  />
                </motion.main>
              )}

              {/* UPLOAD VIEW (Admin Only) */}
              {isAdmin && activeTab === 'upload' && (
                <motion.main
                  key="tab-upload"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                >
                  <UploadPanel
                    storedMetaMap={storedMetaMap}
                    allowNormalizedMatch={allowNormalizedMatch}
                    onToggleNormalizedMatch={setAllowNormalizedMatch}
                    skipAlreadyUploaded={skipAlreadyUploaded}
                    onToggleSkipAlreadyUploaded={setSkipAlreadyUploaded}
                    unmatchedQueue={unmatchedQueue}
                    failedUploads={failedUploads}
                    lastBatchReport={lastBatchReport}
                    isProcessingUpload={isProcessingUpload}
                    uploadProgress={uploadProgress}
                    uploadError={uploadError}
                    onProcessIncomingFiles={handleProcessIncomingFiles}
                    onAssignUnmatched={handleAssignUnmatched}
                    onDismissUnmatched={handleDismissUnmatched}
                    onRetryFailedAll={handleRetryFailedAll}
                    onRetryFailedSingle={handleRetryFailedSingle}
                    onDismissFailed={handleDismissFailed}
                    onQuickUploadSingle={handleUploadSingleForNode}
                    onDeleteStoredFile={handleDeleteStoredFile}
                    onClearAllFiles={handleClearAllFiles}
                    onOpenFile={handleOpenFile}
                  />
                </motion.main>
              )}
            </AnimatePresence>
          )}
        </div>

        {/* Mobile Sticky Bottom Tab Bar (<= 15% aggregate sticky height with top bar) */}
        <nav
          aria-label="Mobile bottom navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 pb-safe"
        >
          <div className={`grid h-14 ${isAdmin ? 'grid-cols-5' : 'grid-cols-4'}`}>
            {(isAdmin
              ? ([
                  { id: 'browse', label: 'Browse', Icon: Folder },
                  { id: 'recent', label: 'Recent', Icon: Clock },
                  { id: 'pinned', label: 'Pinned', Icon: Star },
                  { id: 'drive', label: 'Drive', Icon: Cloud },
                  { id: 'upload', label: 'Upload', Icon: Upload },
                ] as const)
              : ([
                  { id: 'browse', label: 'Browse', Icon: Folder },
                  { id: 'recent', label: 'Recent', Icon: Clock },
                  { id: 'pinned', label: 'Pinned', Icon: Star },
                  { id: 'drive', label: 'Drive', Icon: Cloud },
                ] as const)
            ).map(({ id, label, Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    isActive ? 'text-[#0B1E3D]' : 'text-slate-500'
                  }`}
                >
                  <Icon
                    className="w-5 h-5"
                    strokeWidth={isActive ? 2.25 : 1.75}
                    fill={id === 'pinned' && isActive ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />
                  <span className="text-[11px] font-medium tracking-tight leading-none">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Subtle Non-Intrusive Toast Notification */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.16 }}
              role={toast.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`fixed bottom-20 md:bottom-6 right-4 left-4 sm:left-auto sm:max-w-md z-50 px-4 py-3 rounded-xl shadow-lg flex items-center gap-2.5 text-sm ${
                toast.type === 'error'
                  ? 'bg-red-700 text-white'
                  : 'bg-[#0B1E3D] text-white'
              }`}
            >
              {toast.type === 'error' ? (
                <AlertCircle
                  className="w-4 h-4 text-red-200 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="flex-1 min-w-0">{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-white/70 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Full-Screen In-App Document Viewer Modal */}
        <DocumentViewerModal
          file={activeFile}
          storedMeta={activeFile ? storedMetaMap[activeFile.id] : undefined}
          isPinned={activeFile ? pinnedSet.has(activeFile.id) : false}
          isAdmin={isAdmin}
          isUploading={isProcessingUpload}
          uploadError={uploadError}
          note={activeFile ? notes[activeFile.id] ?? '' : ''}
          onClose={() => {
            setActiveFileId(null);
            setUploadError(null);
          }}
          onTogglePin={handleTogglePin}
          onSaveNote={handleSaveNote}
          onUploadFileForNode={handleUploadSingleForNode}
          onDeleteStoredFile={handleDeleteStoredFile}
        />

        {/* Server-Verified Admin Sign-In & First-Run Setup Modal */}
        {showAdminModal && (
          <AdminLoginModal
            isOpen={showAdminModal}
            onClose={() => setShowAdminModal(false)}
            onAuthenticated={handleAdminAuthenticated}
          />
        )}
      </div>
    </MotionConfig>
  );
}
