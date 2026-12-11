'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  CloudUpload,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_QRC_FILES,
  ALL_QRC_FOLDERS,
  FOLDER_BY_ID,
  formatBytes,
  getFolderFilesRecursive,
  TOTAL_QRC_FILE_COUNT,
  type QrcFileNode,
} from '@/lib/qrc-catalog';
import type { StoredFileMeta } from '@/lib/storage';
import {
  clearCachedGoogleDriveToken,
  getGoogleDriveAccessToken,
  initGoogleDriveAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  type GoogleDriveUser,
} from '@/lib/google-drive-auth';
import type {
  DriveFolderInfo,
  DriveFolderMapResult,
  DriveStatusResult,
  DriveSyncedFileInfo,
} from '@/lib/google-drive-server';

const DEFAULT_ROOT_FOLDER_NAME = 'QRC Library';

function buildDefaultFolderList(rootName: string): DriveFolderInfo[] {
  return ALL_QRC_FOLDERS.map((folder) => {
    const isRoot = folder.id === '';
    return {
      folderId: folder.id,
      name: isRoot ? rootName : folder.name,
      displayPath: isRoot
        ? rootName
        : `${rootName} / ${folder.pathSegments.join(' / ')}`,
      depth: folder.pathSegments.length,
      driveFolderId: null,
      webViewLink: null,
      isPublic: false,
      created: false,
    };
  });
}

export interface PublicDriveSummary {
  rootFolderUrl: string | null;
  rootIsPublic: boolean;
  publicCount: number;
  updatedAt: number;
}

interface GoogleDrivePanelProps {
  storedMetaMap: Record<string, StoredFileMeta>;
  publicDriveSummary: PublicDriveSummary | null;
  onRefreshAppCatalog: () => Promise<void>;
  onNotify: (message: string, type?: 'success' | 'error') => void;
  onOpenLocalFile: (node: QrcFileNode) => void;
}

type ConfirmAction =
  | {
      kind: 'create-folders';
      rootFolderName: string;
      makePublic: boolean;
      missingCount: number;
    }
  | {
      kind: 'save-batch';
      overwrite: boolean;
      makePublic: boolean;
      nodes: QrcFileNode[];
      newCount: number;
      overwriteCount: number;
      makePublicCount: number;
    }
  | {
      kind: 'save-single';
      node: QrcFileNode;
      overwrite: boolean;
      makePublic: boolean;
    }
  | {
      kind: 'trash-single';
      node: QrcFileNode;
      driveFileId: string;
    };

interface FailedDriveSyncItem {
  node: QrcFileNode;
  overwrite: boolean;
  makePublic: boolean;
  error: string;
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

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function GoogleDrivePanel({
  storedMetaMap,
  publicDriveSummary,
  onRefreshAppCatalog,
  onNotify,
  onOpenLocalFile,
}: GoogleDrivePanelProps) {
  const [driveUser, setDriveUser] = useState<GoogleDriveUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getGoogleDriveAccessToken()
  );
  const [needsAuth, setNeedsAuth] = useState<boolean>(
    () => !getGoogleDriveAccessToken()
  );
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [rootFolderName, setRootFolderName] = useState<string>(
    DEFAULT_ROOT_FOLDER_NAME
  );
  const [rootFolderUrl, setRootFolderUrl] = useState<string | null>(
    publicDriveSummary?.rootFolderUrl ?? null
  );
  const [rootIsPublic, setRootIsPublic] = useState<boolean>(
    publicDriveSummary?.rootIsPublic ?? false
  );
  const [driveFolders, setDriveFolders] = useState<DriveFolderInfo[]>(() =>
    buildDefaultFolderList(DEFAULT_ROOT_FOLDER_NAME)
  );
  const [showFolderTree, setShowFolderTree] = useState(true);
  const [isCreatingFolders, setIsCreatingFolders] = useState(false);
  const [syncedFiles, setSyncedFiles] = useState<
    Record<string, DriveSyncedFileInfo>
  >({});
  const [syncError, setSyncError] = useState<string | null>(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    completed: number;
    total: number;
    currentName?: string;
  } | null>(null);
  const [failedItems, setFailedItems] = useState<FailedDriveSyncItem[]>([]);
  const cancelSyncRef = useRef(false);

  const [pendingConfirm, setPendingConfirm] = useState<ConfirmAction | null>(
    null
  );

  const [filterMode, setFilterMode] = useState<'unsynced' | 'synced' | 'all'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');

  const handleTokenExpired = useCallback(() => {
    clearCachedGoogleDriveToken();
    setAccessToken(null);
    setNeedsAuth(true);
    setAuthError(
      'Your Google Drive session expired. Please sign in with Google again.'
    );
  }, []);

  const fetchDriveStatus = useCallback(
    async (token: string, targetRoot = DEFAULT_ROOT_FOLDER_NAME) => {
      setIsLoadingStatus(true);
      setSyncError(null);
      try {
        const res = await fetch(
          `/api/drive/status?rootFolderName=${encodeURIComponent(targetRoot)}`,
          {
            method: 'GET',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        const data = await readJsonSafe<DriveStatusResult & { error?: string }>(
          res
        );

        if (res.status === 401) {
          handleTokenExpired();
          return;
        }

        if (!res.ok || !data) {
          throw new Error(
            data?.error || 'Could not retrieve Google Drive status.'
          );
        }

        setRootFolderUrl(data.rootFolderUrl);
        setRootIsPublic(Boolean(data.rootIsPublic));
        if (data.rootFolderName) {
          setRootFolderName(data.rootFolderName);
        }
        if (Array.isArray(data.folders) && data.folders.length > 0) {
          setDriveFolders(data.folders);
        }
        setSyncedFiles(data.syncedFiles || {});
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to check Google Drive status.';
        setSyncError(msg);
      } finally {
        setIsLoadingStatus(false);
      }
    },
    [handleTokenExpired]
  );

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (user, token) => {
        setDriveUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!accessToken || needsAuth) return;
    let active = true;

    const loadStatus = async () => {
      try {
        const res = await fetch(
          `/api/drive/status?rootFolderName=${encodeURIComponent(
            DEFAULT_ROOT_FOLDER_NAME
          )}`,
          {
            method: 'GET',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${accessToken}` },
          }
        );
        const data = await readJsonSafe<DriveStatusResult & { error?: string }>(
          res
        );
        if (!active) return;

        if (res.status === 401) {
          handleTokenExpired();
          return;
        }
        if (!res.ok || !data) {
          setSyncError(
            data?.error || 'Could not retrieve Google Drive status.'
          );
          return;
        }

        setRootFolderUrl(data.rootFolderUrl);
        setRootIsPublic(Boolean(data.rootIsPublic));
        if (data.rootFolderName) {
          setRootFolderName(data.rootFolderName);
        }
        if (Array.isArray(data.folders) && data.folders.length > 0) {
          setDriveFolders(data.folders);
        }
        setSyncedFiles(data.syncedFiles || {});
        setSyncError(null);
      } catch (err) {
        if (!active) return;
        setSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to check Google Drive status.'
        );
      }
    };

    void loadStatus();
    return () => {
      active = false;
    };
  }, [accessToken, needsAuth, handleTokenExpired]);

  const handleGoogleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    setSyncError(null);
    try {
      const { user, accessToken: freshToken } = await signInWithGoogleDrive();
      setDriveUser(user);
      setAccessToken(freshToken);
      setNeedsAuth(false);
      onNotify(
        `Connected Google Drive as ${user.email || user.displayName || 'Google user'}.`
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or could not be completed.';
      setAuthError(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    cancelSyncRef.current = true;
    await signOutGoogleDrive();
    setDriveUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setDriveFolders(buildDefaultFolderList(DEFAULT_ROOT_FOLDER_NAME));
    setRootFolderName(DEFAULT_ROOT_FOLDER_NAME);
    setSyncedFiles({});
    setFailedItems([]);
    setSyncError(null);
    setAuthError(null);
    onNotify('Disconnected Google Drive.');
  };

  const localAvailableFiles = useMemo(
    () => ALL_QRC_FILES.filter((node) => Boolean(storedMetaMap[node.id])),
    [storedMetaMap]
  );

  const syncedCount = useMemo(
    () =>
      ALL_QRC_FILES.filter((node) => Boolean(syncedFiles[node.id])).length,
    [syncedFiles]
  );

  const publicSyncedCount = useMemo(
    () =>
      ALL_QRC_FILES.filter((node) => Boolean(syncedFiles[node.id]?.isPublic))
        .length,
    [syncedFiles]
  );

  const filesNeedingPublicPush = useMemo(
    () =>
      localAvailableFiles.filter(
        (node) => !syncedFiles[node.id] || !syncedFiles[node.id]?.isPublic
      ),
    [localAvailableFiles, syncedFiles]
  );

  const syncPercent = Math.round((syncedCount / TOTAL_QRC_FILE_COUNT) * 100);
  const totalFolderCount = ALL_QRC_FOLDERS.length;
  const createdFolderCount = useMemo(
    () => driveFolders.filter((f) => Boolean(f.driveFolderId)).length,
    [driveFolders]
  );
  const missingFolderCount = Math.max(0, totalFolderCount - createdFolderCount);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ALL_QRC_FILES.filter((node) => {
      const isSynced = Boolean(syncedFiles[node.id]);
      if (filterMode === 'unsynced' && isSynced) return false;
      if (filterMode === 'synced' && !isSynced) return false;
      if (!q) return true;
      return (
        node.name.toLowerCase().includes(q) ||
        node.folderDisplayPath.toLowerCase().includes(q)
      );
    });
  }, [filterMode, searchQuery, syncedFiles]);

  const ensureFoldersOnServer = useCallback(
    async (
      token: string,
      makePublic: boolean,
      targetRootName = DEFAULT_ROOT_FOLDER_NAME
    ): Promise<DriveFolderMapResult> => {
      const res = await fetch('/api/drive/ensure-folders', {
        method: 'POST',
        cache: 'no-store',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          makePublic,
          rootFolderName: targetRootName,
        }),
      });
      const data = await readJsonSafe<
        DriveFolderMapResult & { error?: string }
      >(res);

      if (res.status === 401) {
        handleTokenExpired();
        throw new Error('Google Drive session expired. Please sign in again.');
      }

      if (!res.ok || !data?.folderIds) {
        throw new Error(
          data?.error || 'Could not create QRC Library folders in Google Drive.'
        );
      }

      setRootFolderUrl(data.rootFolderUrl);
      setRootIsPublic(Boolean(data.rootIsPublic));
      if (data.rootFolderName) {
        setRootFolderName(data.rootFolderName);
      }
      if (Array.isArray(data.folders) && data.folders.length > 0) {
        setDriveFolders(data.folders);
      }
      return data;
    },
    [handleTokenExpired]
  );

  const executeCreateFolders = useCallback(
    async (targetRootName: string, makePublic: boolean) => {
      const token = accessToken || getGoogleDriveAccessToken();
      if (!token) {
        setNeedsAuth(true);
        return;
      }

      setIsCreatingFolders(true);
      setSyncError(null);
      try {
        const result = await ensureFoldersOnServer(
          token,
          makePublic,
          targetRootName
        );
        await onRefreshAppCatalog();
        setShowFolderTree(true);
        if (result.createdCount > 0) {
          onNotify(
            `Created ${result.createdCount} ${
              result.createdCount === 1 ? 'folder' : 'folders'
            } — all ${totalFolderCount} folders & subfolders are ready in "${result.rootFolderName}".`
          );
        } else {
          onNotify(
            `Verified all ${totalFolderCount} folders & subfolders in "${result.rootFolderName}"${
              result.rootIsPublic ? ' (public read-only)' : ''
            }.`
          );
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to create QRC Library folders in Google Drive.';
        setSyncError(message);
        onNotify(message, 'error');
      } finally {
        setIsCreatingFolders(false);
      }
    },
    [
      accessToken,
      ensureFoldersOnServer,
      onRefreshAppCatalog,
      onNotify,
      totalFolderCount,
    ]
  );

  const syncSingleNodeRequest = useCallback(
    async (params: {
      token: string;
      node: QrcFileNode;
      parentFolderId?: string;
      rootFolderName?: string;
      overwrite: boolean;
      makePublic: boolean;
    }): Promise<{
      status: 'created' | 'updated' | 'skipped';
      file: DriveSyncedFileInfo;
    }> => {
      const retryDelays = [900, 2200];
      let lastErr: unknown = null;

      for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
        try {
          const res = await fetch('/api/drive/sync-file', {
            method: 'POST',
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${params.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              nodeId: params.node.id,
              parentFolderId: params.parentFolderId,
              rootFolderName: params.rootFolderName ?? DEFAULT_ROOT_FOLDER_NAME,
              overwrite: params.overwrite,
              makePublic: params.makePublic,
            }),
          });

          const data = await readJsonSafe<{
            status?: 'created' | 'updated' | 'skipped';
            file?: DriveSyncedFileInfo;
            error?: string;
          }>(res);

          if (res.status === 401) {
            handleTokenExpired();
            throw new Error(
              'Google Drive session expired. Please sign in again.'
            );
          }

          if (res.ok && data?.file && data.status) {
            return { status: data.status, file: data.file };
          }

          if (
            [408, 429, 500, 502, 503, 504].includes(res.status) &&
            attempt < retryDelays.length
          ) {
            await delayMs(retryDelays[attempt]);
            continue;
          }

          throw new Error(
            data?.error ||
              `Failed to save "${params.node.name}" to Google Drive (HTTP ${res.status}).`
          );
        } catch (err) {
          lastErr = err;
          const isAuthErr =
            err instanceof Error &&
            err.message.toLowerCase().includes('session expired');
          if (!isAuthErr && attempt < retryDelays.length) {
            await delayMs(retryDelays[attempt]);
            continue;
          }
          throw err;
        }
      }

      throw lastErr instanceof Error
        ? lastErr
        : new Error(`Unable to save "${params.node.name}" to Google Drive.`);
    },
    [handleTokenExpired]
  );

  const executeBatchSync = useCallback(
    async (nodes: QrcFileNode[], overwrite: boolean, makePublic: boolean) => {
      const token = accessToken || getGoogleDriveAccessToken();
      if (!token) {
        setNeedsAuth(true);
        return;
      }

      cancelSyncRef.current = false;
      setIsSyncing(true);
      setSyncError(null);
      setSyncProgress({
        completed: 0,
        total: nodes.length,
        currentName: makePublic
          ? `Creating ${DEFAULT_ROOT_FOLDER_NAME} folders in Google Drive & setting public access...`
          : `Preparing ${DEFAULT_ROOT_FOLDER_NAME} folders in Google Drive...`,
      });

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const newFailures: FailedDriveSyncItem[] = [];

      try {
        const hierarchy = await ensureFoldersOnServer(
          token,
          makePublic,
          DEFAULT_ROOT_FOLDER_NAME
        );

        for (let i = 0; i < nodes.length; i += 1) {
          if (cancelSyncRef.current) break;

          const node = nodes[i];
          setSyncProgress({
            completed: i,
            total: nodes.length,
            currentName: node.name,
          });

          const folderKey = node.folderPath.join('/');
          const parentFolderId =
            hierarchy.folderIds[folderKey] ?? hierarchy.rootFolderId;

          try {
            const result = await syncSingleNodeRequest({
              token,
              node,
              parentFolderId,
              overwrite,
              makePublic,
            });

            if (result.status === 'created') createdCount += 1;
            else if (result.status === 'updated') updatedCount += 1;
            else skippedCount += 1;

            setSyncedFiles((prev) => ({
              ...prev,
              [node.id]: result.file,
            }));
            setFailedItems((prev) =>
              prev.filter((item) => item.node.id !== node.id)
            );
          } catch (err) {
            const message =
              err instanceof Error
                ? err.message
                : `Unable to save "${node.name}" to Google Drive.`;
            newFailures.push({ node, overwrite, makePublic, error: message });
            if (message.toLowerCase().includes('session expired')) {
              break;
            }
          }

          setSyncProgress({
            completed: i + 1,
            total: nodes.length,
            currentName: node.name,
          });
        }

        // Refresh app catalog so User View & Document Viewer immediately pick up the public Drive links
        await onRefreshAppCatalog();

        if (newFailures.length > 0) {
          setFailedItems((prev) => {
            const map = new Map(prev.map((item) => [item.node.id, item]));
            for (const f of newFailures) {
              map.set(f.node.id, f);
            }
            return Array.from(map.values());
          });
          setSyncError(
            `${newFailures.length} ${
              newFailures.length === 1 ? 'file failed' : 'files failed'
            } to push to Google Drive. You can retry them below.`
          );
        }

        const totalProcessed = createdCount + updatedCount + skippedCount;
        if (cancelSyncRef.current) {
          onNotify(
            `Sync paused after processing ${totalProcessed} ${
              totalProcessed === 1 ? 'file' : 'files'
            } in Google Drive.`
          );
        } else if (newFailures.length === 0) {
          const parts: string[] = [];
          if (createdCount > 0) parts.push(`${createdCount} uploaded`);
          if (updatedCount > 0) parts.push(`${updatedCount} updated`);
          if (skippedCount > 0) parts.push(`${skippedCount} shared publicly`);
          onNotify(
            `Google Drive push complete (${parts.join(', ') || 'all synced'}) and linked for deployed app users.`
          );
        } else {
          onNotify(
            `Processed ${totalProcessed} files; ${newFailures.length} need retry.`,
            'error'
          );
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to push files to Google Drive.';
        setSyncError(message);
        onNotify(message, 'error');
      } finally {
        setIsSyncing(false);
        setSyncProgress(null);
      }
    },
    [
      accessToken,
      ensureFoldersOnServer,
      syncSingleNodeRequest,
      onRefreshAppCatalog,
      onNotify,
    ]
  );

  const executeTrashSingle = useCallback(
    async (node: QrcFileNode, driveFileId: string) => {
      const token = accessToken || getGoogleDriveAccessToken();
      if (!token) {
        setNeedsAuth(true);
        return;
      }

      setIsSyncing(true);
      setSyncError(null);
      try {
        const res = await fetch(
          `/api/drive/file?fileId=${encodeURIComponent(driveFileId)}`,
          {
            method: 'DELETE',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          }
        );

        const data = await readJsonSafe<{ error?: string }>(res);
        if (res.status === 401) {
          handleTokenExpired();
          return;
        }
        if (!res.ok) {
          throw new Error(
            data?.error || `Could not remove "${node.name}" from Google Drive.`
          );
        }

        setSyncedFiles((prev) => {
          const next = { ...prev };
          delete next[node.id];
          return next;
        });
        await onRefreshAppCatalog();
        onNotify(`Moved "${node.name}" to Google Drive Trash.`);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to remove file from Google Drive.';
        setSyncError(msg);
        onNotify(msg, 'error');
      } finally {
        setIsSyncing(false);
      }
    },
    [accessToken, handleTokenExpired, onRefreshAppCatalog, onNotify]
  );

  const handleConfirmAction = async () => {
    const action = pendingConfirm;
    setPendingConfirm(null);
    if (!action) return;

    if (action.kind === 'create-folders') {
      await executeCreateFolders(action.rootFolderName, action.makePublic);
    } else if (action.kind === 'save-batch') {
      await executeBatchSync(action.nodes, action.overwrite, action.makePublic);
    } else if (action.kind === 'save-single') {
      await executeBatchSync(
        [action.node],
        action.overwrite,
        action.makePublic
      );
    } else if (action.kind === 'trash-single') {
      await executeTrashSingle(action.node, action.driveFileId);
    }
  };

  const requestCreateAllFolders = () => {
    setPendingConfirm({
      kind: 'create-folders',
      rootFolderName: DEFAULT_ROOT_FOLDER_NAME,
      makePublic: true,
      missingCount: missingFolderCount,
    });
  };

  const requestPushAllPublic = () => {
    const targetNodes =
      filesNeedingPublicPush.length > 0
        ? filesNeedingPublicPush
        : localAvailableFiles;
    if (targetNodes.length === 0) return;

    const newCount = targetNodes.filter((n) => !syncedFiles[n.id]).length;
    const makePublicCount = targetNodes.filter(
      (n) => Boolean(syncedFiles[n.id]) && !syncedFiles[n.id]?.isPublic
    ).length;

    setPendingConfirm({
      kind: 'save-batch',
      overwrite: false,
      makePublic: true,
      nodes: targetNodes,
      newCount,
      overwriteCount: 0,
      makePublicCount,
    });
  };

  const requestOverwriteAllPublic = () => {
    if (localAvailableFiles.length === 0) return;
    const overwriteCount = localAvailableFiles.filter((n) =>
      Boolean(syncedFiles[n.id])
    ).length;
    const newCount = localAvailableFiles.length - overwriteCount;
    setPendingConfirm({
      kind: 'save-batch',
      overwrite: true,
      makePublic: true,
      nodes: localAvailableFiles,
      newCount,
      overwriteCount,
      makePublicCount: 0,
    });
  };

  const requestRetryFailed = () => {
    if (failedItems.length === 0) return;
    const overwrite = failedItems.some((item) => item.overwrite);
    const makePublic = failedItems.some((item) => item.makePublic);
    const nodes = failedItems.map((item) => item.node);
    const overwriteCount = overwrite
      ? nodes.filter((n) => Boolean(syncedFiles[n.id])).length
      : 0;
    const newCount = nodes.filter((n) => !syncedFiles[n.id]).length;
    setPendingConfirm({
      kind: 'save-batch',
      overwrite,
      makePublic,
      nodes,
      newCount,
      overwriteCount,
      makePublicCount: makePublic ? nodes.length - newCount - overwriteCount : 0,
    });
  };

  // Unauthenticated / Connect Screen (also shows public Drive library if already published!)
  if (needsAuth || !accessToken) {
    return (
      <div className="space-y-6 max-w-2xl mx-auto">
        {publicDriveSummary?.rootFolderUrl && (
          <section className="bg-white rounded-2xl border border-emerald-200 p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Public Google Drive Library Active</span>
                </div>
                <h2 className="mt-1 text-base font-semibold text-slate-900">
                  {publicDriveSummary.publicCount} / {TOTAL_QRC_FILE_COUNT} QRC
                  files publicly available
                </h2>
                <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
                  All deployed app users can view these QRC documents directly
                  without signing in to Google.
                </p>
              </div>
              <a
                href={publicDriveSummary.rootFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-4 rounded-xl bg-[#0B1E3D] text-white text-xs sm:text-sm font-medium hover:bg-[#142D57] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Open Public QRC Library</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </a>
            </div>
          </section>
        )}

        <section className="bg-white rounded-2xl border border-slate-200/90 p-6 sm:p-8 text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-[#0B1E3D]/[0.08] text-[#0B1E3D] flex items-center justify-center">
            <Cloud className="w-7 h-7" aria-hidden="true" />
          </div>

          <h1 className="mt-4 text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Connect Google Drive
          </h1>
          <p className="mt-2 text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
            Sign in with Google to create all{' '}
            <span className="font-mono font-semibold text-slate-800">
              {totalFolderCount}
            </span>{' '}
            folders &amp; subfolders inside{' '}
            <span className="font-mono font-semibold text-slate-800">
              QRC Library/
            </span>
            , push all{' '}
            <span className="font-mono font-semibold text-slate-800">
              {localAvailableFiles.length}
            </span>{' '}
            QRC files with public read-only access, and make them automatically
            available when deployed.
          </p>

          <div className="mt-6 flex justify-center">
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => void handleGoogleSignIn()}
              className="min-h-[48px] px-5 py-2.5 rounded-xl bg-white border border-[#747775] text-[#1f1f1f] text-sm font-medium shadow-xs hover:bg-slate-50 active:scale-[0.99] transition-all inline-flex items-center justify-center gap-3 disabled:opacity-60 whitespace-nowrap"
            >
              {isSigningIn ? (
                <Loader2 className="w-5 h-5 animate-spin text-[#0B1E3D]" />
              ) : (
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="w-5 h-5 shrink-0 block"
                  aria-hidden="true"
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              )}
              <span>
                {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
              </span>
            </button>
          </div>

          {authError && (
            <div
              role="alert"
              className="mt-5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5 text-left"
            >
              <AlertCircle
                className="w-4 h-4 mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span>{authError}</span>
            </div>
          )}

          <div className="mt-6 pt-5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 text-left text-xs text-slate-600">
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">
                Full Folder Tree
              </div>
              <p className="mt-0.5">
                Creates all {totalFolderCount} folders &amp; subfolders inside{' '}
                <span className="font-mono">QRC Library/</span>.
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">
                Public Read Access
              </div>
              <p className="mt-0.5">
                Sets <span className="font-medium">Anyone with link</span>{' '}
                read-only sharing after your confirmation.
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">
                Ready When Deployed
              </div>
              <p className="mt-0.5">
                Saves public Drive links into the app so deployed users need no
                Google login.
              </p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Connected Header & Batch Sync Card */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Connected to Google Drive
                {driveUser?.email ? ` · ${driveUser.email}` : ''}
              </span>
            </div>
            <h1 className="mt-1 text-xl font-bold text-slate-900 tracking-tight">
              Google Drive — {rootFolderName}
            </h1>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Create all {totalFolderCount} folders &amp; subfolders inside{' '}
              <span className="font-mono text-xs text-slate-800">
                {DEFAULT_ROOT_FOLDER_NAME}/
              </span>{' '}
              and push all {TOTAL_QRC_FILE_COUNT} QRC files with public
              read-only sharing so they work automatically when deployed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {rootFolderUrl && (
              <a
                href={rootFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Open {rootFolderName}</span>
                <ExternalLink
                  className="w-3.5 h-3.5 shrink-0"
                  aria-hidden="true"
                />
              </a>
            )}

            <button
              type="button"
              disabled={isLoadingStatus || isSyncing || isCreatingFolders}
              onClick={() =>
                void fetchDriveStatus(accessToken, DEFAULT_ROOT_FOLDER_NAME)
              }
              aria-label="Refresh Google Drive status"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isLoadingStatus ? 'animate-spin' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={() => void handleGoogleSignOut()}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </div>
        </div>

        {/* Sync Progress Overview */}
        <div className="mt-5 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs text-slate-500">
                Google Drive Library Status
              </div>
              <div className="font-mono text-base sm:text-lg font-semibold text-[#0B1E3D] tabular-nums">
                {createdFolderCount} / {totalFolderCount} folders ·{' '}
                {syncedCount} / {TOTAL_QRC_FILE_COUNT} files ·{' '}
                {publicSyncedCount} public
              </div>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono text-slate-500 tabular-nums">
              {rootIsPublic ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{rootFolderName}/ Public</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Not Public Yet</span>
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span>{syncPercent}% synced</span>
            </div>
          </div>

          <div className="mt-3 h-2 w-full rounded-full bg-slate-200/80 overflow-hidden">
            <div
              className="h-full bg-[#0B1E3D] rounded-full transition-all duration-300"
              style={{ width: `${syncPercent}%` }}
            />
          </div>

          {isCreatingFolders ? (
            <div className="mt-4 flex items-center gap-2.5 pt-3 border-t border-slate-200/80">
              <Loader2 className="w-4 h-4 text-[#0B1E3D] animate-spin shrink-0" />
              <div className="text-sm font-semibold text-slate-900">
                Creating all {totalFolderCount} folders &amp; subfolders inside{' '}
                {DEFAULT_ROOT_FOLDER_NAME}...
              </div>
            </div>
          ) : isSyncing && syncProgress ? (
            <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <Loader2 className="w-4 h-4 text-[#0B1E3D] animate-spin shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900">
                    Pushing {syncProgress.completed} / {syncProgress.total} to{' '}
                    {DEFAULT_ROOT_FOLDER_NAME}...
                  </div>
                  {syncProgress.currentName && (
                    <div className="text-xs font-mono text-slate-500 truncate">
                      {syncProgress.currentName}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  cancelSyncRef.current = true;
                }}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Stop Sync</span>
              </button>
            </div>
          ) : (
            <div className="mt-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
              <button
                type="button"
                disabled={isLoadingStatus}
                onClick={requestCreateAllFolders}
                className={`min-h-[48px] px-4 rounded-xl text-sm font-medium active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap ${
                  missingFolderCount > 0
                    ? 'bg-[#0B1E3D] text-white hover:bg-[#142D57]'
                    : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <FolderPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {missingFolderCount > 0
                    ? `Create All ${totalFolderCount} Folders & Subfolders`
                    : `Verify All ${totalFolderCount} Folders in ${DEFAULT_ROOT_FOLDER_NAME}`}
                </span>
              </button>

              {filesNeedingPublicPush.length > 0 && (
                <button
                  type="button"
                  disabled={isLoadingStatus}
                  onClick={requestPushAllPublic}
                  className={`min-h-[48px] px-5 rounded-xl text-sm font-medium active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap ${
                    missingFolderCount === 0
                      ? 'bg-[#0B1E3D] text-white hover:bg-[#142D57]'
                      : 'bg-emerald-700 text-white hover:bg-emerald-800'
                  }`}
                >
                  <Globe className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {syncedCount === 0
                      ? `Push All ${filesNeedingPublicPush.length} Files to ${DEFAULT_ROOT_FOLDER_NAME} (Public)`
                      : `Push & Make Public (${filesNeedingPublicPush.length} remaining)`}
                  </span>
                </button>
              )}

              {localAvailableFiles.length > 0 && (
                <button
                  type="button"
                  disabled={isLoadingStatus}
                  onClick={requestOverwriteAllPublic}
                  className="min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 text-slate-800 text-sm font-medium hover:bg-slate-100 active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Re-sync &amp; Update All Public ({localAvailableFiles.length})
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {syncError && (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
          >
            <AlertCircle
              className="w-4 h-4 mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <span>{syncError}</span>
          </div>
        )}
      </section>

      {/* QRC Library Folder & Subfolder Hierarchy Checklist */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowFolderTree((prev) => !prev)}
            className="flex items-center gap-2.5 text-left min-w-0"
          >
            <FolderOpen
              className="w-4 h-4 text-[#0B1E3D] shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">
                {DEFAULT_ROOT_FOLDER_NAME} Folder Structure
              </h2>
              <p className="text-xs text-slate-500">
                {createdFolderCount} of {totalFolderCount} folders &amp;
                subfolders created in Google Drive
              </p>
            </div>
            {showFolderTree ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {missingFolderCount > 0 && (
            <button
              type="button"
              disabled={isLoadingStatus || isSyncing || isCreatingFolders}
              onClick={requestCreateAllFolders}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#0B1E3D] text-white text-xs font-medium hover:bg-[#142D57] inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Create Missing ({missingFolderCount})</span>
            </button>
          )}
        </div>

        {showFolderTree && (
          <div className="divide-y divide-slate-100">
            {driveFolders.map((folder) => {
              const catalogFolder = FOLDER_BY_ID[folder.folderId];
              const fileCount = catalogFolder
                ? folder.folderId === ''
                  ? catalogFolder.files.length
                  : getFolderFilesRecursive(catalogFolder).length
                : 0;
              const isCreated = Boolean(folder.driveFolderId);

              return (
                <div
                  key={folder.folderId || '__root__'}
                  className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div
                    className={`flex items-center gap-2.5 min-w-0 ${
                      folder.depth === 0
                        ? 'pl-0'
                        : folder.depth === 1
                        ? 'pl-5'
                        : 'pl-10'
                    }`}
                  >
                    {folder.depth === 0 ? (
                      <FolderOpen
                        className="w-4 h-4 text-[#0B1E3D] shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Folder
                        className={`w-4 h-4 shrink-0 ${
                          isCreated ? 'text-[#0B1E3D]' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {folder.name}
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1.5">
                        <span className="font-mono tabular-nums">
                          {fileCount} {fileCount === 1 ? 'file' : 'files'}
                        </span>
                        {folder.depth === 2 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Subfolder</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {isCreated ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{folder.isPublic ? 'Public' : 'Created'}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-700">
                        <Clock
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Not created</span>
                      </span>
                    )}

                    {folder.webViewLink && (
                      <a
                        href={folder.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open ${folder.displayPath} in Google Drive`}
                        className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <ExternalLink
                          className="w-3 h-3 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Open</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Failed Sync Retry Queue */}
      {failedItems.length > 0 && (
        <section className="bg-white rounded-2xl border border-red-300/90 p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-red-900 flex items-center gap-2">
                <AlertCircle
                  className="w-4 h-4 text-red-600 shrink-0"
                  aria-hidden="true"
                />
                <span>Interrupted Drive Uploads ({failedItems.length})</span>
              </h2>
              <p className="mt-0.5 text-sm text-slate-600">
                Retry pushing these files to Google Drive.
              </p>
            </div>

            <button
              type="button"
              disabled={isSyncing}
              onClick={requestRetryFailed}
              className="min-h-[44px] px-4 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#142D57] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Retry All ({failedItems.length})</span>
            </button>
          </div>

          <div className="mt-4 divide-y divide-slate-200/80">
            {failedItems.map((item) => (
              <div
                key={item.node.id}
                className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                    {item.node.name}
                  </div>
                  <div className="text-xs text-red-700 mt-0.5">
                    {item.error}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() =>
                    setPendingConfirm({
                      kind: 'save-single',
                      node: item.node,
                      overwrite: item.overwrite,
                      makePublic: item.makePublic,
                    })
                  }
                  className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Per-File Google Drive Status List */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200/80 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              QRC Files in Google Drive
            </h2>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({TOTAL_QRC_FILE_COUNT})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('synced')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === 'synced'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Saved ({syncedCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unsynced')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === 'unsynced'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Not Saved ({TOTAL_QRC_FILE_COUNT - syncedCount})
              </button>
            </div>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter QRC files by filename or folder..."
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 bg-slate-50/70 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0B1E3D]"
            />
          </div>
        </div>

        {filteredFiles.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {filterMode === 'unsynced' && syncedCount === TOTAL_QRC_FILE_COUNT
              ? 'All 53 QRC files are saved in Google Drive.'
              : 'No matching QRC files in this view.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 max-h-[540px] overflow-y-auto">
            {filteredFiles.map((node) => {
              const localMeta = storedMetaMap[node.id];
              const driveInfo = syncedFiles[node.id];
              const isSynced = Boolean(driveInfo);
              const isPublic = Boolean(driveInfo?.isPublic);
              const isLocallyAvailable = Boolean(localMeta);

              return (
                <div
                  key={node.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <button
                    type="button"
                    onClick={() => onOpenLocalFile(node)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                      {node.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      {isSynced ? (
                        isPublic ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Public in Drive</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Private in Drive</span>
                          </span>
                        )
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Not in Drive</span>
                        </span>
                      )}
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="truncate max-w-[240px]">
                        {node.folderDisplayPath}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatBytes(
                          localMeta ? localMeta.actualBytes : node.expectedBytes
                        )}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    {isSynced && driveInfo.webViewLink && (
                      <a
                        href={driveInfo.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open ${node.name} in Google Drive`}
                        className="min-h-[44px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ExternalLink
                          className="w-3.5 h-3.5"
                          aria-hidden="true"
                        />
                        <span>Drive</span>
                      </a>
                    )}

                    {isLocallyAvailable && (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() =>
                          setPendingConfirm({
                            kind: 'save-single',
                            node,
                            overwrite: isSynced,
                            makePublic: true,
                          })
                        }
                        className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap ${
                          isSynced && isPublic
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            : 'bg-[#0B1E3D] text-white hover:bg-[#142D57]'
                        }`}
                      >
                        <CloudUpload
                          className="w-3.5 h-3.5"
                          aria-hidden="true"
                        />
                        <span>
                          {!isSynced
                            ? 'Push Public'
                            : isPublic
                            ? 'Update'
                            : 'Make Public'}
                        </span>
                      </button>
                    )}

                    {isSynced && (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() =>
                          setPendingConfirm({
                            kind: 'trash-single',
                            node,
                            driveFileId: driveInfo.driveFileId,
                          })
                        }
                        title={`Move ${node.name} to Google Drive Trash`}
                        aria-label={`Remove ${node.name} from Google Drive`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Mandatory Explicit Confirmation Modal for All Google Drive Write / Public Sharing / Delete Actions */}
      {pendingConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-confirm-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <h3
                id="drive-confirm-title"
                className="text-base font-semibold text-slate-900"
              >
                {pendingConfirm.kind === 'create-folders'
                  ? `Create All ${totalFolderCount} Folders in ${pendingConfirm.rootFolderName}?`
                  : pendingConfirm.kind === 'trash-single'
                  ? 'Move File to Google Drive Trash?'
                  : pendingConfirm.kind === 'save-single'
                  ? pendingConfirm.overwrite
                    ? 'Update & Share File Publicly in Drive?'
                    : 'Push & Share File Publicly in Drive?'
                  : pendingConfirm.overwrite
                  ? 'Update All QRC Files Publicly in Drive?'
                  : `Push ${DEFAULT_ROOT_FOLDER_NAME} Publicly to Google Drive?`}
              </h3>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                aria-label="Close confirmation dialog"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-4 text-sm text-slate-600 space-y-3">
              {pendingConfirm.kind === 'create-folders' && (
                <>
                  <p>
                    This will create all{' '}
                    <span className="font-semibold text-slate-900">
                      {totalFolderCount}
                    </span>{' '}
                    folders &amp; subfolders inside{' '}
                    <span className="font-mono text-xs text-slate-800">
                      {pendingConfirm.rootFolderName}/
                    </span>{' '}
                    in your Google Drive (existing folders will be reused, not
                    duplicated):
                  </p>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs font-mono text-slate-700 max-h-44 overflow-y-auto space-y-1">
                    {ALL_QRC_FOLDERS.map((f) => (
                      <div
                        key={f.id || '__root__'}
                        className={
                          f.pathSegments.length === 0
                            ? 'pl-0'
                            : f.pathSegments.length === 1
                            ? 'pl-3.5'
                            : 'pl-7'
                        }
                      >
                        {f.id === ''
                          ? `${pendingConfirm.rootFolderName}/`
                          : `${f.name}/`}
                      </div>
                    ))}
                  </div>
                  {pendingConfirm.makePublic && (
                    <p className="rounded-xl bg-amber-50 border border-amber-200/80 p-3 text-xs text-amber-900 font-medium">
                      Public sharing: &ldquo;{pendingConfirm.rootFolderName}
                      &rdquo; and all subfolders will be set to &ldquo;Anyone
                      with the link can view&rdquo; so deployed app users can
                      access documents without signing in.
                    </p>
                  )}
                </>
              )}

              {pendingConfirm.kind === 'trash-single' && (
                <>
                  <p>
                    This will move the following file to your Google Drive Trash
                    and remove its public Drive link from the app (your local
                    app copy stays intact):
                  </p>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs">
                    <div className="font-medium text-slate-900 break-words">
                      {pendingConfirm.node.name}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {pendingConfirm.node.folderDisplayPath}
                    </div>
                  </div>
                </>
              )}

              {pendingConfirm.kind === 'save-single' && (
                <>
                  <p>
                    {pendingConfirm.overwrite
                      ? `This will overwrite the existing file in Google Drive (${DEFAULT_ROOT_FOLDER_NAME}/), share it publicly ("Anyone with the link can view"), and save its link into the app:`
                      : `This will save the file into your Google Drive ${DEFAULT_ROOT_FOLDER_NAME}/ folder, share it publicly ("Anyone with the link can view"), and save its link into the app:`}
                  </p>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs">
                    <div className="font-medium text-slate-900 break-words">
                      {pendingConfirm.node.name}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {pendingConfirm.node.folderDisplayPath}
                    </div>
                  </div>
                </>
              )}

              {pendingConfirm.kind === 'save-batch' && (
                <>
                  <p>
                    QRC Navigator will create/verify the complete nested{' '}
                    <span className="font-mono text-xs text-slate-800">
                      {DEFAULT_ROOT_FOLDER_NAME}/
                    </span>{' '}
                    structure ({totalFolderCount} folders &amp; subfolders) in
                    your Google Drive and link all public files into the
                    deployed app:
                  </p>
                  <ul className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs space-y-1.5 text-slate-700">
                    {pendingConfirm.newCount > 0 && (
                      <li>
                        <span className="font-semibold text-slate-900">
                          {pendingConfirm.newCount}
                        </span>{' '}
                        new{' '}
                        {pendingConfirm.newCount === 1 ? 'file' : 'files'} will
                        be uploaded to Google Drive.
                      </li>
                    )}
                    {pendingConfirm.makePublicCount > 0 && (
                      <li>
                        <span className="font-semibold text-slate-900">
                          {pendingConfirm.makePublicCount}
                        </span>{' '}
                        existing Drive{' '}
                        {pendingConfirm.makePublicCount === 1
                          ? 'file'
                          : 'files'}{' '}
                        will be updated to public read-only access.
                      </li>
                    )}
                    {pendingConfirm.overwriteCount > 0 && (
                      <li className="text-amber-800">
                        <span className="font-semibold">
                          {pendingConfirm.overwriteCount}
                        </span>{' '}
                        existing{' '}
                        {pendingConfirm.overwriteCount === 1 ? 'file' : 'files'}{' '}
                        in Google Drive will be overwritten with the current app
                        copy.
                      </li>
                    )}
                    {pendingConfirm.makePublic && (
                      <li className="text-amber-900 font-medium pt-1 border-t border-slate-200">
                        Public sharing: The {DEFAULT_ROOT_FOLDER_NAME} folder
                        and all synced files will be set to &ldquo;Anyone with
                        the link can view&rdquo; so deployed app users can view
                        them without signing in.
                      </li>
                    )}
                  </ul>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200/80 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                className={`min-h-[44px] px-4 rounded-xl text-white text-sm font-medium transition-colors ${
                  pendingConfirm.kind === 'trash-single'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-[#0B1E3D] hover:bg-[#142D57]'
                }`}
              >
                {pendingConfirm.kind === 'create-folders'
                  ? 'Confirm & Create Folders'
                  : pendingConfirm.kind === 'trash-single'
                  ? 'Confirm Move to Trash'
                  : pendingConfirm.kind === 'save-single'
                  ? 'Confirm & Make Public'
                  : pendingConfirm.overwrite
                  ? 'Confirm & Update Publicly'
                  : 'Confirm & Push Publicly'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
